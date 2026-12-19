#!/usr/bin/env python3
"""8) Static per-college pages for search traffic.

One page per college: "MAMC Cutoff 2022-2026 - Opening & Closing Ranks".
Students search "<college> cutoff <year>", which the single-page app cannot
answer because its content is all client-rendered.

The deploy is already ~63 MB, so only the biggest colleges are generated. Raise
--limit when the payload allows.
"""
import json, os, re, sys, html, collections, argparse

ROOT = '/scratch/work/deploy'
SITE = 'https://medmania.github.io/medicocutoff'
OUT = os.path.join(ROOT, 'colleges')

def esc(t):
    return html.escape(str(t if t is not None else ''), quote=True)

ROUND_NAMES = {
    'STRAY ROUND': 'Stray Round',
    'SPECIAL STRAY ROUND': 'Special Stray Round',
    'MOPUP ROUND': 'Mop-up Round',
    'MOCK ROUND': 'Mock Round',
    'OPEN ROUND': 'Open Round',
}


def file_meta(fname):
    """Exam / year / round come from the filename - they are not stored per row."""
    base = fname[:-5]
    if base.startswith('INICET_'):
        m = re.match(r'INICET_(\d{4})_([A-Z]+)_(.+)$', base)
        exam, year, rest = 'INI-CET', f'{m.group(1)} ({m.group(2).capitalize()})', m.group(3)
    elif base.startswith('NEETUG_'):
        m = re.match(r'NEETUG_(\d{4})_(.+)$', base)
        exam, year, rest = 'NEET UG', m.group(1), m.group(2)
    else:
        m = re.match(r'NEETPG_(\d{4})_(.+)$', base)
        exam, year, rest = 'NEET PG', m.group(1), m.group(2)
    words = rest.replace('_', ' ')
    return exam, year, ROUND_NAMES.get(words, re.sub(r'^ROUND\s*(\d)$', r'Round \1', words))


def norm(name):
    return re.sub(r'[^a-z0-9]', '', str(name).lower())

def pretty_name(raw):
    """The PDFs repeat the college name inside the institute string
    ('Maulana Azad Medical College,Maulana Azad Medical College, Delhi (NCT)'),
    so repeated comma-segments are dropped and all-caps names are title-cased."""
    parts = [p.strip() for p in str(raw).split(',') if p.strip()]
    out, seen_lower = [], set()
    for p in parts:
        key = p.lower()
        if key in seen_lower:
            continue
        seen_lower.add(key)
        out.append(p)
    name = ', '.join(out)
    original = name
    if name.isupper():
        name = name.title()
        # Title-casing breaks these, and they are the words students search for.
        for wrong, right in (('Aiims', 'AIIMS'), ('Jipmer', 'JIPMER'), ('Pgimer', 'PGIMER'),
                             ('Ipgmer', 'IPGMER'), ('Sctimst', 'SCTIMST'), ('Nimhans', 'NIMHANS'),
                             ('Sgpgi', 'SGPGI'), ('Mamc', 'MAMC'), ('Vmmc', 'VMMC'), ('Lhmc', 'LHMC'),
                             ('Ucms', 'UCMS'), ('Afmc', 'AFMC'), ('Esic', 'ESIC'), ('Kgmu', 'KGMU'),
                             ('Bhu', 'BHU'), ('Amu', 'AMU'), ('Dnb', 'DNB'), ('Nbe', 'NBE'),
                             ('Igims', 'IGIMS'), ('Rims', 'RIMS'), ('Gmc', 'GMC'), ('Sms', 'SMS')):
            name = re.sub(r'\b' + wrong + r'\b', right, name)
    return name


def slugify(name, seen):
    s = re.sub(r'[^a-z0-9]+', '-', str(name).lower()).strip('-')
    s = s[:60].strip('-') or 'college'
    base = s
    n = 2
    while s in seen:
        s = f'{base}-{n}'
        n += 1
    seen.add(s)
    return s

PROFILES = {}
_prof_path = os.path.join(os.path.dirname(__file__), 'college-profiles.json')
if os.path.exists(_prof_path):
    with open(_prof_path, encoding='utf-8') as _fh:
        PROFILES = json.load(_fh)

WEBSITES = {}
_web_path = os.path.join(os.path.dirname(__file__), 'college-websites.json')
if os.path.exists(_web_path):
    with open(_web_path, encoding='utf-8') as _fh:
        WEBSITES = json.load(_fh)


