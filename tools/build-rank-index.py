#!/usr/bin/env python3
"""Build rank_index.json: one row per rank per round, "what did this rank get".

The allotment PDFs are rank-wise, so this is the raw fact behind the site's
aggregates. Rows are packed as [rank, institute, course, quota, category] with
the four name fields stored once each in a dictionary at the top of the file.

Usage:
    python tools/build-rank-index.py \
        --neetpg-r3 2025:path/to/2025_r3.pdf \
        --neetpg-r2 2025:path/to/2025_r2.pdf \
        --neetpg-r1 2026:path/to/2026_r1.pdf \
        --inicet    2025-January:path/to/inicet_jan25.pdf \
        --out rank_index.json

Layouts handled, picked by the PDF itself:
  cell    - every table cell is a rectangle (NEET PG 2025 R3, 2026 R1)
  grid    - the table is ruled with lines, sometimes on a rotated page
            (NEET PG 2025 R2, INI-CET)
"""
import argparse, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pymupdf
from cellparse import page_rows as cell_rows
from gridparse import grid_rows


def read_cells(doc):
    """Yield (page_number, cells) using whichever layout the PDF uses.

    Some pages yield a few one-column rows from the rectangle reader even though
    the real table is ruled with lines; taking those would silently drop the
    page's data, so a result is only used if it actually looks like a table.
    """
    for pno in range(doc.page_count):
        rows = cell_rows(doc[pno])
        if not any(len(r) >= 5 for r in rows):
            rows = grid_rows(doc[pno])
        for r in rows:
            yield pno + 1, r


def neetpg(pdf, round_no):
    """Cumulative PDFs carry Round 1/2/3 blocks; single-round PDFs have one."""
    doc = pymupdf.open(pdf)
    out = []
    for pno, cells in read_cells(doc):
        n = len(cells)
        # (rank column, quota, institute, course, category)
        # The serial number is NOT the rank: in these PDFs they diverge on almost
        # every row (SNo 24,955 against Rank 83,119), so the rank column is read
        # explicitly in each layout.
        if n == 16:            # cumulative, three round blocks
            rk, qi, ii, ci, ki = (0, *{1: (1, 2, 3, None), 2: (5, 6, 7, None), 3: (9, 10, 11, 12)}[round_no])
        elif n == 13:          # cumulative, two round blocks, spacer column on page 1
            rk, qi, ii, ci, ki = (0, 6, 7, 8, 9)
        elif n == 12:
            rk, qi, ii, ci, ki = (0, 5, 6, 7, 8)
        elif n == 9:           # single round with a spacer: SNo, Rank, Quota, Inst, Course, Cat, _, CandCat, Remarks
            rk, qi, ii, ci, ki = (1, 2, 3, 4, 5)
        elif n == 8:           # single round: SNo, Rank, Quota, Institute, Course, Cat, CandCat, Remarks
            rk, qi, ii, ci, ki = (1, 2, 3, 4, 5)
        else:
            continue
        rank = cells[rk].replace(' ', '')
        if not rank.isdigit():
            continue
        if cells[qi] in ('-', '') or not cells[ii] or not cells[ci] or ki is None:
            continue
        quota = cells[qi].strip()
        if quota == 'India':
            quota = 'All India'
        out.append([int(rank), cells[ii].strip(), cells[ci].strip(), quota, cells[ki].strip()])
    return out


def inicet(pdf):
    """AIIMS result: Roll No, Over All Rank, Category, PWBD, Subject, Institute,
    Category/Roster Point. Most pages have 7 columns; a few have 14 with a spacer
    cell between each pair, which is where the dental subjects sit."""
    doc = pymupdf.open(pdf)
    out = []
    LAYOUT = {7: (1, 4, 5, 6), 14: (2, 8, 10, 12)}
    for pno, cells in read_cells(doc):
        m = LAYOUT.get(len(cells))
        if not m:
            continue
        ri, si, ii, ki = m
        rank = cells[ri].replace(' ', '')
        if not rank.isdigit():
            continue
        inst, subj, roster = cells[ii].strip(), cells[si].strip(), cells[ki].strip()
        if inst in ('NA', '') or subj in ('NA', '') or roster in ('NA', ''):
            continue
        out.append([int(rank), inst, subj, 'INI-CET Quota', roster.split('-')[0].strip()])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--neetpg-r1', action='append', default=[], metavar='YEAR:PDF')
    ap.add_argument('--neetpg-r2', action='append', default=[], metavar='YEAR:PDF')
    ap.add_argument('--neetpg-r3', action='append', default=[], metavar='YEAR:PDF')
    ap.add_argument('--inicet', action='append', default=[], metavar='YEAR[:ROUND]:PDF')
    ap.add_argument('--out', default='rank_index.json')
    a = ap.parse_args()

    rounds = []
    for flag, round_no, label in ((a.neetpg_r1, 1, 'Round 1'), (a.neetpg_r2, 2, 'Round 2'), (a.neetpg_r3, 3, 'Round 3')):
        for spec in flag:
            year, pdf = spec.split(':', 1)
            rows = neetpg(pdf, round_no)
            rounds.append({'exam': 'NEET PG', 'year': year, 'round': label, 'rows': rows})
            print(f'NEET PG {year} {label}: {len(rows)} ranks')
    for spec in a.inicet:
        parts = spec.split(':')
        if len(parts) == 3:
            year, rnd, pdf = parts
        else:
            year, pdf = parts
            rnd = 'Round 1'
        rows = inicet(pdf)
        rounds.append({'exam': 'INI-CET', 'year': year, 'round': rnd, 'rows': rows})
        print(f'INI-CET {year} {rnd}: {len(rows)} ranks')

    institutes, courses, quotas, cats = [], [], [], []
    idx = [{}, {}, {}, {}]
    def put(d, lst, v):
        if v not in d:
            d[v] = len(lst); lst.append(v)
        return d[v]

    packed = []
    for r in rounds:
        rows = sorted([rank, put(idx[0], institutes, i), put(idx[1], courses, c),
                       put(idx[2], quotas, q), put(idx[3], cats, k)] for rank, i, c, q, k in r['rows'])
        packed.append({'exam': r['exam'], 'year': r['year'], 'round': r['round'], 'rows': rows})

    out = {'generated': '2026-12-14', 'institutes': institutes, 'courses': courses,
           'quotas': quotas, 'categories': cats, 'rounds': packed}
    with open(a.out, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f'wrote {a.out}: {os.path.getsize(a.out)/1e6:.2f} MB, '
          f'{len(institutes)} institutes, {len(courses)} courses')


if __name__ == '__main__':
    main()
