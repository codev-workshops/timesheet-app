#!/usr/bin/env node
// Summarize the licenses in CycloneDX SBOMs and flag copyleft, restrictive or
// undeclared licenses.
//
// Usage: node scripts/sbom-license-audit.js [--json] sbom/*.cdx.json
// Exits 1 if any component has a copyleft or restrictive license.
'use strict';

const fs = require('fs');
const path = require('path');

const PERMISSIVE = new Set([
  'MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD',
  'BlueOak-1.0.0', 'Zlib', 'Python-2.0', 'CC0-1.0', 'Unlicense', 'WTFPL',
]);
const ATTRIBUTION = new Set(['CC-BY-3.0', 'CC-BY-4.0']);
const COPYLEFT = /\b(A?GPL|LGPL|MPL|EPL|EUPL|CDDL|OSL|CPAL|SSPL|CC-BY-(NC-)?SA)\b/i;
const RESTRICTIVE = /\b(BUSL|Commons-Clause|CC-BY-NC|CC-BY-ND|Elastic|PolyForm|UNLICENSED|SEE LICENSE)\b/i;

function licenseOf(component) {
  const parts = (component.licenses || []).map((l) =>
    l.expression || (l.license && (l.license.id || l.license.name)));
  return [...new Set(parts.filter(Boolean))].join(' AND ') || null;
}

const RANK = ['permissive', 'attribution', 'unknown', 'weak-copyleft', 'copyleft', 'restrictive'];

function classifyTerm(term) {
  const id = term.split(/\s+WITH\s+/i)[0];
  if (RESTRICTIVE.test(id)) return 'restrictive';
  if (/^(A?GPL|SSPL)/i.test(id)) return 'copyleft';
  if (COPYLEFT.test(id)) return 'weak-copyleft';
  if (ATTRIBUTION.has(id)) return 'attribution';
  if (PERMISSIVE.has(id)) return 'permissive';
  return 'unknown';
}

// Classify an SPDX expression (AND binds tighter than OR). For OR the most
// permissive option wins; for AND the most restrictive term applies.
function classify(expr) {
  if (!expr) return 'unknown';
  const tokens = expr.match(/\(|\)|[^\s()]+(?:\s+WITH\s+[^\s()]+)?/gi) || [];
  let pos = 0;
  const combine = (cats, pick) => RANK[pick(...cats.map((c) => RANK.indexOf(c)))];
  function atom() {
    if (tokens[pos] === '(') {
      pos += 1;
      const c = orExpr();
      if (tokens[pos] === ')') pos += 1;
      return c;
    }
    const term = tokens[pos];
    pos += 1;
    return term ? classifyTerm(term) : 'unknown';
  }
  function andExpr() {
    const cats = [atom()];
    while (/^AND$/i.test(tokens[pos] || '')) { pos += 1; cats.push(atom()); }
    return combine(cats, Math.max);
  }
  function orExpr() {
    const cats = [andExpr()];
    while (/^OR$/i.test(tokens[pos] || '')) { pos += 1; cats.push(andExpr()); }
    return combine(cats, Math.min);
  }
  const result = orExpr();
  return pos === tokens.length ? result : 'unknown';
}

// Each entry in a component's `licenses` applies, so the most restrictive wins.
function categoryOf(component) {
  const cats = (component.licenses || []).map((l) => {
    if (l.expression) return classify(l.expression);
    const lic = l.license || {};
    return classifyTerm(lic.id || lic.name || '');
  });
  if (cats.length === 0) return 'unknown';
  return RANK[Math.max(...cats.map((c) => RANK.indexOf(c)))];
}

function prop(component, name) {
  const p = (component.properties || []).find((x) => x.name === name);
  return p && p.value;
}

function audit(file) {
  const bom = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rootRef = bom.metadata && bom.metadata.component && bom.metadata.component['bom-ref'];
  const deps = new Map((bom.dependencies || []).map((d) => [d.ref, d.dependsOn || []]));
  const direct = new Set(deps.get(rootRef) || []);
  const components = (bom.components || []).map((c) => {
    const license = licenseOf(c);
    return {
      name: c.group ? `${c.group}/${c.name}` : c.name,
      version: c.version,
      license,
      category: categoryOf(c),
      scope: prop(c, 'cdx:npm:package:development') === 'true' ? 'dev' : 'prod',
      relation: direct.has(c['bom-ref']) ? 'direct' : 'transitive',
      path: prop(c, 'cdx:npm:package:path'),
    };
  });
  return { project: path.basename(file).replace(/\.cdx\.json$/, ''), components };
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const files = args.filter((a) => a !== '--json');
  if (files.length === 0) {
    console.error('Usage: node scripts/sbom-license-audit.js [--json] sbom/*.cdx.json');
    process.exit(2);
  }
  const results = files.map(audit);
  const flagged = results.flatMap((r) => r.components
    .filter((c) => c.category !== 'permissive')
    .map((c) => ({ project: r.project, ...c })));

  if (asJson) {
    console.log(JSON.stringify({ results, flagged }, null, 2));
  } else {
    for (const r of results) {
      const counts = {};
      for (const c of r.components) counts[c.license || 'NONE'] = (counts[c.license || 'NONE'] || 0) + 1;
      const prod = r.components.filter((c) => c.scope === 'prod').length;
      const directCount = r.components.filter((c) => c.relation === 'direct').length;
      console.log(`\n${r.project}: ${r.components.length} components (${prod} prod, ${r.components.length - prod} dev; ${directCount} direct)`);
      for (const [lic, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
        console.log(`  ${String(n).padStart(4)}  ${lic}`);
      }
    }
    console.log('\nNon-permissive or undeclared licenses:');
    if (flagged.length === 0) console.log('  none');
    for (const f of flagged) {
      console.log(`  [${f.category}] ${f.project}: ${f.name}@${f.version} (${f.license || 'NONE'}) ${f.scope}/${f.relation} ${f.path}`);
    }
  }
  const blocking = flagged.filter((f) => ['copyleft', 'weak-copyleft', 'restrictive'].includes(f.category));
  process.exitCode = blocking.length > 0 ? 1 : 0;
}

main();
