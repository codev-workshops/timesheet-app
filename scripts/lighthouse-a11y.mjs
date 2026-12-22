#!/usr/bin/env node

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const PUBLIC_ROUTES = ['/login'];
const AUTHENTICATED_ROUTES = ['/dashboard', '/work-entries', '/clients', '/reports'];
const DEFAULT_BASE_URL = 'http://127.0.0.1:5173';
const DEFAULT_THRESHOLD = 90;
const AUDIT_EMAIL = 'a11y-audit@example.com';

function parseArgs(argv) {
  const args = {
    baseUrl: DEFAULT_BASE_URL,
    threshold: DEFAULT_THRESHOLD,
    reportPath: null,
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base-url' && argv[i + 1]) {
      args.baseUrl = argv[++i].replace(/\/$/, '');
    } else if (arg === '--threshold' && argv[i + 1]) {
      args.threshold = Number(argv[++i]);
    } else if (arg === '--report' && argv[i + 1]) {
      args.reportPath = argv[++i];
    }
  }

  return args;
}

function findChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }

  const candidates = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  for (const bin of ['google-chrome', 'chromium', 'chromium-browser']) {
    try {
      const resolved = execFileSync('which', [bin], { encoding: 'utf8' }).trim();
      if (resolved && fs.existsSync(resolved)) {
        return resolved;
      }
    } catch {
      // Try next candidate
    }
  }

  throw new Error('Could not find Chrome/Chromium binary. Set CHROME_PATH.');
}

async function loadDependencies() {
  const require = createRequire(import.meta.url);
  const searchPaths = [
    process.env.LH_MODULES_DIR,
    process.cwd(),
  ].filter(Boolean);

  const lighthousePath = require.resolve('lighthouse', { paths: searchPaths });
  const puppeteerPath = require.resolve('puppeteer-core', { paths: searchPaths });

  const [{ default: lighthouse }, puppeteerMod] = await Promise.all([
    import(pathToFileURL(lighthousePath).href),
    import(pathToFileURL(puppeteerPath).href),
  ]);

  return {
    lighthouse,
    puppeteer: puppeteerMod.default ?? puppeteerMod,
  };
}

function extractViolations(lhr) {
  const a11yCategory = lhr.categories?.accessibility;
  if (!a11yCategory) {
    return [];
  }

  const violations = [];
  for (const ref of a11yCategory.auditRefs) {
    const audit = lhr.audits?.[ref.id];
    if (!audit || audit.score === null || audit.score >= 1) {
      continue;
    }

    const items = (audit.details?.items ?? [])
      .slice(0, 5)
      .map((item) => {
        const node = item.node ?? item;
        return {
          selector: node.selector || node.path || '',
          snippet: node.snippet || '',
          explanation: node.explanation || '',
        };
      })
      .filter((item) => item.selector || item.snippet);

    violations.push({
      id: audit.id,
      title: audit.title,
      weight: ref.weight,
      items,
    });
  }

  return violations.sort((a, b) => b.weight - a.weight);
}

async function auditRoute(lighthouse, url, port, { disableStorageReset }) {
  const result = await lighthouse(url, {
    port,
    output: 'json',
    logLevel: 'error',
    onlyCategories: ['accessibility'],
    disableStorageReset,
    formFactor: 'desktop',
    screenEmulation: {
      mobile: false,
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      disabled: false,
    },
  });

  const lhr = result.lhr;
  const rawScore = lhr.categories?.accessibility?.score ?? 0;
  const score = Math.round(rawScore * 100);
  const violations = extractViolations(lhr);

  return {
    finalUrl: lhr.finalDisplayedUrl || url,
    score,
    violations,
  };
}

async function authenticateBrowser(browser, baseUrl) {
  const page = await browser.newPage();
  try {
    await page.goto(`${baseUrl}/login`, { waitUntil: 'networkidle0' });
    const loginRes = await page.evaluate(async (email) => {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!response.ok) {
        return { ok: false, status: response.status, text: await response.text() };
      }
      localStorage.setItem('userEmail', email);
      return { ok: true };
    }, AUDIT_EMAIL);

    if (!loginRes.ok) {
      throw new Error(`Authentication failed (${loginRes.status}): ${loginRes.text}`);
    }

    await page.goto(`${baseUrl}/dashboard`, { waitUntil: 'networkidle0' });
    if (new URL(page.url()).pathname === '/login') {
      throw new Error('Authentication did not persist: redirected back to /login');
    }
  } finally {
    await page.close();
  }
}

function buildMarkdownReport(results, threshold) {
  const failing = results.filter((r) => r.score < threshold);
  const statusHeading = failing.length > 0
    ? `## Lighthouse Accessibility Check Failed`
    : `## Lighthouse Accessibility Check Passed`;

  const lines = [
    statusHeading,
    '',
    `Threshold: **${threshold}/100**`,
    '',
    '| Route | Accessibility Score | Status |',
    '| --- | ---: | --- |',
  ];

  for (const r of results) {
    const status = r.score >= threshold ? 'PASS' : 'FAIL';
    lines.push(`| \`${r.route}\` | **${r.score}** / 100 | ${status} |`);
  }

  if (failing.length > 0) {
    lines.push('', '### Failing Routes & Violations');
    for (const r of failing) {
      lines.push('', `#### \`${r.route}\` (Score: ${r.score}/100, below ${threshold})`);
      if (r.violations.length === 0) {
        lines.push('- No individual audit details reported.');
      } else {
        for (const v of r.violations) {
          lines.push(`- **${v.title}** (\`${v.id}\`)`);
          for (const item of v.items) {
            const detail = item.selector
              ? `\`${item.selector}\`${item.snippet ? ` — \`${item.snippet.replace(/`/g, "'").slice(0, 120)}\`` : ''}`
              : `\`${item.snippet.replace(/`/g, "'").slice(0, 120)}\``;
            lines.push(`  - ${detail}`);
          }
        }
      }
    }
  }

  return lines.join('\n') + '\n';
}

async function main() {
  const { baseUrl, threshold, reportPath } = parseArgs(process.argv);
  const chromePath = findChromePath();
  const { lighthouse, puppeteer } = await loadDependencies();

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });

  try {
    const wsEndpoint = browser.wsEndpoint();
    const port = Number(new URL(wsEndpoint).port);
    const results = [];

    for (const route of PUBLIC_ROUTES) {
      const audit = await auditRoute(lighthouse, `${baseUrl}${route}`, port, {
        disableStorageReset: false,
      });
      results.push({ route, ...audit });
    }

    await authenticateBrowser(browser, baseUrl);

    for (const route of AUTHENTICATED_ROUTES) {
      const audit = await auditRoute(lighthouse, `${baseUrl}${route}`, port, {
        disableStorageReset: true,
      });
      results.push({ route, ...audit });
    }

    const report = buildMarkdownReport(results, threshold);
    console.log(report);

    if (reportPath) {
      fs.writeFileSync(reportPath, report, 'utf8');
    }

    const failing = results.filter((r) => r.score < threshold);
    if (failing.length > 0) {
      const summary = failing.map((r) => `${r.route} (${r.score})`).join(', ');
      console.error(`Accessibility score dropped below ${threshold} on: ${summary}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
