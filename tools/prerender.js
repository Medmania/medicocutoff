#!/usr/bin/env node
/**
 * Pre-render the first rows of the default view into index.html.
 *
 * The table is built by JavaScript, so a crawler or a slow connection used to
 * see only "Loading datasets, please wait...". This writes real rows into the
 * HTML; the app replaces them on load, so nothing changes once it runs.
 *
 *   node tools/prerender.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// --- the normalisers, with the alias maps already in place -------------------
let src = html.slice(html.indexOf('let COLLEGE_MAP'), html.indexOf('\n        }', html.indexOf('function normalizeQuotaName')) + 10);
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'data_index.json'), 'utf8'));
src = src.replace('let COLLEGE_MAP = {};', 'let COLLEGE_MAP = ' + JSON.stringify(index.college_map) + ';')
         .replace('let COURSE_MAP = {};', 'let COURSE_MAP = ' + JSON.stringify(index.course_map) + ';');
const N = new Function(src + '\nreturn { getCanonicalCollegeIdentity, normalizeCourseName, normalizeQuotaName, normalizeCategory };')();

const PAGES = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'college_pages.json'), 'utf8')); }
  catch { return {}; }
})();
// The college name is the way into that college's own page, in the static first
// paint as well as after the app takes over.
const nameLink = (inst) => {
  const slug = PAGES[inst];
  const text = esc(inst);
  return slug
    ? `<a href="./colleges/${slug}" class="underline decoration-slate-300 decoration-1 underline-offset-2">${text}</a>`
    : text;
};

const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// --- which view to pre-render ----------------------------------------------
const dv = html.match(/const DEFAULT_VIEW = \{([^}]*)\}/);
const view = {};
if (dv) for (const part of dv[1].split(',')) {
  const m = part.split(':');
  if (m.length === 2) view[m[0].trim()] = m[1].trim().replace(/^['"]|['"]$/g, '');
}
const file = index.files.find(f => f.exam === view.exam && f.year === view.year && f.round === view.round);
if (!file) { console.error('No file matches DEFAULT_VIEW', view); process.exit(1); }

const rows = JSON.parse(fs.readFileSync(path.join(ROOT, file.file), 'utf8'))
  .map(r => ({
    exam: file.exam, year: file.year, round: file.round,
    inst: N.getCanonicalCollegeIdentity(r.Allotted_Institute),
    course: N.normalizeCourseName(r.Course),
    quota: N.normalizeQuotaName(r.Allotted_Quota),
    cat: N.normalizeCategory(r.Allotted_Category),
    open: r.Opening_Rank, close: r.Closing_Rank, seats: r.Total_Seats,
  }))
  .sort((a, b) => (a.close ?? 1e9) - (b.close ?? 1e9));

const TOP_ROWS = 20;
const TOP_CARDS = 6;

const trs = rows.slice(0, TOP_ROWS).map(r => `                        <tr class="hover:bg-slate-50">
                            <td class="py-3 px-4 sm:px-6"><span class="font-bold">${esc(r.exam)}</span><span class="block text-xs text-slate-500">${esc(r.year)}</span></td>
                            <td class="py-3 px-4 sm:px-6 text-xs font-semibold">${esc(r.round)}</td>
                            <td class="py-3 px-4 sm:px-6 font-medium">${esc(r.inst)}</td>
                            <td class="py-3 px-4 sm:px-6">${esc(r.course)}</td>
                            <td class="py-3 px-4 sm:px-6 space-y-1"><div><span class="inline-block px-2 py-0.5 text-xs bg-slate-100 rounded">${esc(r.quota)}</span></div><div><span class="inline-block px-2 py-0.5 text-xs bg-indigo-50 text-indigo-700 rounded">${esc(r.cat)}</span></div></td>
                            <td class="py-3 px-4 sm:px-6 font-bold text-emerald-600">${r.open ? r.open.toLocaleString('en-IN') : '—'}</td>
                            <td class="py-3 px-4 sm:px-6 font-bold text-rose-600">${r.close ? r.close.toLocaleString('en-IN') : '—'}</td>
                            <td class="py-3 px-4 sm:px-6 font-bold text-indigo-700">${r.seats ?? '—'}</td>
                        </tr>`).join('\n');

const cards = rows.slice(0, TOP_CARDS).map(r => `                    <div class="p-4">
                        <div class="text-[10px] font-bold uppercase tracking-wide text-slate-500 mb-1">${esc(r.exam)} · ${esc(r.year)} · ${esc(r.round)}</div>
                        <div class="font-bold text-slate-900 text-sm leading-snug">${nameLink(r.inst)}</div>
                        <div class="text-indigo-700 text-xs font-semibold mt-0.5">${esc(r.course)}</div>
                        <div class="flex flex-wrap gap-1.5 mt-2">
                            <span class="inline-block px-2 py-0.5 text-[11px] bg-slate-100 rounded">${esc(r.quota)}</span>
                            <span class="inline-block px-2 py-0.5 text-[11px] bg-indigo-50 text-indigo-700 rounded">${esc(r.cat)}</span>
                        </div>
                        <div class="flex items-center justify-between gap-2 mt-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs">
                            <span class="text-slate-500">Open <b class="text-emerald-600 text-sm">${r.open ? r.open.toLocaleString('en-IN') : '—'}</b></span>
                            <span class="text-slate-300">|</span>
                            <span class="text-slate-500">Close <b class="text-rose-600 text-sm">${r.close ? r.close.toLocaleString('en-IN') : '—'}</b></span>
                            <span class="text-slate-300">|</span>
                            <span class="text-slate-500">Seats <b class="text-indigo-700 text-sm">${r.seats ?? '—'}</b></span>
                        </div>
                    </div>`).join('\n');

function replaceBlock(text, name, payload) {
  const re = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!re.test(text)) throw new Error(`marker ${name} not found`);
  return text.replace(re, `$1\n${payload}\n                        $2`);
}

let out = replaceBlock(html, 'prerender', trs);
out = replaceBlock(out, 'prerender-cards', cards);
fs.writeFileSync(path.join(ROOT, 'index.html'), out, 'utf8');

console.log(`pre-rendered ${TOP_ROWS} rows and ${TOP_CARDS} cards from ${file.file}`);
