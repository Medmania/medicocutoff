#!/usr/bin/env node
/**
 * Builds data_index.json — the small metadata file the app loads first.
 *
 * The app used to fetch all 17 cutoff files (54 MB) before rendering anything.
 * It now loads this index (a few hundred KB) to fill the dropdowns, then fetches
 * only the cutoff files the user's filters actually need.
 *
 * Run this after adding or replacing any *.json cutoff file:
 *   node tools/build-index.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// Reuse the app's own normalisers so index values match rendered values exactly.
const start = html.indexOf('const CANONICAL_COLLEGES');
const endMarker = 'function normalizeQuotaName(raw)';
const endIdx = html.indexOf(endMarker);
const fnEnd = html.indexOf('\n        }', endIdx);
const normaliserSrc = html.slice(start, fnEnd + 10);
const { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory } =
  new Function(normaliserSrc + '\nreturn { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory };')();

const files = fs.readdirSync(ROOT).filter(f => /^(NEETPG|INICET)_.*\.json$/.test(f)).sort();

const exams = new Set(), years = new Set(), rounds = new Set();
const quotas = new Set(), categories = new Set(), institutes = new Set(), courses = new Set();
const fileMeta = [];
let totalRows = 0;

for (const file of files) {
  const rows = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  if (!Array.isArray(rows) || !rows.length) {
    console.warn(`skip ${file}: not a non-empty array`);
    continue;
  }
  const seen = new Set();
  for (const r of rows) {
    const exam = String(r.Exam || 'NEET PG').trim();
    const year = String(r.Year || '').trim();
    const round = String(r.Round || '').trim();
    seen.add(`${exam}|${year}|${round}`);
    exams.add(exam); years.add(year); rounds.add(round);
    if (r.Allotted_Quota) quotas.add(normalizeQuotaName(r.Allotted_Quota));
    if (r.Allotted_Category) categories.add(normalizeCategory(r.Allotted_Category));
    const inst = getCanonicalCollegeIdentity(r.Allotted_Institute);
    if (inst && inst !== 'N/A') institutes.add(inst);
    const crs = normalizeCourseName(r.Course);
    if (crs) courses.add(crs);
  }
  if (seen.size !== 1) {
    console.warn(`skip ${file}: mixes ${seen.size} exam/year/round combinations — split it first`);
    continue;
  }
  const [exam, year, round] = [...seen][0].split('|');
  // Per-file option lists, so the dropdowns can show only what this exam actually has.
  const fileQuotas = [...new Set(rows.map(r => r.Allotted_Quota ? normalizeQuotaName(r.Allotted_Quota) : null).filter(Boolean))].sort();
  const fileCategories = [...new Set(rows.map(r => r.Allotted_Category ? normalizeCategory(r.Allotted_Category) : null).filter(Boolean))].sort();
  fileMeta.push({ file, exam, year, round, rows: rows.length, quotas: fileQuotas, categories: fileCategories });
  totalRows += rows.length;
}

const sortYears = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const out = {
  generated: new Date().toISOString().slice(0, 10),
  total_rows: totalRows,
  files: fileMeta,
  exams: [...exams].sort(),
  years: [...years].sort(sortYears),
  rounds: [...rounds].sort(),
  quotas: [...quotas].sort(),
  categories: [...categories].sort(),
  institutes: [...institutes].sort(),
  courses: [...courses].sort(),
};

const dest = path.join(ROOT, 'data_index.json');
fs.writeFileSync(dest, JSON.stringify(out));
console.log(`wrote ${dest}`);
console.log(`  ${fileMeta.length} files, ${totalRows.toLocaleString()} rows`);
console.log(`  ${out.institutes.length} institutes, ${out.courses.length} courses, ${out.years.length} years`);
console.log(`  ${(fs.statSync(dest).size / 1024).toFixed(0)} KB`);
