// Builds rank_index.json with the app's own normalisers, so every name in it
// matches data_index.json exactly.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
let src = html.slice(html.indexOf('let COLLEGE_MAP'), html.indexOf('\n        }', html.indexOf('function normalizeQuotaName')) + 10);
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data_index.json'), 'utf8'));
src = src.replace('let COLLEGE_MAP = {};', 'let COLLEGE_MAP = ' + JSON.stringify(index.college_map) + ';')
         .replace('let COURSE_MAP = {};', 'let COURSE_MAP = ' + JSON.stringify(index.course_map) + ';');
const N = new Function(src + '\nreturn { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory };')();

const CACHE = '/scratch/work/rankcache';
const PG = [
 ['NEET PG','2026','Round 1','neetpg1_df3044c1fe'],['NEET PG','2025','Round 1','neetpg1_d3888f441e'],
 ['NEET PG','2025','Round 2','neetpg2_72e381fb05'],['NEET PG','2025','Round 3','neetpg3_f8d18bb0ef'],
 ['NEET PG','2025','Stray Round','neetpg2025STRAY_9e6c9222ea'],['NEET PG','2024','Round 1','neetpg1_8d564a4870'],
 ['NEET PG','2024','Round 2','neetpg2_8905b9e4d3'],['NEET PG','2024','Round 3','neetpg2024R3_7d484448c7'],
 ['NEET PG','2024','Stray Round','neetpg1_12aa3daac2'],['NEET PG','2024','Special Stray Round','neetpg1_99a0cdffa3'],
 ['NEET PG','2023','Round 1','neetpg2023R1_44dfc3449c'],['NEET PG','2023','Round 2','neetpg2023R2_2b1b120e68'],
 ['NEET PG','2023','Round 3','neetpg2023R3_d7dba26491'],['NEET PG','2023','Stray Round','neetpg2023STRAY_a71240572e'],
 ['NEET PG','2023','Special Stray Round','neetpg2023SPSTRAY_02e8afe988'],['NEET PG','2022','Round 1','neetpg2022R1_61f464f488'],
 ['NEET PG','2022','Round 2','neetpg2022R2_fa623a3af6'],['NEET PG','2022','Mop-up Round','neetpg2022MOPUP_cc3de602e0'],
 ['NEET PG','2022','Stray Round','neetpg2022STRAY_0aaaffc8e2'],['INI-CET','2026 (July)','Mock Round','inicet0_9439b33e2f'],
 ['INI-CET','2026 (July)','Round 1','inicet0_fa484431a6'],['INI-CET','2026 (July)','Round 2','inicet0_8b1bbcc00a'],
 ['INI-CET','2026 (July)','Open Round','inicet0_5da5ff7afc'],['INI-CET','2026 (January)','Round 1','inicet0_2b59a907c8'],
 ['INI-CET','2026 (January)','Round 2','inicet0_970bf07f8d'],['INI-CET','2025 (July)','Round 1','inicet0_a6ffd647d9'],
 ['INI-CET','2025 (July)','Round 2','inicet0_0eae169b6a'],['INI-CET','2025 (January)','Round 1','inicet0_136e3cf241'],
 ['INI-CET','2024 (July)','Round 1','inicet0_406fe1ad80'],['INI-CET','2024 (July)','Round 2','inicet0_865d781c53'],
 ['INI-CET','2024 (January)','Round 1','inicet0_03f58f381c'],['INI-CET','2024 (January)','Round 2','inicet0_64a47f59e2'],
];

// 2021/2022 write categories as GN/OB/BC and sometimes leave a fragment in the
// cell; anything unrecognised becomes Unspecified so the filter stays sane.
const CAT_MAP = { GN:'Open', GE:'Open', UR:'Open', 'OPEN':'Open', OB:'OBC', BC:'OBC', SC:'SC', ST:'ST', EW:'EWS', EWS:'EWS' };
const KNOWN_CATS = new Set(['Open','OBC','SC','ST','EWS','Open PwD','OBC PwD','SC PwD','ST PwD','EWS PwD',
  'Unspecified','Institutional Preference (IP)','Institute Quota (INST)','Other']);
const cleanCategory = (c) => {
  const t = String(c || '').trim();
  const up = t.toUpperCase();
  if (CAT_MAP[up]) return CAT_MAP[up];
  if (KNOWN_CATS.has(t)) return t;
  if (up.startsWith('OPEN') || up.includes('GENERAL')) return 'Open';
  if (up.includes('OBC')) return 'OBC';
  if (up === 'SC' || up.startsWith('SC ')) return 'SC';
  if (up === 'ST' || up.startsWith('ST ')) return 'ST';
  if (up.includes('EWS')) return 'EWS';
  return 'Unspecified';
};

