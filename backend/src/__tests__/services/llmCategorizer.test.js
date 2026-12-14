const { categorizeEntry, MAX_SUMMARY_LENGTH } = require('../../services/llmCategorizer');

describe('llmCategorizer service', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;
  let consoleWarnSpy;
  let consoleErrorSpy;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;
    global.fetch = jest.fn();
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    consoleWarnSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  test('returns fallback when LLM_API_KEY is unset', async () => {
    const result = await categorizeEntry('Fixed login bug in auth service');

    expect(result).toEqual({
      category: 'other',
      summary: 'Fixed login bug in auth service'
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(consoleWarnSpy).toHaveBeenCalled();
  });

  test('truncates long descriptions in fallback', async () => {
    const longDescription = 'a'.repeat(MAX_SUMMARY_LENGTH + 50);

    const result = await categorizeEntry(longDescription);

    expect(result.category).toBe('other');
    expect(result.summary.length).toBe(MAX_SUMMARY_LENGTH);
    expect(result.summary.endsWith('...')).toBe(true);
  });

  test('calls OpenAI-compatible endpoint and returns validated category and summary', async () => {
    process.env.LLM_API_KEY = 'test-key';
    process.env.LLM_BASE_URL = 'https://llm.example.com/v1/';
    process.env.LLM_MODEL = 'custom-model';

    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                category: 'Development',
                summary: 'Implemented OAuth2 token refresh flow'
              })
            }
          }
        ]
      })
    });

    const result = await categorizeEntry('Implemented OAuth2 token refresh flow and unit tests');

    expect(result).toEqual({
      category: 'development',
      summary: 'Implemented OAuth2 token refresh flow'
    });
    expect(global.fetch).toHaveBeenCalledWith(
      'https://llm.example.com/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-key'
        })
      })
    );
    const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(requestBody.model).toBe('custom-model');
    expect(requestBody.response_format).toEqual({ type: 'json_object' });
  });

  test('coerces unknown categories to other', async () => {
    process.env.LLM_API_KEY = 'test-key';

    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                category: 'brainstorming',
                summary: 'Explored architecture ideas'
              })
            }
          }
        ]
      })
    });

    const result = await categorizeEntry('Explored architecture ideas');

    expect(result).toEqual({
      category: 'other',
      summary: 'Explored architecture ideas'
    });
  });

  test('returns fallback on non-OK HTTP status', async () => {
    process.env.LLM_API_KEY = 'test-key';

    global.fetch.mockResolvedValue({
      ok: false,
      status: 503
    });

    const result = await categorizeEntry('Reviewed PR #42');

    expect(result).toEqual({
      category: 'other',
      summary: 'Reviewed PR #42'
    });
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  test('returns fallback on network error or timeout', async () => {
    process.env.LLM_API_KEY = 'test-key';

    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';
    global.fetch.mockRejectedValue(abortError);

    const result = await categorizeEntry('Weekly sprint planning meeting');

    expect(result).toEqual({
      category: 'other',
      summary: 'Weekly sprint planning meeting'
    });
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  test('returns fallback on unparseable JSON response', async () => {
    process.env.LLM_API_KEY = 'test-key';

    global.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: 'not valid json {'
            }
          }
        ]
      })
    });

    const result = await categorizeEntry('Triaged customer support ticket');

    expect(result).toEqual({
      category: 'other',
      summary: 'Triaged customer support ticket'
    });
    expect(consoleErrorSpy).toHaveBeenCalled();
  });
});