def split_name(name):
    """'X College, Delhi [MAMC] (110002)' -> ('X College, Delhi', 'MAMC', '110002').

    A three-line title with a code and a pincode inside it reads like a raw record.
    The parts belong in a badge row under the name."""
    m = re.match(r'^(.*?)\s*\[([^\]]+)\]\s*(?:\(([^)]+)\))?\s*$', str(name))
    if m:
        return m.group(1).strip(), m.group(2).strip(), (m.group(3) or '').strip()
    return str(name), '', ''


def split_fact(value):
    """A fact card wants a number and a note, not a paragraph.

    'Not verified (sheet: ~2,800 (LNJP) + 714 (GB Pant) + GNEC)' becomes
    '~3,500+' over 'LNJP + GB Pant + GNEC - unverified'. The arithmetic is only
    done when the note itself gives the parts."""
    v = str(value).strip()
    m = re.match(r'^not verified\s*\(sheet:\s*(.*?)\)\s*$', v, re.I)
    if m:
        inner = m.group(1)
        nums = [int(x.replace(',', '')) for x in re.findall(r'~?([\d][\d,]*)', inner)]
        if nums:
            total = sum(nums)
            rounded = int(round(total / 100.0)) * 100
            label = re.sub(r'~?[\d][\d,]*', '', inner)
            label = re.sub(r'\(\s*\)', '', label)
            label = re.sub(r'\s*\+\s*', ' + ', label).strip(' +')
            label = re.sub(r'\s+', ' ', label)
            return f'~{rounded:,}+', (label + ' - unverified') if label else 'unverified'
        return v, ''
    if ' \u00b7 ' in v:
        parts = v.split(' \u00b7 ')
        return parts[0].strip(), ' \u00b7 '.join(p.strip() for p in parts[1:])
    if ' \u2014 ' in v:
        head, _, tail = v.partition(' \u2014 ')
        return head.strip(), tail.strip()
    return v, ''


PUBLISHERS = [
    ('mcc.admissions.nic.in', 'MCC counselling proforma'),
    ('medicaldialogues.in', 'Medical Dialogues'),
    ('cutoffbridge.com', 'CutoffBridge'),
    ('natboard.edu.in', 'National Board of Examinations'),
    ('nmc.org.in', 'National Medical Commission'),
    ('aiims', 'AIIMS official site'),
    ('nic.in', 'Government of India'),
]


def source_links(raw):
    """Bare URLs wrap badly and read as noise. Label them by publisher."""
    urls = re.findall(r'https?://[^\s;,]+', str(raw))
    out = []
    for u in urls:
        host = re.sub(r'^https?://', '', u).split('/')[0].lower()
        host = host[4:] if host.startswith('www.') else host
        label = next((n for k, n in PUBLISHERS if k in host), host)
        out.append((label, u))
    return out


