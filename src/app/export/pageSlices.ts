export interface CanvasBand {
  top: number;
  bottom: number;
}

export interface PagePiece {
  srcY: number;
  srcH: number;
}

export interface PagePlan {
  pieces: PagePiece[];
}

export interface TableSliceInput {
  canvasHeight: number;
  pageSlicePx: number;
  theadTop: number;
  theadBottom: number;
  bodyRows: CanvasBand[];
}

function piece(top: number, bottom: number): PagePiece | null {
  const srcY = Math.max(0, Math.floor(top));
  const srcH = Math.floor(bottom) - srcY;
  if (srcH <= 0) return null;
  return { srcY, srcH };
}

/**
 * Split a captured report canvas on table-row boundaries and repeat the header
 * band on later pages. A row is never cut in half. A row taller than one page
 * is placed whole on its own page.
 */
export function planTablePages(input: TableSliceInput): PagePlan[] | null {
  const { canvasHeight, pageSlicePx, theadTop, theadBottom, bodyRows } = input;
  if (pageSlicePx <= 0 || canvasHeight <= 0) return null;
  if (canvasHeight <= pageSlicePx) {
    const only = piece(0, canvasHeight);
    return only ? [{ pieces: [only] }] : null;
  }
  const headerH = theadBottom - theadTop;
  const sorted = bodyRows.filter((r) => r.bottom > r.top).sort((a, b) => a.top - b.top);
  if (headerH <= 0 || sorted.length === 0) return null;

  const pages: PagePlan[] = [];
  let cursor = 0;
  let firstLast = -1;
  while (cursor < sorted.length && sorted[cursor].bottom <= pageSlicePx + 0.5) {
    firstLast = cursor;
    cursor += 1;
  }
  if (firstLast < 0) {
    firstLast = 0;
    cursor = 1;
  }
  const first = piece(0, Math.min(canvasHeight, sorted[firstLast].bottom));
  if (first) pages.push({ pieces: [first] });

  while (cursor < sorted.length) {
    const limit = Math.max(1, pageSlicePx - headerH);
    const start = cursor;
    let used = 0;
    let last = start;
    while (cursor < sorted.length) {
      const h = sorted[cursor].bottom - sorted[cursor].top;
      if (cursor > start && used + h > limit + 0.5) break;
      used += h;
      last = cursor;
      cursor += 1;
      if (h > limit) break;
    }
    const pieces: PagePiece[] = [];
    const header = piece(theadTop, theadBottom);
    const body = piece(sorted[start].top, sorted[last].bottom);
    if (header) pieces.push(header);
    if (body) pieces.push(body);
    if (pieces.length) pages.push({ pieces });
  }

  const tailTop = sorted[sorted.length - 1].bottom;
  if (tailTop < canvasHeight - 1 && pages.length) {
    const tail = piece(tailTop, canvasHeight);
    const lastPage = pages[pages.length - 1];
    const lastHeight = lastPage.pieces.reduce((sum, p) => sum + p.srcH, 0);
    if (tail && lastHeight + tail.srcH <= pageSlicePx) {
      lastPage.pieces.push(tail);
    } else if (tail) {
      const header = piece(theadTop, theadBottom);
      pages.push({ pieces: header ? [header, tail] : [tail] });
    }
  }
  return pages.length ? pages : null;
}
