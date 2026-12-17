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
const start = html.indexOf('let COLLEGE_MAP');   // include the alias map + key normaliser
const endMarker = 'function normalizeQuotaName(raw)';
const endIdx = html.indexOf(endMarker);
const fnEnd = html.indexOf('\n        }', endIdx);
const normaliserSrc = html.slice(start, fnEnd + 10);
const { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory } =
  new Function(normaliserSrc + '\nreturn { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory };')();

const files = fs.readdirSync(ROOT).filter(f => /^(NEETPG|INICET|NEETUG)_.*\.json$/.test(f)).sort();

// The PDFs spell the same college slightly differently from round to round.
// Group every spelling by its letters and digits only, then choose one display
// name per group - the one the canonicaliser produces most often.
const normCollegeKey = (raw) => String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const collegeSpellings = new Map();   // key -> Map(canonicalName -> count)
const courseSpellings = new Map();    // same idea for course names

// Hand-checked names for courses the PDFs mangle beyond repair, written once
// by reading all 136 of them. tools/course-canonical.json holds the list.
const CURATED_COURSES = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'course-canonical.json'), 'utf8'));

// Exam / year / round live in the filename, not on every row.
function parseFileName(file) {
  const base = file.replace(/\.json$/, '');
  let exam, year, rest;
  if (base.startsWith('NEETUG_')) {
    const m = base.match(/^NEETUG_(\d{4})_(.+)$/);
    exam = 'NEET UG';
    year = m[1];
    rest = m[2];
  } else if (base.startsWith('INICET_')) {
    const m = base.match(/^INICET_(\d{4})_([A-Z]+)_(.+)$/);
    exam = 'INI-CET';
    year = `${m[1]} (${m[2].charAt(0)}${m[2].slice(1).toLowerCase()})`;
    rest = m[3];
  } else {
    const m = base.match(/^NEETPG_(\d{4})_(.+)$/);
    exam = 'NEET PG';
    year = m[1];
    rest = m[2];
  }
  const words = rest.replace(/_/g, ' ');
  const named = {
    'STRAY ROUND': 'Stray Round',
    'SPECIAL STRAY ROUND': 'Special Stray Round',
    'MOPUP ROUND': 'Mop-up Round',
    'MOCK ROUND': 'Mock Round',
    'OPEN ROUND': 'Open Round',
  };
  const round = named[words] || words.replace(/^ROUND\s*(\d)$/, 'Round $1');
  return { exam, year, round };
}

const exams = new Set(), years = new Set(), rounds = new Set(), streams = new Set();
const quotas = new Set(), categories = new Set(), institutes = new Set(), courses = new Set();
const collegeFileSet = new Map();
const fileMeta = [];
let totalRows = 0;

for (const file of files) {
  const rows = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  if (!Array.isArray(rows) || !rows.length) {
    console.warn(`skip ${file}: not a non-empty array`);
    continue;
  }
  const meta = parseFileName(file);
  const seen = new Set([`${meta.exam}|${meta.year}|${meta.round}`]);
  for (const r of rows) {
    const { exam, year, round } = meta;
    exams.add(exam); years.add(year); rounds.add(round);
    if (r.Allotted_Quota) quotas.add(normalizeQuotaName(r.Allotted_Quota));
    if (r.Stream) streams.add(r.Stream);
    if (r.Allotted_Category) categories.add(normalizeCategory(r.Allotted_Category));
    const inst = getCanonicalCollegeIdentity(r.Allotted_Institute);
    if (inst && inst !== 'N/A') {
      institutes.add(inst);
      if (!collegeFileSet.has(inst)) collegeFileSet.set(inst, new Set());
      collegeFileSet.get(inst).add(file);
      const key = normCollegeKey(r.Allotted_Institute);
      if (!collegeSpellings.has(key)) collegeSpellings.set(key, new Map());
      const bucket = collegeSpellings.get(key);
      bucket.set(inst, (bucket.get(inst) || 0) + 1);
    }
    // The normaliser's own output, then the curated list, then the spelling merge.
    const displayCourse = normalizeCourseName(r.Course);
    const crs = CURATED_COURSES[displayCourse] || displayCourse;
    if (crs) {
      courses.add(crs);
      // the normalised name too: the app renders that, so it must be selectable
      if (displayCourse) courses.add(displayCourse);
      const ck = normCollegeKey(displayCourse);
      if (!courseSpellings.has(ck)) courseSpellings.set(ck, new Map());
      const cBucket = courseSpellings.get(ck);
      cBucket.set(crs, (cBucket.get(crs) || 0) + 1);
    }
  }
  const { exam, year, round } = meta;
  // Per-file option lists, so the dropdowns can show only what this exam actually has.
  const fileQuotas = [...new Set(rows.map(r => r.Allotted_Quota ? normalizeQuotaName(r.Allotted_Quota) : null).filter(Boolean))].sort();
  const fileCategories = [...new Set(rows.map(r => r.Allotted_Category ? normalizeCategory(r.Allotted_Category) : null).filter(Boolean))].sort();
  fileMeta.push({ file, exam, year, round, rows: rows.length, quotas: fileQuotas, categories: fileCategories });
  totalRows += rows.length;
}