def render_profile(p, state_badge=''):
    """The researched profile, in the order a student reads it: the numbers
    first, then what the college is actually like, then the departments."""
    if not p:
        return ''
    esc_ = lambda t: (str(t).replace('&', '&amp;').replace('<', '&lt;')
                      .replace('>', '&gt;').replace('"', '&quot;'))

    facts = [('Beds', p.get('beds')), ('PG stipend', p.get('stipend'))]
    cards = []
    for k, v in facts:
        if not v:
            continue
        head, sub = split_fact(v)
        sub_html = f'<i>{esc_(sub)}</i>' if sub else ''
        cards.append(f'<div class="fact"><span>{esc_(k)}</span><b>{esc_(head)}</b>{sub_html}</div>')
    if p.get('bond'):
        head, sub = split_fact(p['bond'])
        cards.append('<div class="fact wide"><span>Service bond</span>'
                     f'<b>{esc_(head)}</b>{f"<i>{esc_(sub)}</i>" if sub else ""}</div>')
    if p.get('internal_quota'):
        head, sub = split_fact(p['internal_quota'])
        cards.append(f'<div class="fact wide"><span>Internal PG quota</span>'
                     f'<b>{esc_(head)}</b>{f"<i>{esc_(sub)}</i>" if sub else ""}</div>')
    fact_html = f'<div class="facts">{"".join(cards)}</div>' if cards else ''

    def block(title, body, tone=''):
        if not body:
            return ''
        return (f'<div class="pblock {tone}"><h3>{esc_(title)}</h3>'
                f'<p>{esc_(body)}</p></div>')

    def rows(items):
        """One card with hairline dividers, not a box per item."""
        cells = ''.join(f'<div class="prow"><h4>{esc_(t)}</h4><p>{esc_(b)}</p></div>'
                        for t, b in items if b)
        return f'<div class="pgroup">{cells}</div>' if cells else ''

    dept_html = rows([('Medicine & super-specialty', p.get('dept_medicine')),
                      ('General surgery & ortho', p.get('dept_surgery')),
                      ('Ophthalmology', p.get('dept_ophthal')),
                      ('OBGYN & paediatrics', p.get('dept_obgyn')),
                      ('Other highlights', p.get('dept_other'))])
    culture_html = rows([('Ragging & enforcement', p.get('ragging')),
                         ('Senior-junior relations', p.get('seniors')),
                         ('Work-life balance', p.get('worklife')),
                         ('Learning environment', p.get('culture'))])

    links = source_links(p.get('sources', ''))
    link_html = ''.join(
        f'<li><a href="{esc_(u)}" rel="nofollow noopener" target="_blank">{esc_(lab)}</a></li>'
        for lab, u in links)
    verified = p.get('verified', '')
    n = len(links)
    summary = ' \u00b7 '.join(x for x in [
        (f'Verified {esc_(verified)}' if verified else ''),
        (f'{n} source' + ('s' if n != 1 else '') if n else '')] if x)
    conf = p.get('confidence', '')
    src_html = ''
    if links:
        src_html = (f'<details class="srcbox"><summary>{summary or "Sources"} <span class="caret">&#9662;</span></summary>'
                    f'<ul>{link_html}</ul>'
                    f'{f"<p class=\'conf\'>{esc_(conf)}</p>" if conf else ""}</details>')
    elif conf:
        src_html = f'<p class="src">{esc_(conf)}</p>'

    parts = ['<section class="profile">', '<h2>What this college is actually like</h2>', fact_html]
    parts.append(block('What it does well', p.get('pros'), 'good'))
    parts.append(block('What to know before you rank it', p.get('cons'), 'warn'))
    if dept_html:
        parts.append(f'<h3 class="sect">Departments</h3>{dept_html}')
    if culture_html:
        parts.append(f'<h3 class="sect">Culture and day-to-day</h3>{culture_html}')
    parts.append(src_html)
    parts.append('</section>')
    return ''.join(parts)

