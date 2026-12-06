const { envPositiveInt } = require('../config/env');

const CATEGORIES = ['development', 'meeting', 'review', 'admin', 'planning', 'support', 'research', 'other'];
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_SUMMARY_LENGTH = 500;

const SYSTEM_PROMPT = [
  'You categorize and summarize timesheet work entries.',
  `Respond with a JSON object only, shaped {"category": "...", "summary": "..."}.`,
  `"category" must be exactly one of: ${CATEGORIES.join(', ')}.`,
  '"summary" is one short sentence (under 30 words) describing the work.'
].join(' ');

function fallback(description) {
  return { category: 'other', summary: description ?? null, source: 'fallback' };
}

function getConfig() {
  return {
    apiKey: process.env.LLM_API_KEY,
    baseUrl: (process.env.LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ''),
    model: process.env.LLM_MODEL || DEFAULT_MODEL,
    timeoutMs: envPositiveInt('LLM_TIMEOUT_MS', DEFAULT_TIMEOUT_MS)
  };
}

// Some OpenAI-compatible backends wrap JSON in a Markdown code fence despite response_format.
function parseContent(content) {
  const trimmed = content.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const parsed = JSON.parse(fenced ? fenced[1] : trimmed);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('LLM response is not a JSON object');
  }
  return parsed;
}

function normalizeResult(parsed, description) {
  const rawCategory = typeof parsed.category === 'string' ? parsed.category.trim().toLowerCase() : '';
  const category = CATEGORIES.includes(rawCategory) ? rawCategory : 'other';
  const rawSummary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  const summary = rawSummary ? rawSummary.slice(0, MAX_SUMMARY_LENGTH) : description;
  return { category, summary, source: 'llm' };
}

async function categorizeEntry({ description, clientName, hours, date }) {
  const { apiKey, baseUrl, model, timeoutMs } = getConfig();
  if (!apiKey) {
    return fallback(description);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({ description, client: clientName, hours, date })
          }
        ]
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      // Release the connection: an unread body keeps it busy.
      await response.body?.cancel().catch(() => {});
      throw new Error(`LLM request failed with HTTP ${response.status}`);
    }

    const body = await response.json();
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new Error('LLM response has no message content');
    }

    return normalizeResult(parseContent(content), description);
  } catch (error) {
    // Never log the API key or any part of the model output.
    const reason = describeFailure(error, timeoutMs);
    console.warn(`LLM categorization fell back: ${reason}`);
    return fallback(description);
  } finally {
    clearTimeout(timer);
  }
}

function describeFailure(error, timeoutMs) {
  if (error.name === 'AbortError') {
    return `timed out after ${timeoutMs}ms`;
  }
  // JSON.parse messages quote the offending input, so report only the type.
  if (error instanceof SyntaxError) {
    return 'malformed JSON in LLM response';
  }
  return error.message;
}

module.exports = { categorizeEntry, CATEGORIES };
