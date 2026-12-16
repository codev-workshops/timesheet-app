#!/usr/bin/env node
/**
 * Evaluation harness for backend/src/services/llmCategorizer.js.
 *
 * Reads a labeled JSONL fixture (description, client_name, expected_category),
 * runs categorizeEntry for each row, and reports overall accuracy, per-category
 * metrics, and a confusion breakdown.
 *
 * Security note: consistent with llmCategorizer.js, this script never logs
 * LLM_API_KEY or any raw model output (including generated summaries).
 *
 * Usage:
 *   node scripts/eval-categorizer.js [--data ml/data/categorizer_eval.jsonl] [--no-llm] [--json]
 */

const fs = require('fs');
const path = require('path');
const { categorizeEntry, CATEGORIES } = require('../backend/src/services/llmCategorizer');

const DEFAULT_DATA_PATH = path.resolve(__dirname, '../ml/data/categorizer_eval.jsonl');

function parseArgs(argv) {
  const args = {
    dataPath: DEFAULT_DATA_PATH,
    noLlm: false,
    json: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--data') {
      if (!argv[i + 1]) {
        throw new Error('--data requires a file path');
      }
      args.dataPath = path.resolve(argv[++i]);
    } else if (token === '--no-llm') {
      args.noLlm = true;
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

function loadFixtures(dataPath) {
  if (!fs.existsSync(dataPath)) {
    throw new Error(`Fixture file not found: ${dataPath}`);
  }
  const lines = fs
    .readFileSync(dataPath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    throw new Error(`Fixture file is empty: ${dataPath}`);
  }

  return lines.map((line, index) => {
    let row;
    try {
      row = JSON.parse(line);
    } catch (err) {
      throw new Error(`Invalid JSON on line ${index + 1} of ${dataPath}`);
    }
    if (
      !row ||
      typeof row !== 'object' ||
      typeof row.description !== 'string' ||
      typeof row.expected_category !== 'string'
    ) {
      throw new Error(
        `Row ${index + 1} in ${dataPath} must include string fields "description" and "expected_category"`
      );
    }
    const expectedCategory = row.expected_category.trim().toLowerCase();
    if (!CATEGORIES.includes(expectedCategory)) {
      throw new Error(
        `Row ${index + 1} has unsupported expected_category "${row.expected_category}". ` +
          `Allowed: ${CATEGORIES.join(', ')}`
      );
    }
    return {
      description: row.description,
      client_name: typeof row.client_name === 'string' ? row.client_name : '',
      expected_category: expectedCategory,
      hours: typeof row.hours === 'number' ? row.hours : 1,
      date: typeof row.date === 'string' ? row.date : '2025-10-01'
    };
  });
}

async function evaluateCategorizer(rows, { noLlm = false, categorizer = categorizeEntry } = {}) {
  const hadApiKey = Object.prototype.hasOwnProperty.call(process.env, 'LLM_API_KEY');
  const previousApiKey = process.env.LLM_API_KEY;

  if (noLlm) {
    delete process.env.LLM_API_KEY;
  }

  const sources = { llm: 0, fallback: 0 };
  const confusion = {};
  const perCategory = {};
  for (const cat of CATEGORIES) {
    confusion[cat] = {};
    perCategory[cat] = { expected: 0, predicted: 0, correct: 0, precision: 0, recall: 0 };
  }

  let correct = 0;

  try {
    for (const row of rows) {
      const result = await categorizer({
        description: row.description,
        clientName: row.client_name,
        hours: row.hours,
        date: row.date
      });

      const predicted =
        typeof result?.category === 'string' && CATEGORIES.includes(result.category)
          ? result.category
          : 'other';
      const source = result?.source === 'llm' ? 'llm' : 'fallback';
      sources[source] += 1;

      const expected = row.expected_category;
      perCategory[expected].expected += 1;
      perCategory[predicted].predicted += 1;
      confusion[expected][predicted] = (confusion[expected][predicted] || 0) + 1;

      if (predicted === expected) {
        correct += 1;
        perCategory[expected].correct += 1;
      }
    }
  } finally {
    if (noLlm) {
      if (hadApiKey) {
        process.env.LLM_API_KEY = previousApiKey;
      } else {
        delete process.env.LLM_API_KEY;
      }
    }
  }

  for (const cat of CATEGORIES) {
    const stats = perCategory[cat];
    stats.precision = stats.predicted > 0 ? Number((stats.correct / stats.predicted).toFixed(4)) : 0;
    stats.recall = stats.expected > 0 ? Number((stats.correct / stats.expected).toFixed(4)) : 0;
  }

  const total = rows.length;
  const accuracy = total > 0 ? Number((correct / total).toFixed(4)) : 0;

  return {
    mode: noLlm ? 'no-llm' : 'llm',
    total,
    correct,
    accuracy,
    sources,
    perCategory,
    confusion
  };
}

function formatReport(summary) {
  const lines = [
    '# LLM Categorizer Evaluation Report',
    '',
    `- Mode: \`${summary.mode}\``,
    `- Total entries: ${summary.total}`,
    `- Correct: ${summary.correct}`,
    `- Overall accuracy: ${(summary.accuracy * 100).toFixed(1)}% (${summary.correct}/${summary.total})`,
    `- Sources: llm=${summary.sources.llm}, fallback=${summary.sources.fallback}`,
    '',
    '## Per-Category Metrics',
    '',
    '| Category | Expected | Predicted | Correct | Precision | Recall |',
    '|---|---:|---:|---:|---:|---:|'
  ];

  for (const cat of CATEGORIES) {
    const stats = summary.perCategory[cat];
    lines.push(
      `| ${cat} | ${stats.expected} | ${stats.predicted} | ${stats.correct} | ` +
        `${(stats.precision * 100).toFixed(1)}% | ${(stats.recall * 100).toFixed(1)}% |`
    );
  }

  lines.push('', '## Confusion Breakdown (expected -> predicted)', '');
  lines.push('| Expected | Predictions |');
  lines.push('|---|---|');

  for (const cat of CATEGORIES) {
    const preds = summary.confusion[cat];
    const entries = Object.entries(preds).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const formatted =
      entries.length > 0 ? entries.map(([pred, count]) => `${pred}: ${count}`).join(', ') : '(none)';
    lines.push(`| ${cat} | ${formatted} |`);
  }

  return `${lines.join('\n')}\n`;
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log(
      'Usage: node scripts/eval-categorizer.js [--data <jsonl>] [--no-llm] [--json]'
    );
    return 0;
  }

  const rows = loadFixtures(args.dataPath);
  const summary = await evaluateCategorizer(rows, { noLlm: args.noLlm });

  if (args.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    process.stdout.write(formatReport(summary));
  }
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(`Error: ${err.message}`);
      process.exitCode = 1;
    });
}

module.exports = {
  DEFAULT_DATA_PATH,
  parseArgs,
  loadFixtures,
  evaluateCategorizer,
  formatReport,
  main
};
