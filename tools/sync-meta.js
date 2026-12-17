#!/usr/bin/env node
/**
 * Keep the static meta tags in step with data_index.json.
 *
 * The header badge and the year span are filled at runtime, but the description
 * and Open Graph tags are static text a crawler reads before any JavaScript
 * runs - and they had drifted (1,70,000+ against 1,75,000+ rows, "2022-2025"
 * against data running to 2026). This rewrites them from the index.
 *
 *   node tools/sync-meta.js [--check]
 */
const fs = require('fs');
const crypto = require('crypto');

// The service worker version was bumped by hand, and a git revert once put it
// back to an old value while the CSS kept changing - so installed copies served
// a stale stylesheet for several deploys. Derive it from the shell itself, so it
// changes exactly when the shell changes and can never silently stall.
{
  const path = require('path');
  const ROOT = path.join(__dirname, '..');
  const shell = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    + fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const hash = crypto.createHash('sha1').update(shell).digest('hex').slice(0, 10);
  const swPath = path.join(ROOT, 'sw.js');
  const sw = fs.readFileSync(swPath, 'utf8');
  const next = sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${hash}';`);
  if (next !== sw) {
    fs.writeFileSync(swPath, next);
    console.log('sw shell version ->', hash);
  } else {
    console.log('sw shell version already', hash);
  }
}

const path = require('path');

const ROOT = path.join(__dirname, '..');
const check = process.argv.includes('--check');
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data_index.json'), 'utf8'));

const rows = index.total_rows;
const rounded = Math.floor(rows / 1000) * 1000;
const count = rounded.toLocaleString('en-IN') + '+';

const years = index.years.map(y => parseInt(String(y).slice(0, 4), 10)).filter(n => !isNaN(n));
const firstYear = Math.min(...years);
const lastYear = Math.max(...years);

// Read in the order a student meets them, not alphabetically.
const ORDER = ['NEET UG', 'NEET PG', 'INI-CET'];
const exams = ORDER.filter(e => (index.exams || []).includes(e))
  .concat((index.exams || []).filter(e => !ORDER.includes(e)).sort());
const examText = exams.length > 2
  ? `${exams.slice(0, -1).join(', ')} and ${exams[exams.length - 1]}`
  : exams.join(' and ') || 'NEET PG and INI-CET';

const DESCRIPTION = `Search ${count} ${examText} allotment rows by rank, college, course, quota and category. ` +
  `See opening and closing ranks for every round from ${firstYear} to ${lastYear}.`;
const OG = `Find the closing rank for any college, course and quota across ${examText} ${firstYear}-${lastYear}. ` +
  `Free to search, updated every round.`;

const file = path.join(ROOT, 'index.html');
let html = fs.readFileSync(file, 'utf8');
const before = html;

html = html.replace(/<meta name="description" content="[^"]*">/,
  `<meta name="description" content="${DESCRIPTION}">`);
html = html.replace(/<meta property="og:description" content="[^"]*">/,
  `<meta property="og:description" content="${OG}">`);
html = html.replace(/<meta name="twitter:description" content="[^"]*">/,
  `<meta name="twitter:description" content="${OG}">`);
// the static fallback the page shows before the index loads
html = html.replace(/<span id="recordsCount">[^<]*<\/span>/,
  `<span id="recordsCount">${count}</span>`);
html = html.replace(/<span id="sessionSpan">[^<]*<\/span>/,
  `<span id="sessionSpan">${firstYear} – ${lastYear}</span>`);

if (check) {
  const stale = [];
  if (!html.includes(`content="${DESCRIPTION}"`)) stale.push('description');
  if (!html.includes(`content="${OG}"`)) stale.push('og:description');
  if (!html.includes(`<meta name="twitter:description" content="${OG}">`)) stale.push('twitter:description');
  if (!html.includes(`<span id="recordsCount">${count}</span>`)) stale.push('recordsCount');
  if (!html.includes(`<span id="sessionSpan">${firstYear} – ${lastYear}</span>`)) stale.push('sessionSpan');
  if (stale.length) {
    console.error('Meta tags are out of date: ' + stale.join(', '));
    console.error('Run: node tools/sync-meta.js');
    process.exit(1);
  }
  console.log(`meta tags match the index (${count} rows, ${firstYear}–${lastYear})`);
} else {
  fs.writeFileSync(file, html, 'utf8');
  console.log(html === before ? 'meta tags already current' : `meta tags updated: ${count} rows, ${firstYear}–${lastYear}`);
}

// The web app manifest carries the same claim and drifted by 40,000 rows.
const manifestPath = path.join(ROOT, 'manifest.webmanifest');
if (fs.existsSync(manifestPath)) {
  const raw = fs.readFileSync(manifestPath, 'utf8');
  const next = raw.replace(/"description":\s*"[^"]*"/,
    `"description": ${JSON.stringify(DESCRIPTION)}`);
  if (check) {
    if (next !== raw) { console.error('manifest description is out of date'); process.exit(1); }
    console.log('manifest description matches the index');
  } else if (next !== raw) {
    fs.writeFileSync(manifestPath, next, 'utf8');
    console.log('manifest description updated');
  }
}
