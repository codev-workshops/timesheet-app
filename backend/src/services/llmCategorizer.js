const ALLOWED_CATEGORIES = ['dev', 'qa', 'product', 'sales'];
const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

class LlmConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LlmConfigurationError';
    this.code = 'LLM_CONFIG_ERROR';
  }
}

class LlmServiceError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LlmServiceError';
    this.code = 'LLM_SERVICE_ERROR';
  }
}

function parseCategorizationResponse(content) {
  if (typeof content !== 'string' || !content.trim()) {
    return { summary: null, category: null };
  }

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { summary: null, category: null };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { summary: null, category: null };
  }

  const rawCategory = typeof parsed.category === 'string'
    ? parsed.category.trim().toLowerCase()
    : '';
  const category = ALLOWED_CATEGORIES.includes(rawCategory) ? rawCategory : null;

  const rawSummary = typeof parsed.summary === 'string'
    ? parsed.summary.trim()
    : '';
  const summary = rawSummary.length > 0 ? rawSummary : null;

  return { summary, category };
}

async function categorizeDescription(description, clientName) {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (!apiKey) {
    throw new LlmConfigurationError('LLM categorization is not configured: OPENAI_API_KEY is missing');
  }

  const model = (process.env.LLM_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const baseUrl = (process.env.OPENAI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');

  const userPrompt = clientName
    ? `Client: ${clientName}\nWork description: ${description}`
    : `Work description: ${description}`;

  let response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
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
          {
            role: 'system',
            content:
              'You categorize timesheet work entry descriptions. ' +
              'Return strict JSON with exactly two keys: ' +
              '"summary" (a short one-sentence summary of the work) and ' +
              '"category" (must be exactly one of: "dev", "qa", "product", "sales").'
          },
          {
            role: 'user',
            content: userPrompt
          }
        ]
      })
    });
  } catch (err) {
    throw new LlmServiceError(`Failed to reach LLM provider: ${err.message}`);
  }

  if (!response.ok) {
    throw new LlmServiceError(`LLM provider returned status ${response.status}`);
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new LlmServiceError(`Invalid JSON response from LLM provider: ${err.message}`);
  }

  const content = data?.choices?.[0]?.message?.content;
  return parseCategorizationResponse(content);
}

module.exports = {
  ALLOWED_CATEGORIES,
  LlmConfigurationError,
  LlmServiceError,
  categorizeDescription,
  parseCategorizationResponse
};
