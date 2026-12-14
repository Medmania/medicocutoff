import pymupdf

def page_rows(pg):
    seen = set(); rects = []
    for d in pg.get_drawings():
        for it in d['items']:
            if it[0] == 're':
                r = it[1]
                if r.width > 4 and r.height > 4:
                    key = (round(r.x0, 1), round(r.y0, 1), round(r.x1, 1), round(r.y1, 1))
                    if key in seen: continue
                    seen.add(key); rects.append(r)
    if not rects: return []
    # group rects into rows by their y-range
    bands = {}
    for r in rects:
        bands.setdefault((round(r.y0, 0), round(r.y1, 0)), []).append(r)
    words = pg.get_text('words')
    out = []
    for key in sorted(bands):
        cells = sorted(bands[key], key=lambda r: r.x0)
        texts = [''] * len(cells)
        for w in words:
            cx, cy = (w[0] + w[2]) / 2, (w[1] + w[3]) / 2
            if not (key[0] - 0.5 <= cy <= key[1] + 0.5):
                continue
            for i, r in enumerate(cells):
                if r.x0 - 0.5 <= cx <= r.x1 + 0.5:
                    texts[i] = (texts[i] + ' ' + w[4]).strip()
                    break
        out.append(texts)
    return out
