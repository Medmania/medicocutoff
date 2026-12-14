#!/usr/bin/env python3
"""Convert an MCC / AIIMS counselling allotment PDF into the site's JSON format.

The PDFs are candidate-wise: one row per candidate, with columns for each round
(Allotted Quota, Allotted Institute, Course, [Round 3 only:] Allotted Category).
The site stores seat-wise aggregates, so this script groups the candidates of one
round by (quota, institute, course, category) and records:

    Opening_Rank = lowest rank allotted in that group
    Closing_Rank = highest rank allotted in that group
    Total_Seats  = how many candidates were allotted there

Each cell in the PDF is drawn as its own rectangle, so the text is read by
matching words to the rectangle that contains them. That is far more reliable
than splitting the text stream, which is what produced the "BANARAS" -> "RAS"
and "Manageme nt" artefacts in the older files.

Usage:
    python tools/pdf_to_json.py INPUT.pdf --exam "NEET PG" --year 2025 \
        --round "Round 3" --out NEETPG_2025_ROUND3.json [--diff EXISTING.json]

--diff compares the result with a file that is already published and prints
how many seat groups match exactly, so a conversion can be checked before it
replaces anything.

Notes
- Rounds 1 and 2 columns carry course and quota CODES (GMED, AI, AD ...) and no
  category. The legend printed on the first pages of the PDF is parsed to decode
  them, but a round can only be rebuilt accurately from a PDF that has that
  round's category column.
- Scanned PDFs are not supported; run OCR first.
"""
import argparse, collections, json, os, re, sys

try:
    import pymupdf
except ImportError:
    sys.exit('pip install pymupdf')

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gridparse import grid_rows


def cell_rects(page):
    """Every table cell is a filled or stroked rectangle. Dedupe, then keep the big ones."""
    seen, rects = set(), []
    for drawing in page.get_drawings():
        for item in drawing['items']:
            if item[0] != 're':
                continue
            r = item[1]
            if r.width <= 4 or r.height <= 4:
                continue
            key = (round(r.x0, 1), round(r.y0, 1), round(r.x1, 1), round(r.y1, 1))
            if key in seen:
                continue
            seen.add(key)
            rects.append(r)
    return rects


def page_rows(page):
    """The page's table: rectangle cells where the PDF draws them, otherwise the
    line grid. A rectangle result is only trusted if it looks like a real table."""
    rows = rect_page_rows(page)
    if any(len(r) >= 5 for r in rows):
        return rows
    return grid_rows(page)


def rect_page_rows(page):
    rects = cell_rects(page)
    if not rects:
        return []
    bands = {}
    for r in rects:
        bands.setdefault((round(r.y0, 0), round(r.y1, 0)), []).append(r)

    words = page.get_text('words')
    rows = []
    for (y0, y1) in sorted(bands):
        cells = sorted(bands[(y0, y1)], key=lambda r: r.x0)
        texts = [''] * len(cells)
        for w in words:
            cx, cy = (w[0] + w[2]) / 2, (w[1] + w[3]) / 2
            if not (y0 - 0.5 <= cy <= y1 + 0.5):
                continue
            for i, r in enumerate(cells):
                if r.x0 - 0.5 <= cx <= r.x1 + 0.5:
                    texts[i] = (texts[i] + ' ' + w[4]).strip()
                    break
        rows.append(texts)
    return rows


def read_legend(doc):
    """The abbreviation tables on the first pages: code -> description."""
    legend, last = {}, None
    for pno in range(min(5, doc.page_count)):
        for cells in page_rows(doc[pno]):
            if len(cells) != 2:
                continue
            code, desc = cells[0].strip(), cells[1].strip()
            if code and desc and len(code) <= 12 and not code.lower().startswith('abbrev'):
                legend[code] = desc
                last = code
            elif not code and desc and last:
                legend[last] += ' ' + desc      # wrapped description
    return legend


# Two layouts appear in these PDFs:
#   multi-round (16 cols): SNo-less, Rank, then Round 1 / Round 2 / Round 3 blocks
#   single-round (8 cols): SNo, Rank, Quota, Institute, Course, Allotted Category,
#                          Candidate Category, Remarks
ROUND_COLUMNS = {1: (1, 2, 3, None), 2: (5, 6, 7, None), 3: (9, 10, 11, 12)}
SINGLE_ROUND_COLUMNS = (2, 3, 4, 5)


def detect_layout(doc):
    """8 columns means a single-round allotment list, 16 means the cumulative one."""
    for pno in range(min(6, doc.page_count)):
        for cells in page_rows(doc[pno]):
            if len(cells) == 8 and cells[0].strip().lower() != 'sno':
                return 'single'
            if len(cells) == 16 and cells[0].strip().isdigit():
                return 'multi'
    return 'multi'


