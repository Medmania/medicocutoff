// The rank index is built outside the app, so its college names must be run
// through the same canonicaliser the site uses or the two disagree.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
let src = html.slice(html.indexOf('let COLLEGE_MAP'), html.indexOf('\n        }', html.indexOf('function normalizeQuotaName')) + 10);
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data_index.json'), 'utf8'));
src = src.replace('let COLLEGE_MAP = {};', 'let COLLEGE_MAP = ' + JSON.stringify(index.college_map) + ';')
         .replace('let COURSE_MAP = {};', 'let COURSE_MAP = ' + JSON.stringify(index.course_map) + ';');
const N = new Function(src + '\nreturn { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory };')();

const ri = JSON.parse(fs.readFileSync(path.join(ROOT, 'rank_index.json'), 'utf8'));
const known = new Set(index.institutes);
const map = new Map();
const out = [];
for (const name of ri.institutes) {
  // Names that already match the site are left alone; the canonicaliser is not
  // idempotent and would append a second [CODE].
  const c = known.has(name) ? name : N.getCanonicalCollegeIdentity(name);
  if (!map.has(c)) { map.set(c, out.length); out.push(c); }
}
let moved = 0;
for (const r of ri.rounds) for (const row of r.rows) {
  const raw = ri.institutes[row[1]];
  const n = map.get(known.has(raw) ? raw : N.getCanonicalCollegeIdentity(raw));
  if (n !== row[1]) { row[1] = n; moved++; }
}
ri.institutes = out;
fs.writeFileSync(path.join(ROOT, 'rank_index.json'), JSON.stringify(ri));
console.log(`institutes ${ri.institutes.length} | rows remapped ${moved}`);
