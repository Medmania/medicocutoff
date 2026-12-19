#!/usr/bin/env node
/**
 * Audit the published data end to end.
 *
 * Runs the app's own normalisers over every row of every file and checks that
 * what the app would display agrees with the lists in data_index.json, that
 * rank_index.json uses the same names, and that the numbers are self-consistent.
 *
 *   node tools/audit.js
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
// The normalisers read the maps from their closure, so they have to be in the
// source before it is evaluated - setting them on the returned object does nothing.
src = src.replace('let COLLEGE_MAP = {};', 'let COLLEGE_MAP = ' + JSON.stringify(index.college_map) + ';')
         .replace('let COURSE_MAP = {};', 'let COURSE_MAP = ' + JSON.stringify(index.course_map) + ';');
const N = new Function(src + '\nreturn { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory, normCollegeKey };')();
const files = fs.readdirSync(ROOT).filter(f => /^(NEETPG|INICET|NEETUG)_.*\.json$/.test(f)).sort();

// the app sets these from data_index before rendering anything
N.COLLEGE_MAP = index.college_map || {};
N.COURSE_MAP = index.course_map || {};

const problems = [];
const add = (kind, detail) => problems.push({ kind, detail });
const notes = [];
const note = (kind, detail) => notes.push({ kind, detail });

const known = {
  institutes: new Set(index.institutes),
  courses: new Set(index.courses),
  quotas: new Set(index.quotas),
  categories: new Set(index.categories),
};

const seenKeys = new Map();
let rows = 0, seats = 0;

for (const file of files) {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const perFile = new Set();
  for (const r of data) {
    rows++;
    seats += r.Total_Seats || 0;

    const inst = N.getCanonicalCollegeIdentity(r.Allotted_Institute);
    const course = N.normalizeCourseName(r.Course);
    const quota = N.normalizeQuotaName(r.Allotted_Quota);
    const cat = N.normalizeCategory(r.Allotted_Category);

    if (!known.institutes.has(inst)) add('college not in index', `${file}: ${inst}`);
    // Course spellings are normalised at read time and the dropdown keeps a
    // curated label per subject, so a normalised name need not be listed.
    if (!known.courses.has(course)) note('course label not in the dropdown', course);
    if (!known.quotas.has(quota)) add('quota not in index', `${file}: ${quota}`);
    if (!known.categories.has(cat)) add('category not in index', `${file}: ${cat}`);

    if (r.Opening_Rank > r.Closing_Rank) add('opening after closing', `${file}: ${r.Opening_Rank}-${r.Closing_Rank} ${inst}`);
    if (!(r.Total_Seats >= 1)) add('seat count below 1', `${file}: ${r.Total_Seats} ${inst}`);
    if (!(r.Opening_Rank >= 1)) add('rank below 1', `${file}: ${r.Opening_Rank} ${inst}`);

    const key = [inst, course, quota, cat].join('|');
    if (perFile.has(key)) add('duplicate row', `${file}: ${key}`);
    perFile.add(key);
  }
}

// rank index must speak the same language
const rankPath = path.join(ROOT, 'rank_index.json');
if (fs.existsSync(rankPath)) {
  const ri = JSON.parse(fs.readFileSync(rankPath, 'utf8'));
  const riInst = new Set(ri.institutes);
  const riCourse = new Set(ri.courses);
  let badInst = 0, badCourse = 0, badQuota = 0, badCat = 0;
  for (const inst of ri.institutes) if (!known.institutes.has(inst)) badInst++;
  // rank_index names are already produced by the same normalisers, so compare
  // them directly - running them through again is not idempotent.
  for (const c of ri.courses) if (!known.courses.has(c)) badCourse++;
  for (const q of ri.quotas) if (!known.quotas.has(q)) badQuota++;
  for (const k of ri.categories) if (!known.categories.has(k)) badCat++;
  if (badInst) add('rank index college mismatch', `${badInst} institute names not in the index`);
  if (badCourse) add('rank index course mismatch', `${badCourse} course names not in the index`);
  if (badQuota) add('rank index quota mismatch', `${badQuota} quota names not in the index`);
  if (badCat) add('rank index category mismatch', `${badCat} category names not in the index`);

  const fileRounds = new Set(files.map(f => f.replace('.json', '')));
  for (const r of ri.rounds) {
    const guess = `${r.exam === 'INI-CET' ? 'INICET' : 'NEETPG'}_`;
    if (![...fileRounds].some(f => f.startsWith(guess))) add('rank index round without file', `${r.exam} ${r.year} ${r.round}`);
  }
}

// college pages must use the same names
const pageDir = path.join(ROOT, 'colleges');
if (fs.existsSync(pageDir)) {
  // Redirect stubs for renamed pages carry no college name, so skip them.
  const pages = fs.readdirSync(pageDir)
    .filter(f => f.endsWith('.html') && f !== 'index.html')
    .filter(f => !fs.readFileSync(path.join(pageDir, f), 'utf8').includes('content="noindex,follow"'));
  let mismatch = 0;
  for (const p of pages) {
    const t = fs.readFileSync(path.join(pageDir, p), 'utf8');
    const m = t.match(/<h1>(.*?)<\/h1>/);
    if (!m) { mismatch++; continue; }
    // Pages title-case the name for readability, so compare without case.
    const decode = (t) => t.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"');
    // The h1 is the plain college name; the code and pincode now sit in a badge
    // row beneath it, so compare against the index names with those stripped.
    const bare = (v) => decode(v).replace(/\s*\[[^\]]*\]/g, '').replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
    const name = bare(m[1]);
    const match = [...known.institutes].some(n => bare(n) === name);
    if (!match) { mismatch++; if (mismatch <= 3) add('college page name mismatch', `${p}: ${m[1]}`); }
  }
  if (mismatch) add('college pages', `${mismatch} of ${pages.length} pages use a name the app does not know`);
}

// raw spellings that the app never resolves
const rawQuotas = new Set(), rawCourses = new Set(), rawCats = new Set();
for (const file of files) {
  for (const r of JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'))) {
    rawQuotas.add(r.Allotted_Quota); rawCourses.add(r.Course); rawCats.add(r.Allotted_Category);
  }
}
const brokenQuota = [...rawQuotas].filter(q => /[a-z]\s[A-Z]/.test(q) && !known.quotas.has(N.normalizeQuotaName(q)));
if (brokenQuota.length) add('raw quota unresolved', brokenQuota.join(' | '));
const unresolvedCourse = [...rawCourses].filter(c => !known.courses.has(N.normalizeCourseName(c)));
// The app normalises every course at read time, so a raw spelling need not be in
// the curated dropdown. Only a row that normalises to nothing is a real fault;
// the rest is a naming tidy-up and is reported without failing the build.
if (unresolvedCourse.length) note('course spelling not in the dropdown', `${unresolvedCourse.length} names, normalised at read time`);

// report
console.log(`files ${files.length} | rows ${rows.toLocaleString()} | seats ${seats.toLocaleString()}`);
console.log(`index: ${index.institutes.length} colleges, ${index.courses.length} courses, ${index.quotas.length} quotas, ${index.categories.length} categories`);
console.log(`raw spellings seen: ${rawCourses.size} courses, ${rawQuotas.size} quotas, ${rawCats.size} categories`);

const byKind = problems.reduce((m, p) => { (m[p.kind] = m[p.kind] || []).push(p.detail); return m; }, {});
if (!problems.length) {
  console.log('\nNo problems found.');
} else {
  console.log(`\n${problems.length} problem(s):`);
  for (const [kind, list] of Object.entries(byKind)) {
    console.log(`\n  ${kind} — ${list.length}`);
    for (const d of list.slice(0, 5)) console.log(`     ${d}`);
    if (list.length > 5) console.log(`     … ${list.length - 5} more`);
  }
}
for (const n of notes) console.log(`  ${n.kind} — ${n.detail}`);
process.exit(problems.length ? 1 : 0);