def extract_single(doc):
    qi, ii, ci, ki = SINGLE_ROUND_COLUMNS
    records, skipped = [], 0
    for pno in range(doc.page_count):
        for cells in page_rows(doc[pno]):
            if len(cells) != 8:
                continue
            rank = cells[1].replace(' ', '')
            if not rank.isdigit():
                continue
            if cells[qi] in ('-', '') or not cells[ii] or not cells[ci]:
                skipped += 1
                continue
            records.append({'rank': int(rank), 'quota': cells[qi].strip(),
                            'institute': cells[ii].strip(), 'course': cells[ci].strip(),
                            'category': cells[ki].strip()})
    return records, skipped


def extract(doc, round_no, legend):
    qi, ii, ci, ki = ROUND_COLUMNS[round_no]
    records, skipped = [], 0
    for pno in range(doc.page_count):
        for cells in page_rows(doc[pno]):
            if len(cells) != 16:
                continue
            rank = cells[0].replace(' ', '')
            if not rank.isdigit():
                continue
            if cells[qi] in ('-', '') or not cells[ii] or not cells[ci]:
                skipped += 1
                continue
            records.append({
                'rank': int(rank),
                'quota': legend.get(cells[qi], cells[qi]).strip(),
                'institute': cells[ii].strip(),
                'course': legend.get(cells[ci], cells[ci]).strip(),
                'category': (cells[ki].strip() if ki is not None else ''),
            })
    return records, skipped


def aggregate(records, exam, year, round_label):
    groups = collections.defaultdict(list)
    for r in records:
        groups[(r['quota'], r['institute'], r['course'], r['category'])].append(r['rank'])
    return [{
        # Exam / Year / Round are implied by the filename; build-index.js reads
        # them from there, which keeps every row ~40 bytes smaller.
        'Exam': exam, 'Year': str(year), 'Round': round_label,
        'Allotted_Quota': k[0], 'Allotted_Institute': k[1], 'Course': k[2],
        'Allotted_Category': k[3],
        'Opening_Rank': min(v), 'Closing_Rank': max(v), 'Total_Seats': len(v),
    } for k, v in sorted(groups.items())]


def compare(rows, path):
    norm = lambda s: re.sub(r'[^a-z0-9]', '', str(s).lower())
    key = lambda r: (norm(r['Allotted_Quota']), norm(r['Allotted_Institute']), norm(r['Course']),
                     norm(r['Allotted_Category']))
    mine = {key(r): (r['Opening_Rank'], r['Closing_Rank'], r['Total_Seats']) for r in rows}
    pub = json.load(open(path, encoding='utf-8'))
    theirs = {key(r): (r['Opening_Rank'], r['Closing_Rank'], r['Total_Seats']) for r in pub}
    common = set(mine) & set(theirs)
    exact = sum(1 for k in common if mine[k] == theirs[k])
    print(f'  compared with {os.path.basename(path)}')
    print(f'  PDF groups {len(mine)} | published {len(theirs)} | common {len(common)} | '
          f'exact {exact} | differ {len(common) - exact} | only PDF {len(set(mine) - set(theirs))} | '
          f'only published {len(set(theirs) - set(mine))}')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pdf')
    ap.add_argument('--exam', required=True)
    ap.add_argument('--year', required=True)
    ap.add_argument('--round', type=int, choices=[1, 2, 3], required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--diff')
    a = ap.parse_args()

    doc = pymupdf.open(a.pdf)
    legend = read_legend(doc)
    layout = detect_layout(doc)
    if layout == 'single':
        records, skipped = extract_single(doc)
        print(f'  layout: single-round allotment list (this PDF is Round {a.round} only)')
    else:
        records, skipped = extract(doc, a.round, legend)
        print('  layout: cumulative list with Round 1 / 2 / 3 columns')
    rows = aggregate(records, a.exam, a.year, f'Round {a.round}')

    print(f'{a.pdf}: {doc.page_count} pages, legend entries {len(legend)}')
    print(f'  round {a.round}: {len(records)} allotments -> {len(rows)} seat groups '
          f'({skipped} rows had no allotment in this round)')
    print(f'  ranks {min(r["Opening_Rank"] for r in rows)} - {max(r["Closing_Rank"] for r in rows)}, '
          f'{sum(r["Total_Seats"] for r in rows)} seats')

    if a.diff:
        compare(rows, a.diff)

    with open(a.out, 'w', encoding='utf-8') as f:
        # Minified: these files are shipped to the browser, and indentation was
        # costing about 11% of the payload.
        json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
    print(f'  wrote {a.out}')


if __name__ == '__main__':
    main()
