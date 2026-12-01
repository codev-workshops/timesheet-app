const { readFileSync, readdirSync } = require('node:fs');
const { dirname, join, relative } = require('node:path');
const { promisify } = require('node:util');
const { privateText } = require('./live-fixture.cjs');
const { yauzl } = require(join(dirname(require.resolve('playwright-core/package.json')), 'lib/utilsBundle.js'));

function checked(value) {
  if (privateText(value)) throw new Error('Private fixture content was found; do not publish this report');
}

async function verifyReport() {
  const root = join(__dirname, 'playwright-report');
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  checked(html);
  const archive = html.match(/data:application\/zip;base64,([A-Za-z0-9+/=]+)/)?.[1];
  if (!archive) throw new Error('Playwright HTML report is missing its test data');
  const zip = await promisify(yauzl.fromBuffer)(Buffer.from(archive, 'base64'), { lazyEntries: true });
  await new Promise((resolve, reject) => {
    zip.on('end', resolve).on('error', reject).on('entry', async entry => {
      try {
        const stream = await promisify(zip.openReadStream.bind(zip))(entry);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        checked(Buffer.concat(chunks).toString('utf8'));
        zip.readEntry();
      } catch (error) {
        zip.close();
        reject(error);
      }
    });
    zip.readEntry();
  });
  for (const folder of [root, join(__dirname, 'test-results')]) {
    for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      if (relative(folder, path).includes('-live') && /\.(zip|webm|png)$/.test(entry.name)) {
        throw new Error('Unexpected trace, video or screenshot for a live test');
      }
      if (/\.(json|txt|md|log)$/.test(entry.name)) checked(readFileSync(path, 'utf8'));
    }
  }
  console.log('Playwright HTML/report artifacts: no canary or service credential found');
}

verifyReport().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
