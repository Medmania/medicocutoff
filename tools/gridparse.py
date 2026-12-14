import pymupdf

def grid_rows(pg, min_span=0.6):
    """Rebuild a ruled table from its line geometry: much faster than find_tables."""
    H = pg.rect.height
    xs, ys = set(), set()
    mat = pg.rotation_matrix          # drawings are unrotated, words are rotated
    for d in pg.get_drawings():
        for it in d['items']:
            if it[0] == 'l':
                p1 = pymupdf.Point(it[1]) * mat
                p2 = pymupdf.Point(it[2]) * mat
            elif it[0] == 're':
                r = it[1]
                # thin rectangles are how some of these PDFs draw their rules
                if r.height <= 1.6 and r.width > 2:
                    p1 = pymupdf.Point(r.x0, r.y0 + r.height / 2) * mat
                    p2 = pymupdf.Point(r.x1, r.y0 + r.height / 2) * mat
                elif r.width <= 1.6 and r.height > 2:
                    p1 = pymupdf.Point(r.x0 + r.width / 2, r.y0) * mat
                    p2 = pymupdf.Point(r.x0 + r.width / 2, r.y1) * mat
                else:
                    continue
            else:
                continue
            if abs(p1.x - p2.x) < 0.6 and abs(p1.y - p2.y) > 2:          # vertical
                xs.add(round(p1.x, 1))
            elif abs(p1.y - p2.y) < 0.6 and abs(p1.x - p2.x) > 2:        # horizontal
                ys.add(round(p1.y, 1))
    if len(xs) < 3 or len(ys) < 3:
        return []
    xs = sorted(xs); ys = sorted(ys)
    # Words and drawings are both in the page's unrotated space; rotate them into
    # the display space so rows read left-to-right and top-to-bottom.
    words = []
    for w in pg.get_text('words'):
        c = pymupdf.Point((w[0] + w[2]) / 2, (w[1] + w[3]) / 2) * mat
        words.append((c.x, c.y, w[4]))
    cells = {}
    for cx, cy, text in words:
        ci = None
        for i in range(len(xs) - 1):
            if xs[i] - 0.5 <= cx <= xs[i + 1] + 0.5:
                ci = i; break
        ri = None
        for j in range(len(ys) - 1):
            if ys[j] - 0.5 <= cy <= ys[j + 1] + 0.5:
                ri = j; break
        if ci is None or ri is None:
            continue
        cells.setdefault(ri, {}).setdefault(ci, []).append((cy, cx, text))
    rows = []
    for ri in sorted(cells):
        row = [''] * (len(xs) - 1)
        for ci, ws in cells[ri].items():
            ws.sort()
            row[ci] = ' '.join(t for _, _, t in ws).strip()
        rows.append(row)
    return rows