const inst = [], crs = [], qts = [], cats = [];
const i0 = new Map(), c0 = new Map(), q0 = new Map(), k0 = new Map();
const put = (d, arr, v) => { if (!d.has(v)) { d.set(v, arr.length); arr.push(v); } return d.get(v); };

const rounds = [];
let total = 0;
for (const [exam, year, round, key] of PG) {
  const p = path.join(CACHE, key + '.json');
  if (!fs.existsSync(p)) continue;
  const rows = JSON.parse(fs.readFileSync(p, 'utf8')).map(r => [
    r[0], put(i0, inst, N.getCanonicalCollegeIdentity(r[1])),
    put(c0, crs, N.normalizeCourseName(r[2])),
    put(q0, qts, N.normalizeQuotaName(r[3])),
    put(k0, cats, cleanCategory(N.normalizeCategory(r[4]))),
  ]);
  rows.sort((a, b) => a[0] - b[0]);
  rounds.push({ exam, year, round, rows });
  total += rows.length;
}

// UG quota cells wrap in the PDF, so the parsed values arrive fragmented. The
// data files were cleaned with this map; the rank index must match them.
const QUOTA_MAP = {
  '': 'Other', '(AMU)': 'Aligarh Muslim University (AMU) Quota',
  '(AMU) Self finance All India': 'AMU Self-Finance (All India)',
  '(AMU)Self finance internal': 'AMU Self-Finance (Internal)',
  'All India Institute of': 'All India', 'All India Institute of Medical': 'All India',
  'Employees State': 'Employees State Insurance Scheme (ESI)',
  'Employees State Insurance': 'Employees State Insurance Scheme (ESI)',
  'Employees State Insurance Scheme(ESI)': 'Employees State Insurance Scheme (ESI)',
  'Internal': 'Internal - Puducherry UT Domicile', 'Internal -': 'Internal - Puducherry UT Domicile',
  'Jamia Millia Islamia A Central': 'Jamia Internal Quota',
  'Muslim': 'Muslim Minority Quota', 'Muslim Quota': 'Muslim Minority Quota',
  'Non-Resident Indian(AMU)': 'Non-Resident Indian (AMU)',
  'Non-Resident Indian(AMU)Quota': 'Non-Resident Indian (AMU)',
  'B.Sc Nursing Delhi NCR CW  Quota': 'B.Sc Nursing Delhi NCR CW Quota',
};
const cleanQuota = (q) => {
  const t = String(q || '').trim();
  if (QUOTA_MAP[t]) return QUOTA_MAP[t];
  const u = t.toUpperCase();
  if (!t) return 'Other';
  if (u.includes('PUDUCHERRY')) return 'Internal - Puducherry UT Domicile';
  if (u.startsWith('OPEN SEAT') || u === 'OPEN') return 'Open Seat Quota';
  if (u.includes('DEEMED') || u.includes('PAID SEAT') || u.includes('PAI D SEAT')) return 'Deemed / Paid Seats Quota';
  if (u.includes('EMPLOYEE') || u.includes('ESIC') || u.startsWith('ESI')) return 'Employees State Insurance Scheme (ESI)';
  if (u.includes('DELHI UNIVERSIT') || u.startsWith('DU ')) return 'Delhi University (DU) Quota';
  if (u.includes('IP UNIVERSIT')) return 'IP University (IPU) Quota';
  if (u.includes('NON-RESIDENT') || u.includes('NRI')) return 'Non-Resident Indian (NRI) Quota';
  if (u.includes('ALIGARH') || u.includes('AMU')) return 'Aligarh Muslim University (AMU) Quota';
  if (u.includes('BANARAS') || u.startsWith('BHU')) return 'Banaras Hindu University (BHU) Quota';
  if (u.includes('JAMIA')) return 'Jamia Internal Quota';
  if (u.includes('JAIN')) return 'Jain Minority Quota';
  if (u.includes('MUSLIM')) return 'Muslim Minority Quota';
  if (u.includes('FOREIGN')) return 'Foreign Country Quota';
  if (u.includes('ARMED FORCES') || u.startsWith('AF')) return 'Armed Forces Medical Services (AFMS)';
  if (u.startsWith('B.SC') || u.includes('NURSING')) return 'B.Sc Nursing All India';
  if (u.includes('ALL INDIA')) return t.length > 25 ? 'All India (Institutional)' : 'All India Quota (AIQ)';
  return 'Other';
};

