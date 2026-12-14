const {
  categorizeDescription,
  parseCategorizationResponse,
  LlmConfigurationError,
  LlmServiceError
} = require('../../services/llmCategorizer');

describe('llmCategorizer service', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    global.fetch = jest.fn();
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  describe('parseCategorizationResponse', () => {
    test('parses valid JSON and normalizes category case', () => {
      const result = parseCategorizationResponse(
        JSON.stringify({ summary: '  Built OAuth login flow.  ', category: ' DEV ' })
      );
      expect(result).toEqual({
        summary: 'Built OAuth login flow.',
        category: 'dev'
      });
    });

    test('falls back to category null for unknown category', () => {
      const result = parseCategorizationResponse(
        JSON.stringify({ summary: 'General admin work.', category: 'hr' })
      );
      expect(result).toEqual({
        summary: 'General admin work.',
        category: null
      });
    });

    test('falls back to nulls on unparseable output', () => {
      expect(parseCategorizationResponse('not valid json')).toEqual({
        summary: null,
        category: null
      });
      expect(parseCategorizationResponse('')).toEqual({
        summary: null,
        category: null
      });
      expect(parseCategorizationResponse(null)).toEqual({
        summary: null,
        category: null
      });
    });
  });

  describe('categorizeDescription', () => {
    test('throws LlmConfigurationError when OPENAI_API_KEY is missing', async () => {
      delete process.env.OPENAI_API_KEY;

      await expect(categorizeDescription('Fixed bug', 'Acme')).rejects.toThrow(LlmConfigurationError);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('calls OpenAI API with JSON mode and returns normalized result', async () => {
      process.env.OPENAI_API_KEY = 'test-key';
      process.env.LLM_MODEL = 'gpt-4o-mini';

      global.fetch.mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: 'Wrote integration tests for checkout.',
                  category: 'qa'
                })
              }
            }
          ]
        })
      });

      const result = await categorizeDescription('Added e2e tests for checkout', 'Acme Corp');

      expect(result).toEqual({
        summary: 'Wrote integration tests for checkout.',
        category: 'qa'
      });
      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [url, options] = global.fetch.mock.calls[0];
      expect(url).toBe('https://api.openai.com/v1/chat/completions');
      expect(options.headers.Authorization).toBe('Bearer test-key');
      const body = JSON.parse(options.body);
      expect(body.model).toBe('gpt-4o-mini');
      expect(body.response_format).toEqual({ type: 'json_object' });
      expect(body.messages[1].content).toContain('Acme Corp');
    });

    test('throws LlmServiceError on non-OK HTTP status', async () => {
      process.env.OPENAI_API_KEY = 'test-key';
      global.fetch.mockResolvedValue({ ok: false, status: 500 });

      await expect(categorizeDescription('Sales demo', 'Beta')).rejects.toThrow(LlmServiceError);
    });

    test('throws LlmServiceError on network failure', async () => {
      process.env.OPENAI_API_KEY = 'test-key';
      global.fetch.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(categorizeDescription('Product roadmap', 'Gamma')).rejects.toThrow(LlmServiceError);
    });
  });
});