// One display name per raw spelling group: most frequent, then shortest, then
// alphabetical.
const firstPass = new Map();          // rawKey -> display name
for (const [key, bucket] of collegeSpellings) {
  firstPass.set(key, [...bucket.entries()].sort((a, b) =>
    b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0]);
}

// Second pass: the short code in brackets is something this code derives, not
// part of the college's identity, so 'X, NH 9 [MAMC]' and 'X, NH-9 [MAMCN]'
// are the same college. Group on the name with the bracket removed.
const withoutCode = (name) => name.replace(/\[[^\]]*\]/g, '');
const secondPass = new Map();         // bareKey -> [displayName, count]
for (const [key, name] of firstPass) {
  const bare = normCollegeKey(withoutCode(name));
  if (!secondPass.has(bare)) secondPass.set(bare, new Map());
  const bucket = secondPass.get(bare);
  bucket.set(name, (bucket.get(name) || 0) + 1);
}

const collegeMap = {};
const canonicalNames = new Set();
for (const [key, name] of firstPass) {
  const bare = normCollegeKey(withoutCode(name));
  const chosen = [...secondPass.get(bare).entries()].sort((a, b) =>
    b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0];
  collegeMap[key] = chosen;
  canonicalNames.add(chosen);
}

// Third pass: merges a human approved by reading the near-duplicate review.
// tools/college-merges.json holds [{from, to}] for colleges the PDFs name
// differently enough that no rule could join them safely.
const mergesPath = path.join(__dirname, 'college-merges.json');
if (fs.existsSync(mergesPath)) {
  const approved = JSON.parse(fs.readFileSync(mergesPath, 'utf8'));
  const toCanonical = new Map(approved.map(m => [m.from, m.to]));
  let applied = 0;
  for (const [key, name] of Object.entries(collegeMap)) {
    const dest = toCanonical.get(name);
    if (dest && dest !== name) { collegeMap[key] = dest; applied++; }
  }
  // Merge targets are written by hand and can carry the same PDF artefacts as
  // the raw names, so they are tidied like everything else.
  const tidy = (n) => String(n)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\bDr\.\./gi, 'Dr.')
    .replace(/\bGovernment\./gi, 'Government')
    .replace(/([a-z])(MEDICAL|DENTAL)\b/g, '$1 $2')
    .replace(/\(\s*A UNIT OF[^)]*\)/gi, '')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const m of approved) { m.from = tidy(m.from); m.to = tidy(m.to); }
  for (const [k, v] of Object.entries(collegeMap)) collegeMap[k] = tidy(v);

  for (const m of approved) canonicalNames.delete(m.from);
  for (const name of Object.values(collegeMap)) canonicalNames.add(name);
  console.log(`  approved merges: ${approved.length} (${applied} spellings remapped)`);
}

// A merge can leave two names that differ only by the bracketed code
// ('... DEHRADUN [GDMC]' and '... DEHRADUN [GDMCD]'), because the grouping above
// ran before the approved list was applied. Collapse those too.
{
  const byBare = new Map();
  for (const name of Object.values(collegeMap)) {
    const bare = normCollegeKey(withoutCode(name));
    if (!byBare.has(bare)) byBare.set(bare, new Map());
    const bucket = byBare.get(bare);
    bucket.set(name, (bucket.get(name) || 0) + 1);
  }
  const finalName = new Map();
  for (const [bare, bucket] of byBare) {
    finalName.set(bare, [...bucket.entries()].sort((a, b) =>
      b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0]);
  }
  let collapsed = 0;
  for (const [key, name] of Object.entries(collegeMap)) {
    const bare = normCollegeKey(withoutCode(name));
    const chosen = finalName.get(bare);
    if (chosen && chosen !== name) { collegeMap[key] = chosen; collapsed++; }
  }
  if (collapsed) console.log(`  post-merge code collapse: ${collapsed} spellings remapped`);
  canonicalNames.clear();
  for (const name of Object.values(collegeMap)) canonicalNames.add(name);
}

// Course names break the same way: 'MD (Microbiology)' and 'MD (Microbi Ology)'
// are one course. Grouped on letters and digits, keeping the most common form.
const courseMap = {};
const canonicalCourses = new Set();
for (const [key, bucket] of courseSpellings) {
  const best = [...bucket.entries()].sort((a, b) =>
    b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0];
  courseMap[key] = best;
  canonicalCourses.add(best);
}

