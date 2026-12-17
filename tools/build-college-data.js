// One JSON per college, so opening a college fetches its rows instead of whole
// session files (which decoded to about 50 MB for one selection).
//
// The filename is a djb2 hash of the canonical college name, computed the same
// way in the page. That avoids shipping a 5,609-entry name-to-file map.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
// outside colleges/, which the page builder wipes on every run
const OUT = path.join(ROOT, 'college_data');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
let src = html.slice(html.indexOf('let COLLEGE_MAP'), html.indexOf('\n        }', html.indexOf('function normalizeQuotaName')) + 10);
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data_index.json'), 'utf8'));
src = src.replace('let COLLEGE_MAP = {};', 'let COLLEGE_MAP = ' + JSON.stringify(index.college_map) + ';')
         .replace('let COURSE_MAP = {};', 'let COURSE_MAP = ' + JSON.stringify(index.course_map) + ';');
const N = new Function(src + '\nreturn { getCanonicalCollegeIdentity };')();

function dataKey(name) {
  let h = 5381;
  for (const b of Buffer.from(name, 'utf8')) h = ((h * 33) ^ b) >>> 0;
  return h.toString(16).padStart(8, '0');
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const files = fs.readdirSync(ROOT).filter(f => /^(NEETPG|INICET|NEETUG)_.*\.json$/.test(f)).sort();
const byCollege = new Map();
for (const file of files) {
  let rows;
  try { rows = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')); } catch { continue; }
  if (!Array.isArray(rows)) continue;
  const meta = index.files.find(f => f.file === file);
  if (!meta) continue;
  for (const r of rows) {
    const name = N.getCanonicalCollegeIdentity(r.Allotted_Institute);
    if (!name || name === 'N/A') continue;
    if (!byCollege.has(name)) byCollege.set(name, []);
    byCollege.get(name).push({
      i: r.Allotted_Institute, q: r.Allotted_Quota, c: r.Course, k: r.Allotted_Category,
      o: r.Opening_Rank, x: r.Closing_Rank, s: r.Total_Seats,
      e: meta.exam, y: meta.year, r: meta.round, st: r.Stream || null,
    });
  }
}

let bytes = 0;
for (const [name, rows] of byCollege) {
  rows.sort((a, b) => (a.x ?? 0) - (b.x ?? 0));
  const body = JSON.stringify({ name, rows });
  fs.writeFileSync(path.join(OUT, dataKey(name) + '.json'), body);
  bytes += body.length;
}
console.log(`college data: ${byCollege.size} files, ${(bytes / 1e6).toFixed(1)} MB`);
