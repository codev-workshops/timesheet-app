const path = require('path');
const {
  DEFAULT_DATA_PATH,
  parseArgs,
  loadFixtures,
  evaluateCategorizer,
  formatReport
} = require('../../../../scripts/eval-categorizer');
const { CATEGORIES } = require('../../services/llmCategorizer');

describe('scripts/eval-categorizer', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    global.fetch = jest.fn();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('loads the default categorizer_eval.jsonl fixture covering all categories', () => {
    const rows = loadFixtures(DEFAULT_DATA_PATH);
    expect(rows.length).toBeGreaterThanOrEqual(CATEGORIES.length);
    const covered = new Set(rows.map((r) => r.expected_category));
    for (const cat of CATEGORIES) {
      expect(covered.has(cat)).toBe(true);
    }
  });

  test('parseArgs parses --data, --no-llm, and --json flags', () => {
    const parsed = parseArgs(['--data', 'custom.jsonl', '--no-llm', '--json']);
    expect(parsed.dataPath).toBe(path.resolve('custom.jsonl'));
    expect(parsed.noLlm).toBe(true);
    expect(parsed.json).toBe(true);
  });

  test('exercises fallback path in --no-llm mode without HTTP calls and restores LLM_API_KEY', async () => {
    process.env.LLM_API_KEY = 'super-secret-api-key';
    const rows = [
      { description: 'Built API endpoint', client_name: 'Acme', expected_category: 'development', hours: 2, date: '2025-10-01' },
      { description: 'Ad-hoc errand', client_name: 'Acme', expected_category: 'other', hours: 1, date: '2025-10-02' }
    ];

    const summary = await evaluateCategorizer(rows, { noLlm: true });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(process.env.LLM_API_KEY).toBe('super-secret-api-key');
    expect(summary.mode).toBe('no-llm');
    expect(summary.total).toBe(2);
    expect(summary.correct).toBe(1);
    expect(summary.accuracy).toBe(0.5);
    expect(summary.sources).toEqual({ llm: 0, fallback: 2 });
    expect(summary.confusion.development).toEqual({ other: 1 });
    expect(summary.confusion.other).toEqual({ other: 1 });

    const report = formatReport(summary);
    expect(report).not.toContain('super-secret-api-key');
  });

  test('computes accuracy, per-category precision/recall, and confusion without leaking raw model output', async () => {
    process.env.LLM_API_KEY = 'secret-key-do-not-log';
    const rows = [
      { description: 'Fixed bug', client_name: 'Acme', expected_category: 'development', hours: 3, date: '2025-10-01' },
      { description: 'Sprint sync', client_name: 'Acme', expected_category: 'meeting', hours: 1, date: '2025-10-02' },
      { description: 'PR review', client_name: 'Acme', expected_category: 'review', hours: 1, date: '2025-10-03' }
    ];

    const mockResponses = [
      '{"category":"development","summary":"RAW_SECRET_SUMMARY_1"}',
      '{"category":"meeting","summary":"RAW_SECRET_SUMMARY_2"}',
      '{"category":"development","summary":"RAW_SECRET_SUMMARY_3"}'
    ];
    let idx = 0;
    global.fetch.mockImplementation(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: mockResponses[idx++] } }] })
    }));

    const summary = await evaluateCategorizer(rows, { noLlm: false });

    expect(summary.total).toBe(3);
    expect(summary.correct).toBe(2);
    expect(summary.accuracy).toBeCloseTo(0.6667, 4);
    expect(summary.sources).toEqual({ llm: 3, fallback: 0 });
    expect(summary.perCategory.development).toEqual({
      expected: 1,
      predicted: 2,
      correct: 1,
      precision: 0.5,
      recall: 1
    });
    expect(summary.confusion.review).toEqual({ development: 1 });

    const serialized = JSON.stringify(summary) + formatReport(summary);
    expect(serialized).not.toContain('secret-key-do-not-log');
    expect(serialized).not.toContain('RAW_SECRET_SUMMARY');
  });
});