// Two different colleges can share an acronym: JAWAHARLAL NEHRU MEDICAL
// COLLEGE, AJMER / ALIGARH / AMU all came out as [JNMCA], so search showed
// three entries a student could not tell apart. Make the code unique by
// appending the town, and rewrite the map so the runtime agrees with the index.
{
  const codeOf = n => { const m = n.match(/\[([A-Z0-9]+)\]\s*$/); return m ? m[1] : null; };
  const bareOf = n => n.replace(/\s*\[[A-Z0-9]+\]\s*$/, '').trim();
  const byCode = new Map();
  for (const name of canonicalNames) {
    const c = codeOf(name);
    if (!c) continue;
    if (!byCode.has(c)) byCode.set(c, new Set());
    byCode.get(c).add(bareOf(name));
  }
  const rename = new Map();
  for (const [code, bares] of byCode) {
    if (bares.size < 2) continue;
    const used = new Set();
    for (const bare of bares) {
      const name = [...canonicalNames].find(n => bareOf(n) === bare && codeOf(n) === code);
      if (!name) continue;
      const town = (bare.split(',')[1] || '').replace(/[^A-Za-z ]/g, '').trim();
      let suffix = town ? town.split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase() : '';
      if (!suffix || used.has(suffix)) suffix = (suffix || 'X') + (used.size + 1);
      used.add(suffix);
      const renamed = `${bare} [${code}-${suffix}]`;
      rename.set(name, renamed);
      canonicalNames.delete(name);
      canonicalNames.add(renamed);
    }
  }
  let n = 0;
  for (const [k, v] of Object.entries(collegeMap)) {
    if (rename.has(v)) { collegeMap[k] = rename.get(v); n++; }
  }
  if (rename.size) {
    for (const [from, to] of rename) {
      const files = collegeFileSet.get(from);
      if (!files) continue;
      collegeFileSet.delete(from);
      if (!collegeFileSet.has(to)) collegeFileSet.set(to, new Set());
      for (const f of files) collegeFileSet.get(to).add(f);
    }
    console.log(`  codes disambiguated: ${rename.size} names (${n} map entries)`);
  }
}

// The names the runtime will actually produce: canonicalise every raw spelling
// with the finished COLLEGE_MAP. Building the institute list from the first pass
// instead left it listing names that merges and code renames had replaced, so the
// index and the runtime disagreed about which college a row belonged to.
const finalPass = (() => {
  const finalSrc = normaliserSrc
    .replace('let COLLEGE_MAP = {};', 'let COLLEGE_MAP = ' + JSON.stringify(collegeMap) + ';')
    .replace('let COURSE_MAP = {};', 'let COURSE_MAP = ' + JSON.stringify(courseMap) + ';');
  const finalCanon = new Function(finalSrc +
    '\nreturn { getCanonicalCollegeIdentity };')().getCanonicalCollegeIdentity;
  const names = new Set();
  const files_ = new Map();
  for (const file of files) {
    let rows;
    try { rows = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')); } catch { continue; }
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      const inst = finalCanon(r.Allotted_Institute);
      if (!inst || inst === 'N/A') continue;
      names.add(inst);
      if (!files_.has(inst)) files_.set(inst, new Set());
      files_.get(inst).add(file);
    }
  }
  return { institutes: names, college_files: files_ };
})();

const sortYears = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const out = {
  generated: new Date().toISOString().slice(0, 10),
  total_rows: totalRows,
  files: fileMeta,
  exams: [...exams].sort(),
  years: [...years].sort(sortYears),
  rounds: [...rounds].sort(),
  quotas: [...quotas].sort(),
  streams: [...streams].sort(),
  categories: [...categories].sort(),
  institutes: [...finalPass.institutes].sort(),
  // Opening one college used to fetch all 60 files (about 50 MB). This says which
  // files that college actually appears in, so the app can load only those.
  // Recomputed once the names are final: the first pass keyed on names that later
  // merges and code renames replaced, which left 2,455 stale keys and 205
  // colleges with no map at all.
  college_files: Object.fromEntries([...finalPass.college_files].map(([k, v]) => [k, [...v]])),
  college_map: collegeMap,
  // Every name the data can render must be selectable, or a row can show a
  // course that the filter does not offer.
  courses: [...new Set([...canonicalCourses, ...courses])].sort(),
  course_map: courseMap,
};

const dest = path.join(ROOT, 'data_index.json');
fs.writeFileSync(dest, JSON.stringify(out));
console.log(`wrote ${dest}`);
console.log(`  ${fileMeta.length} files, ${totalRows.toLocaleString()} rows`);
console.log(`  ${out.institutes.length} institutes, ${out.courses.length} courses, ${out.years.length} years`);
console.log(`  ${(fs.statSync(dest).size / 1024).toFixed(0)} KB`);
