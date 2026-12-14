const VALID_CATEGORIES = ['development', 'meeting', 'review', 'admin', 'support', 'other'];
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_SUMMARY_LENGTH = 200;

function truncateSummary(text, maxLength = MAX_SUMMARY_LENGTH) {
  const normalized = String(text || '').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function buildFallback(description) {
  return {
    category: 'other',
    summary: truncateSummary(description)
  };
}

function normalizeCategory(rawCategory) {
  if (typeof rawCategory !== 'string') {
    return 'other';
  }
  const normalized = rawCategory.trim().toLowerCase();
  return VALID_CATEGORIES.includes(normalized) ? normalized : 'other';
}

async function categorizeEntry(description) {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    console.warn('LLM categorization skipped: LLM_API_KEY is not set; using fallback');
    return buildFallback(description);
  }

  const baseUrl = (process.env.LLM_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = process.env.LLM_MODEL || DEFAULT_MODEL;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You categorize timesheet work entry descriptions. ' +
              'Respond with strict JSON: {"category": "<category>", "summary": "<one-line summary>"}. ' +
              `The "category" must be one of: ${VALID_CATEGORIES.join(', ')}. ` +
              'The "summary" must be a concise one-line summary of the work.'
          },
          {
            role: 'user',
            content: String(description || '')
          }
        ]
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      console.error(`LLM categorization request failed with status ${response.status}`);
      return buildFallback(description);
    }

    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      console.error('LLM categorization response missing message content');
      return buildFallback(description);
    }

    const parsed = JSON.parse(content);
    const category = normalizeCategory(parsed?.category);
    const summary =
      typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? truncateSummary(parsed.summary)
        : truncateSummary(description);

    return { category, summary };
  } catch (error) {
    console.error('LLM categorization failed, using fallback:', error.message || error);
    return buildFallback(description);
  } finally {
    clearTimeout(timeoutId);
  }
}

module.exports = {
  categorizeEntry,
  VALID_CATEGORIES,
  MAX_SUMMARY_LENGTH,
  REQUEST_TIMEOUT_MS
};