// NEET UG: the parsed allotments, shortened the same way the data files were.
const shortName = (s) => {
  const p = String(s).split(',').map(x => x.trim()).filter(Boolean);
  if (!p.length) return String(s).trim();
  if (p.length === 1) return p[0];
  const second = p[1];
  return (second.length <= 24 && !/\d/.test(second) && second.split(/\s+/).length <= 3)
    ? `${p[0]}, ${second}` : p[0];
};
const UG = [
  ['2026', 'Round 1', '/scratch/work/ug_partial.json', 'Round 1'],
  ['2026', 'Round 2', '/scratch/work/ug_r2.json', null],
  ['2026', 'Round 3', '/scratch/work/ug_r3.json', null],
  ['2026', 'Stray Round', '/scratch/work/ug_partial.json', 'Stray Round'],
  ['2025', 'Round 1', '/scratch/work/ug2025_single.json', 'Round 1'],
  ['2025', 'Round 2', '/scratch/work/ug2025_r2.json', null],
  ['2025', 'Round 3', '/scratch/work/ug2025_r3.json', null],
  ['2025', 'Stray Round', '/scratch/work/ug2025_single.json', 'Stray Round'],
  ['2025', 'Special Stray Round', '/scratch/work/ug2025_single.json', 'Special Stray Round'],
  ['2024', 'Round 1', '/scratch/work/ug2024_r1.json', null],
  ['2024', 'Round 2', '/scratch/work/ug2024_r2.json', null],
  ['2024', 'Round 3', '/scratch/work/ug2024_r3.json', null],
  ['2024', 'Stray Round', '/scratch/work/ug2024_single.json', 'Stray Round'],
  ['2024', 'Special Stray Round', '/scratch/work/ug2024_single.json', 'Special Stray Round'],
  ['2023', 'Round 1', '/scratch/work/ug2023_single.json', 'Round 1'],
  ['2023', 'Round 2', '/scratch/work/ug2023_r2.json', null],
  ['2023', 'Round 3', '/scratch/work/ug2023_r3.json', null],
  ['2023', 'Stray Round', '/scratch/work/ug2023_single.json', 'Stray Round'],
  ['2023', 'Special Stray Round', '/scratch/work/ug2023_single.json', 'Special Stray Round'],
  ['2021', 'Round 1', '/scratch/work/ug2021_single.json', 'Round 1'],
  ['2021', 'Round 2', '/scratch/work/ug2021_r2.json', null],
  ['2021', 'Mop-up Round', '/scratch/work/ug2021_single.json', 'Mop-up Round'],
  ['2021', 'Stray Round', '/scratch/work/ug2021_single.json', 'Stray Round'],
  ['2022', 'Round 1', '/scratch/work/ug2022_single.json', 'Round 1'],
  ['2022', 'Round 2', '/scratch/work/ug2022_r2.json', null],
  ['2022', 'Mop-up Round', '/scratch/work/ug2022_single.json', 'Mop-up Round'],
  ['2022', 'Stray Round', '/scratch/work/ug2022_single.json', 'Stray Round'],
];
for (const [year, label, file, sub] of UG) {
  if (!fs.existsSync(file)) { console.warn('missing', file); continue; }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rows = (sub ? raw[sub] : raw)
    .filter(r => r.Rank && String(r.Institute || '').trim())   // a row with no college cannot be looked up
    .map(r => [
    r.Rank,
    put(i0, inst, N.getCanonicalCollegeIdentity(shortName(r.Institute))),
    put(c0, crs, N.normalizeCourseName(r.Course)),
    put(q0, qts, N.normalizeQuotaName(cleanQuota(r.Quota))),
    put(k0, cats, cleanCategory(N.normalizeCategory(r.AllotedCategory || 'Unspecified'))),
  ]);
  rows.sort((a, b) => a[0] - b[0]);
  rounds.push({ exam: 'NEET UG', year, round: label, rows });
  total += rows.length;
  console.log(`${year} ${label}: ${rows.length} ranks`);
}

fs.writeFileSync(path.join(ROOT, 'rank_index.json'),
  JSON.stringify({ generated: '2026-12-15', institutes: inst, courses: crs, quotas: qts, categories: cats, rounds }));
console.log(`rounds ${rounds.length} | ranks ${total.toLocaleString()} | colleges ${inst.length} | ${(fs.statSync(path.join(ROOT,'rank_index.json')).size/1e6).toFixed(2)} MB`);
