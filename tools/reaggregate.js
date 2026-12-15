#!/usr/bin/env node
/**
 * Re-aggregate every data file on canonical keys.
 *
 * The files were aggregated when colleges, courses, quotas and categories were
 * still raw text, so two spellings of the same college produced two rows in the
 * same file. Now that they are canonicalised, those pairs collapse onto one key
 * and show up as duplicates. This merges them: opening = min, closing = max,
 * seats = sum, exactly as the original aggregation did.
 *
 *   node tools/reaggregate.js [--dry]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const start = html.indexOf('let COLLEGE_MAP');
const endIdx = html.indexOf('function normalizeQuotaName');
const fnEnd = html.indexOf('\n        }', endIdx);
let src = html.slice(start, fnEnd + 10);

const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data_index.json'), 'utf8'));
// The normalisers read these from their closure, so they have to be in the
// source before it is evaluated.
src = src.replace('let COLLEGE_MAP = {};', `let COLLEGE_MAP = ${JSON.stringify(index.college_map)};`)
         .replace('let COURSE_MAP = {};', `let COURSE_MAP = ${JSON.stringify(index.course_map)};`);
const N = new Function(src + '\nreturn { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory };')();

const dry = process.argv.includes('--dry');
const files = fs.readdirSync(ROOT).filter(f => /^(NEETPG|INICET|NEETUG)_.*\.json$/.test(f)).sort();

let before = 0, after = 0, merged = 0;
for (const file of files) {
  const rows = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  before += rows.length;

  const groups = new Map();
  for (const r of rows) {
    const inst = N.getCanonicalCollegeIdentity(r.Allotted_Institute);
    const course = N.normalizeCourseName(r.Course);
    const quota = N.normalizeQuotaName(r.Allotted_Quota);
    const cat = N.normalizeCategory(r.Allotted_Category);
    const key = [inst, course, quota, cat].join('|');

    if (!groups.has(key)) {
      groups.set(key, {
        // keep the most common raw spelling so the row still reads like the PDF
        raw: [r.Allotted_Institute, r.Course, r.Allotted_Quota, r.Allotted_Category],
        rawCount: new Map(),
        opening: r.Opening_Rank,
        closing: r.Closing_Rank,
        seats: r.Total_Seats || 0,
        n: 1,
      });
    } else {
      const g = groups.get(key);
      g.opening = Math.min(g.opening, r.Opening_Rank);
      g.closing = Math.max(g.closing, r.Closing_Rank);
      g.seats += r.Total_Seats || 0;
      g.n += 1;
    }
    const g = groups.get(key);
    const rawKey = [r.Allotted_Institute, r.Course, r.Allotted_Quota, r.Allotted_Category].join('\u0001');
    g.rawCount.set(rawKey, (g.rawCount.get(rawKey) || 0) + 1);
  }

  const out = [];
  for (const g of groups.values()) {
    const best = [...g.rawCount.entries()].sort((a, b) => b[1] - a[1])[0][0].split('\u0001');
    out.push({
      Allotted_Quota: best[2],
      Allotted_Institute: best[0],
      Course: best[1],
      Allotted_Category: best[3],
      Opening_Rank: g.opening,
      Closing_Rank: g.closing,
      Total_Seats: g.seats,
    });
    if (g.n > 1) merged += g.n - 1;
  }

  after += out.length;
  if (!dry) fs.writeFileSync(path.join(ROOT, file), JSON.stringify(out), 'utf8');
  if (out.length !== rows.length) console.log(`  ${file}: ${rows.length} -> ${out.length} rows`);
}

console.log(`rows ${before.toLocaleString()} -> ${after.toLocaleString()} (${merged.toLocaleString()} duplicate rows merged)${dry ? '  [dry run]' : ''}`);