def page_shell(title, description, canonical, body, jsonld=''):
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{esc(canonical)}">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(description)}">
<meta property="og:type" content="article">
<style>
*{{box-sizing:border-box}}body{{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;background:#f8fafc;color:#1e293b;line-height:1.5}}
.wrap{{max-width:960px;margin:0 auto;padding:20px 16px 48px}}
header{{background:linear-gradient(135deg,#020617,#1e1b4b);color:#fff;padding:22px 16px}}
header .wrap{{padding:0;max-width:960px}}
a{{color:#4f46e5}}h1{{font-size:1.5rem;line-height:1.25;margin:18px 0 6px}}h2{{font-size:1.1rem;margin:26px 0 10px}}
.sub{{color:#64748b;font-size:.9rem;margin:0 0 16px}}
.stats{{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:14px 0}}
.stat{{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:9px 6px;text-align:center;min-width:0}}
.stat b{{display:block;font-size:1.02rem;color:#4338ca;font-variant-numeric:tabular-nums}}
.stat span{{font-size:.6rem;text-transform:uppercase;letter-spacing:.03em;color:#64748b;line-height:1.2;display:block}}
  .badges{{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 4px}}
  .badge{{background:#eef2ff;color:#4338ca;border:1px solid #c7d2fe;border-radius:999px;
    font-size:.7rem;font-weight:700;padding:2px 9px;letter-spacing:.02em}}
  .profile{{margin:22px 0 8px}}
  .facts{{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:14px 0}}
  .fact{{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:10px 12px;min-width:0}}
  .fact.wide{{grid-column:1 / -1}}
  .fact span{{display:block;font-size:.64rem;text-transform:uppercase;letter-spacing:.05em;color:#64748b;margin-bottom:2px}}
  .fact b{{font-size:.95rem;color:#0f172a;line-height:1.3;display:block;word-break:break-word}}
  .fact i{{display:block;font-style:normal;font-size:.7rem;color:#94a3b8;line-height:1.35;margin-top:2px}}
  .pblock{{background:#fff;border:1px solid #e2e8f0;border-left:4px solid #6366f1;border-radius:10px;padding:12px 14px;margin:10px 0}}
  .pblock.good{{border-left-color:#10b981}}
  .pblock.warn{{border-left-color:#f59e0b}}
  .pblock h3{{margin:0 0 6px;font-size:.82rem;text-transform:uppercase;letter-spacing:.04em;color:#475569}}
  .pblock p{{margin:0;font-size:.9rem;line-height:1.55;color:#334155}}
  .sect{{margin:18px 0 8px;font-size:.95rem;color:#0f172a}}
  .pgroup{{background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden}}
  .prow{{padding:10px 13px;border-top:1px solid #f1f5f9}}
  .prow:first-child{{border-top:0}}
  .prow h4{{margin:0 0 3px;font-size:.76rem;color:#4338ca;letter-spacing:.01em}}
  .prow p{{margin:0;font-size:.84rem;line-height:1.5;color:#475569}}
  .srcbox{{background:#fff;border:1px solid #e2e8f0;border-radius:12px;margin-top:12px;padding:0 13px}}
  .srcbox summary{{cursor:pointer;font-size:.74rem;color:#64748b;padding:10px 0;list-style:none}}
  .srcbox summary::-webkit-details-marker{{display:none}}
  .srcbox .caret{{float:right;color:#cbd5e1}}
  .srcbox ul{{margin:0 0 10px;padding-left:18px}}
  .srcbox li{{font-size:.78rem;margin:4px 0}}
  .srcbox .conf{{margin:0 0 10px;font-size:.72rem;color:#94a3b8}}
  .src{{font-size:.72rem;color:#94a3b8;margin:10px 0 0;line-height:1.5;word-break:break-word}}
  .cards{{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;margin-top:14px}}
.card{{display:block;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;text-decoration:none;transition:border-color .15s,box-shadow .15s}}
.card:hover{{border-color:#818cf8;box-shadow:0 2px 10px rgba(79,70,229,.12)}}
.cname{{display:block;font-weight:700;font-size:.86rem;color:#1e293b;line-height:1.35}}
.cmeta{{display:block;font-size:.72rem;color:#64748b;margin-top:4px}}
input[type=search]{{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:.9rem;font-family:inherit;margin-top:12px}}
table{{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;font-size:.82rem;border:1px solid #e2e8f0}}
th{{background:#1e293b;color:#fff;text-align:left;padding:9px 8px;font-size:.7rem;text-transform:uppercase;letter-spacing:.03em}}
td{{padding:8px;border-top:1px solid #e2e8f0;vertical-align:top}}
tr:nth-child(even) td{{background:#f8fafc}}
.num{{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}}
.cta{{display:block;text-align:center;background:#4f46e5;color:#fff;text-decoration:none;font-weight:700;padding:13px;border-radius:12px;margin:22px 0}}
.note{{font-size:.75rem;color:#64748b;margin-top:26px;border-top:1px solid #e2e8f0;padding-top:14px}}
.scroll{{overflow-x:auto;-webkit-overflow-scrolling:touch;background:linear-gradient(to left,rgba(0,0,0,.06),transparent 24px) right/24px 100% no-repeat}}
@media(max-width:640px){{
  .scroll{{overflow-x:visible;background:none}}
  .scrollhint{{display:none}}
  table{{border:0;background:none}}
  thead{{display:none}}
  tbody tr{{display:block;background:#fff;border:1px solid #e2e8f0;border-radius:12px;margin-bottom:10px;padding:10px 12px}}
  tbody td{{display:flex;justify-content:space-between;gap:12px;border:0;padding:3px 0;font-size:.82rem;text-align:right}}
  /* A grid, not a flex row: the three numbers have to sit on their own line
     whatever length the quota and category pills turn out to be. */
  tbody tr{{display:grid;grid-template-columns:repeat(6,1fr);gap:6px 4px;align-items:center}}
  tbody td{{display:block;border:0;padding:0;font-size:.72rem;text-align:left;min-width:0}}
  tbody td::before{{display:none}}
  /* the course is what a student scans for, so it leads */
  tbody td.c-course{{grid-row:1;grid-column:1/-1;font-weight:800;font-size:.92rem;color:#0f172a;line-height:1.25}}
  tbody td.c-exam,tbody td.c-year,tbody td.c-round{{grid-row:2;grid-column:span 2;min-width:0;overflow:hidden;
    text-overflow:ellipsis;white-space:nowrap;background:#f1f5f9;border-radius:999px;padding:2px 8px;
    font-size:.64rem;color:#475569;font-weight:600;justify-self:start;max-width:100%}}
  tbody td.c-quota,tbody td.c-cat{{grid-row:3;grid-column:span 3;min-width:0;overflow:hidden;
    text-overflow:ellipsis;white-space:nowrap;background:#f1f5f9;border-radius:999px;padding:2px 8px;
    font-size:.64rem;color:#475569;font-weight:600;justify-self:start;max-width:100%}}
  tbody td.c-exam{{background:#eef2ff;color:#4338ca}}
  tbody td.c-year,tbody td.c-round{{background:none;padding:0;color:#94a3b8;font-weight:600}}
  /* the three numbers that decide a choice, side by side */
  tbody td.c-open,tbody td.c-close,tbody td.c-seats{{grid-row:4;grid-column:span 2;text-align:center;padding:5px 2px;
    background:#f8fafc;border:1px solid #e2e8f0;font-variant-numeric:tabular-nums;font-weight:700;font-size:.86rem}}
  tbody td.c-open{{border-radius:9px 0 0 9px;border-right:0;color:#059669}}
  tbody td.c-close{{border-left:0;border-right:0;color:#e11d48}}
  tbody td.c-seats{{border-radius:0 9px 9px 0;border-left:0;color:#4338ca}}
  tbody td.c-open::before,tbody td.c-close::before,tbody td.c-seats::before{{display:block;font-size:.52rem;
    color:#94a3b8;font-weight:700;letter-spacing:.04em;margin-bottom:1px}}
  tbody td.c-open::before{{content:'OPEN'}}
  tbody td.c-close::before{{content:'CLOSE'}}
  tbody td.c-seats::before{{content:'SEATS'}}
}}
@media(max-width:600px){{table{{font-size:.75rem}}th,td{{padding:6px 5px}}}}
</style>
{jsonld}
</head>
<body>
<header><div class="wrap"><a href="{SITE}/" style="color:#a5b4fc;text-decoration:none;font-weight:700;font-size:.9rem">← MedicoCutoff</a></div></header>
<div class="wrap">
{body}
<p class="note">Unofficial student reference. Built from the official MCC and AIIMS allotment PDFs; verify against the original notification before relying on it.
<a href="{SITE}/">Search every college, course and round →</a></p>
</div>
</body>
</html>
"""

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--limit', type=int, default=100)
    ap.add_argument('--max-rows', type=int, default=150,
                    help='rows shown per page, newest first (keeps the payload small)')
    args = ap.parse_args()

    # Use the same canonical names the app shows, so a page and the app agree.
    index = json.load(open(os.path.join(ROOT, 'data_index.json'), encoding='utf-8'))
    CMAP = index.get('college_map', {})

    def canon(raw):
        return CMAP.get(norm(raw), raw)

    files = sorted(f for f in os.listdir(ROOT) if f.startswith(('NEETUG_', 'NEETPG_', 'INICET_')) and f.endswith('.json'))
    groups = collections.defaultdict(list)      # canonical name -> rows
    display = {}
    for f in files:
        exam, year, rnd = file_meta(f)
        rows = json.load(open(os.path.join(ROOT, f), encoding='utf-8'))
        for r in rows:
            r['Exam'], r['Year'], r['Round'] = exam, year, rnd
            name = canon(r['Allotted_Institute'])
            k = norm(name)
            groups[k].append(r)
            if k not in display or len(name) < len(display[k]):
                display[k] = name

    ranked = sorted(groups.items(), key=lambda kv: -sum(r.get('Total_Seats') or 0 for r in kv[1]))[:args.limit]

    os.makedirs(OUT, exist_ok=True)
    seen = set()
    made = []
    for k, rows in ranked:
        original = display[k]
        name = pretty_name(original)
        slug = slugify(name, seen)
        rows = sorted(rows, key=lambda r: (-int(str(r['Year'])[:4]), str(r['Round']), str(r['Course']), str(r['Allotted_Category'])))
        shown = rows[:args.max_rows]
        seats = sum(r.get('Total_Seats') or 0 for r in rows)
        best = min((r['Closing_Rank'] for r in rows if r.get('Closing_Rank')), default=None)
        years = sorted({str(r['Year']) for r in rows})
        rounds = len({(r['Exam'], r['Year'], r['Round']) for r in rows})

        title = f"{name} Cutoff {years[0]}–{years[-1]} — Opening & Closing Ranks"
        desc = (f"{name}: {len(rows)} cutoff entries across {rounds} rounds, {years[0]} to {years[-1]}. "
                f"Opening and closing ranks by course, quota and category"
                + (f", best closing rank {best:,}" if best else "") + ".")

        profile_html = render_profile(PROFILES.get(original, {}))

        # The official site, where one is known. Only from a source we can name:
        # a guessed address is worse than no link.
        # The page shows a title-cased name; the map is keyed by the canonical one,
        # so look up on a normalised form of both.
        _key = re.sub(r'[^a-z0-9]+', ' ', re.sub(r'\[[^\]]*\]', ' ', str(original).lower())).strip()
        site = WEBSITES.get(_key)
        site_html = (f'<p class="sub" style="margin:6px 0 0"><a href="{esc(site)}" rel="nofollow noopener" '
                     f'target="_blank">Official website &rarr;</a></p>') if site else ''

        base_name, code_badge, pin_badge = split_name(name)
        state_badge = (PROFILES.get(original, {}) or {}).get('state', '')
        badges = ''.join('<span class="badge">' + esc(b) + '</span>'
                         for b in [code_badge, pin_badge, state_badge] if b)

        body = f"""<h1>{esc(base_name)}</h1>
<div class="badges">{badges}</div>
{site_html}
<p class="sub">NEET UG, NEET PG and INI-CET seat allotment results, {esc(years[0])} to {esc(years[-1])}. Opening and closing All India ranks by course, quota and category.</p>
<div class="stats">
  <div class="stat"><b>{len(rows)}</b><span>Cutoff rows</span></div>
  <div class="stat"><b>{seats:,}</b><span>Seats</span></div>
  <div class="stat"><b>{best:,}</b><span>Best closing rank</span></div>
</div>
{profile_html}
<h2>Every round at {esc(name)}</h2>
{'<p class="sub" style="margin:0 0 8px">Showing the ' + str(len(shown)) + ' most recent of ' + str(len(rows)) + ' rows. The <a href="' + SITE + '/?tab=college&c=' + esc(name).replace('&', '%26') + '">full list in the app</a> has every row.</p>' if len(rows) > len(shown) else ''}
<p class="sub scrollhint" style="margin:0 0 6px">Scroll the table sideways for the opening and closing ranks.</p>
<div class="scroll">
<table>
<thead><tr><th>Exam</th><th>Year</th><th>Round</th><th>Course</th><th>Quota</th><th>Category</th><th class="num">Opening</th><th class="num">Closing</th><th class="num">Seats</th></tr></thead>
<tbody>
{''.join(f'<tr><td class="c-exam" data-l="Exam">{esc(r["Exam"])}</td><td class="c-year" data-l="Year">{esc(r["Year"])}</td><td class="c-round" data-l="Round">{esc(r["Round"])}</td><td class="c-course wide" data-l="Course">{esc(r["Course"])}</td><td class="c-quota" data-l="Quota">{esc(r["Allotted_Quota"])}</td><td class="c-cat" data-l="Category">{esc(r["Allotted_Category"])}</td><td class="num c-open" data-l="Opening">{r["Opening_Rank"]:,}</td><td class="num c-close" data-l="Closing">{r["Closing_Rank"]:,}</td><td class="num c-seats" data-l="Seats">{r["Total_Seats"]}</td></tr>' for r in shown)}
</tbody></table>
</div>

<a class="cta" href="{SITE}/?tab=college&c={esc(name)}">Open this college in the app →</a>"""

        jsonld = ('<script type="application/ld+json">' + json.dumps({
            "@context": "https://schema.org", "@type": "Dataset",
            "name": f"{name} NEET UG, NEET PG and INI-CET cutoffs",
            "description": desc,
            "url": f"{SITE}/colleges/{slug}.html",
            "creator": {"@type": "Organization", "name": "MedicoCutoff"},
        }) + '</script>')

        out = page_shell(title, desc, f'{SITE}/colleges/{slug}.html', body, jsonld)
        out = re.sub(r'>\s+<', '><', out)
        with open(os.path.join(OUT, slug + '.html'), 'w', encoding='utf-8') as fh:
            fh.write(out)
        made.append((slug, name, len(rows), seats, original))

    # The app reads this to link a college straight to its page.
    with open(os.path.join(ROOT, 'college_pages.json'), 'w', encoding='utf-8') as fh:
        json.dump({o: s + '.html' for s, n, _, _, o in made}, fh, ensure_ascii=False, separators=(',', ':'))

    # index of the generated pages: cards, searchable, grouped by letter
    cards = '\n'.join(
        f'<a class="card" href="{s}.html" data-name="{esc(n.lower())}">'
        f'<span class="cname">{esc(n)}</span>'
        f'<span class="cmeta">{c:,} cutoff rows · {t:,} seats</span></a>'
        for s, n, c, t, _ in sorted(made, key=lambda x: x[1].lower()))
    total_colleges = len(json.load(open(os.path.join(ROOT, "data_index.json"), encoding="utf-8"))["institutes"])
    idx_body = f"""<h1>All {len(made)} college pages</h1>
<p class="sub">Every cutoff each college has appeared in, across all years and rounds. Looking for a college that is not here? Use the <a href="{SITE}/">search on the main page</a> — it covers all {total_colleges:,}.</p>
<input id="q" type="search" placeholder="Filter colleges by name…" aria-label="Filter colleges">
<p id="count" class="sub" style="margin:10px 0 0"></p>
<div class="cards" id="cards">
{cards}
</div>
<p class="sub" id="empty" style="display:none">No college matches that name.</p>
<script>
(function(){{
  var q=document.getElementById('q'),cards=[].slice.call(document.querySelectorAll('.card')),
      count=document.getElementById('count'),empty=document.getElementById('empty');
  function apply(){{
    var v=q.value.trim().toLowerCase(),shown=0;
    cards.forEach(function(c){{
      var hit=!v||c.dataset.name.indexOf(v)>-1;
      c.style.display=hit?'':'none'; if(hit)shown++;
    }});
    count.textContent=shown+' of '+cards.length+' colleges';
    empty.style.display=shown?'none':'';
  }}
  q.addEventListener('input',apply); apply();
}})();
</script>"""
    with open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8') as fh:
        fh.write(page_shell('NEET PG & INI-CET College Cutoffs',
                            f'Cutoff pages for {len(made)} medical colleges: opening and closing ranks by course, quota and category.',
                            f'{SITE}/colleges/', idx_body))

    # sitemap
    urls = [f'{SITE}/', f'{SITE}/predictor.html', f'{SITE}/colleges/'] + [f'{SITE}/colleges/{s}.html' for s, _, _, _, _ in made]
    with open(os.path.join(ROOT, 'sitemap.xml'), 'w', encoding='utf-8') as fh:
        fh.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n')
        for u in urls:
            fh.write(f'  <url><loc>{u}</loc><changefreq>weekly</changefreq></url>\n')
        fh.write('</urlset>\n')

    # Codes were disambiguated to make them unique, which renamed some pages.
    # Every old URL keeps working via a stub that points at the new one.
    import json as _json
    redir_path = os.path.join(os.path.dirname(__file__), 'college-redirects.json')
    if os.path.exists(redir_path):
        with open(redir_path, encoding='utf-8') as fh:
            redirs = _json.load(fh)
        for old, new in redirs.items():
            dest = os.path.join(ROOT, old)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            rel = new.split('/')[-1]
            with open(dest, 'w', encoding='utf-8') as fh:
                fh.write(f'''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Moved - MedicoCutoff</title>
<link rel="canonical" href="{SITE}/{new}"><meta name="robots" content="noindex,follow">
<meta http-equiv="refresh" content="0; url={rel}">
<style>body{{font-family:system-ui,sans-serif;max-width:520px;margin:80px auto;padding:0 20px}}a{{color:#0d9488}}</style>
</head><body><p>This college page moved to a new address.</p>
<p><a href="{rel}">Continue to the cutoff page &rarr;</a></p>
<script>location.replace({_json.dumps(rel)});</script></body></html>''')
        print(f'  redirects for {len(redirs)} renamed pages')

    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f'{len(made)} college pages + index, {total/1e6:.2f} MB, sitemap with {len(urls)} urls')
    print('largest:', made[0][1][:60] if made else '-')

if __name__ == '__main__':
    main()
