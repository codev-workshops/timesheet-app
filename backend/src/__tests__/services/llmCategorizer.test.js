const { categorizeEntry, CATEGORIES } = require('../../services/llmCategorizer');

const entry = { description: 'Fixed login bug', clientName: 'Acme', hours: 2, date: '2024-01-15' };

function llmResponse(content, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: jest.fn().mockResolvedValue({ choices: [{ message: { content } }] })
  };
}

describe('llmCategorizer.categorizeEntry', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv, LLM_API_KEY: 'test-key' };
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_MODEL;
    delete process.env.LLM_TIMEOUT_MS;
    global.fetch = jest.fn();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('returns the fallback without an HTTP call when LLM_API_KEY is unset', async () => {
    delete process.env.LLM_API_KEY;

    const result = await categorizeEntry(entry);

    expect(result).toEqual({ category: 'other', summary: 'Fixed login bug', source: 'fallback' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('calls the default chat-completions endpoint and returns the LLM result', async () => {
    global.fetch.mockResolvedValue(llmResponse('{"category":"development","summary":"Fixed a login bug."}'));

    const result = await categorizeEntry(entry);

    expect(result).toEqual({ category: 'development', summary: 'Fixed a login bug.', source: 'llm' });
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(options.method).toBe('POST');
    expect(options.headers.Authorization).toBe('Bearer test-key');
    const body = JSON.parse(options.body);
    expect(body.model).toBe('gpt-4o-mini');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].content).toContain(CATEGORIES.join(', '));
    expect(JSON.parse(body.messages[1].content)).toEqual({
      description: 'Fixed login bug', client: 'Acme', hours: 2, date: '2024-01-15'
    });
  });

  test('honours LLM_BASE_URL and LLM_MODEL', async () => {
    process.env.LLM_BASE_URL = 'http://localhost:11434/v1/';
    process.env.LLM_MODEL = 'llama3.1';
    global.fetch.mockResolvedValue(llmResponse('{"category":"meeting","summary":"Standup."}'));

    await categorizeEntry(entry);

    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect(JSON.parse(options.body).model).toBe('llama3.1');
  });

  test('normalizes category case and accepts fenced JSON', async () => {
    global.fetch.mockResolvedValue(llmResponse('```json\n{"category":" Review ","summary":"Reviewed PR."}\n```'));

    await expect(categorizeEntry(entry)).resolves.toEqual({ category: 'review', summary: 'Reviewed PR.', source: 'llm' });
  });

  test('maps an unknown or missing category to other', async () => {
    global.fetch.mockResolvedValueOnce(llmResponse('{"category":"coding","summary":"Wrote code."}'));
    global.fetch.mockResolvedValueOnce(llmResponse('{"summary":"Wrote code."}'));

    await expect(categorizeEntry(entry)).resolves.toEqual({ category: 'other', summary: 'Wrote code.', source: 'llm' });
    await expect(categorizeEntry(entry)).resolves.toEqual({ category: 'other', summary: 'Wrote code.', source: 'llm' });
  });

  test('uses the description when the summary is missing and truncates long summaries', async () => {
    global.fetch.mockResolvedValueOnce(llmResponse('{"category":"admin"}'));
    global.fetch.mockResolvedValueOnce(llmResponse(JSON.stringify({ category: 'admin', summary: 'x'.repeat(600) })));

    await expect(categorizeEntry(entry)).resolves.toEqual({ category: 'admin', summary: 'Fixed login bug', source: 'llm' });
    expect((await categorizeEntry(entry)).summary).toHaveLength(500);
  });

  test.each([
    ['non-2xx response', () => llmResponse('{}', { ok: false, status: 500 })],
    ['malformed JSON content', () => llmResponse('not json')],
    ['non-object JSON content', () => llmResponse('["development"]')],
    ['missing message content', () => ({ ok: true, status: 200, json: jest.fn().mockResolvedValue({ choices: [] }) })]
  ])('falls back on %s', async (_label, makeResponse) => {
    global.fetch.mockResolvedValue(makeResponse());

    await expect(categorizeEntry(entry)).resolves.toEqual({ category: 'other', summary: 'Fixed login bug', source: 'fallback' });
  });

  test('cancels the unread body of a non-2xx response', async () => {
    const cancel = jest.fn().mockResolvedValue();
    global.fetch.mockResolvedValue({ ok: false, status: 503, body: { cancel } });

    await expect(categorizeEntry(entry)).resolves.toMatchObject({ source: 'fallback' });
    expect(cancel).toHaveBeenCalled();
  });

  test('does not log any part of a malformed model response', async () => {
    global.fetch.mockResolvedValue(llmResponse('secret-model-output {'));

    await expect(categorizeEntry(entry)).resolves.toMatchObject({ source: 'fallback' });
    const logged = console.warn.mock.calls.flat().join(' ');
    expect(logged).toContain('malformed JSON in LLM response');
    expect(logged).not.toContain('secret-model-output');
  });

  test('falls back on network errors without logging the API key or response', async () => {
    global.fetch.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(categorizeEntry(entry)).resolves.toMatchObject({ source: 'fallback' });
    const logged = console.warn.mock.calls.flat().join(' ');
    expect(logged).toContain('ECONNREFUSED');
    expect(logged).not.toContain('test-key');
  });

  test('aborts and falls back after LLM_TIMEOUT_MS', async () => {
    process.env.LLM_TIMEOUT_MS = '20';
    global.fetch.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    }));

    await expect(categorizeEntry(entry)).resolves.toMatchObject({ source: 'fallback' });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('timed out after 20ms'));
  });
});
