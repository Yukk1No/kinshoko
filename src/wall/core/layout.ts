// Shared masonry layout geometry and incremental prefix reuse (#713).
// Dimensions come from stored metadata rather than DOM measurements, so identical inputs yield deterministic layouts.

export type Box = { x: number; y: number; w: number; h: number };

export type LayoutInputItem = {
  w: number;
  h: number;
  inset?: (columnWidth: number) => number;
};

export type LayoutInput = readonly LayoutInputItem[];

/** Interrupted region that lays out inner items in justified rows inside the wall padding. */
export type TrayBreak = { kind: "tray"; at: number; count: number; pad: number };

/** Interrupted region that inserts a full-width band after the target item and its upper neighbors settle. */
export type BandBreak = { kind: "band"; at: number; height: number };

export type LayoutBreak = TrayBreak | BandBreak;

export type LayoutOptions = {
  width: number;
  /** Target column width in CSS pixels. */
  target: number;
  gap: number;
  pad: number;
  /** Max height-to-width aspect ratio; null means uncapped. */
  capRatio: number | null;
};

export type Layout = {
  columns: number;
  columnWidth: number;
  height: number;
  boxes: Box[];
  /** Item indices per column, sorted by increasing y. */
  lanes: number[][];
  /** Interrupted region box spanning the inner wall width, or null when inactive. */
  breakBox: Box | null;
  breakKind: LayoutBreak["kind"] | null;
};

export type SectionLayout = {
  key: string;
  top: number;
  layout: Layout;
};

export function sameBox(a: Box, b: Box): boolean {
  return a === b || (a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
}

// Dimensions captured at layout time, including the evaluated column-dependent inset.
const SIZE_FIELDS = 3;
function recordSize(sizes: Float64Array, index: number, item: LayoutInputItem, inset: number) {
  const offset = index * SIZE_FIELDS;
  sizes[offset] = item.w;
  sizes[offset + 1] = item.h;
  sizes[offset + 2] = inset;
}

type MasonryMeta = {
  options: LayoutOptions;
  breakInput: LayoutBreak | null;
  count: number;
  heights: number[];
  sizes: Float64Array;
  rawItems: LayoutInputItem[];
  canAppend: boolean;
};

const layoutMeta = new WeakMap<Layout, MasonryMeta>();

function sameOptions(a: LayoutOptions, b: LayoutOptions): boolean {
  return (
    a.width === b.width && a.target === b.target && a.gap === b.gap && a.pad === b.pad && a.capRatio === b.capRatio
  );
}

function sameBreak(a: LayoutBreak | null, b: LayoutBreak | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind || a.at !== b.at) return false;
  if (a.kind === "tray" && b.kind === "tray") return a.count === b.count && a.pad === b.pad;
  if (a.kind === "band" && b.kind === "band") return a.height === b.height;
  return false;
}

function computeHeight(
  item: LayoutInputItem,
  columnWidth: number,
  capRatio: number | null,
): { h: number; inset: number } {
  const inset = item.inset?.(columnWidth) ?? 0;
  const face = columnWidth - inset * 2;
  let h = face * (item.h / item.w);
  if (capRatio) h = Math.min(h, face * capRatio);
  return { h: Math.max(h, 24) + inset * 2, inset };
}

function shortestLane(heights: readonly number[]): number {
  let lane = 0;
  for (let c = 1; c < heights.length; c++) {
    if (heights[c] < heights[lane] - 0.5) lane = c;
  }
  return lane;
}

function canReusePrefix(
  items: LayoutInput,
  o: LayoutOptions,
  layoutBreak: LayoutBreak | null,
  previous: Layout | null,
): MasonryMeta | null {
  if (!previous) return null;
  const meta = layoutMeta.get(previous);
  if (!meta || !meta.canAppend) return null;
  if (!sameOptions(meta.options, o) || !sameBreak(meta.breakInput, layoutBreak)) return null;
  if (items.length < meta.count) return null;
  for (let i = 0; i < meta.count; i++) {
    const item = items[i];
    if (item === meta.rawItems[i]) continue;
    const offset = i * SIZE_FIELDS;
    if (item.w !== meta.sizes[offset] || item.h !== meta.sizes[offset + 1]) return null;
    if ((item.inset?.(previous.columnWidth) ?? 0) !== meta.sizes[offset + 2]) return null;
  }
  return meta;
}

/**
 * Pure masonry placement with optional tray/band break and incremental append reuse (#713).
 */
export function masonry(
  items: LayoutInput,
  o: LayoutOptions,
  layoutBreak: LayoutBreak | null = null,
  previous: Layout | null = null,
): Layout {
  const reusable = canReusePrefix(items, o, layoutBreak, previous);
  if (reusable && previous) {
    if (items.length === reusable.count) return previous;
    const columns = previous.columns;
    const columnWidth = previous.columnWidth;
    const heights = reusable.heights.slice();
    const lanes = previous.lanes.map((lane) => lane.slice());
    const boxes = previous.boxes.slice();
    const sizes = new Float64Array(items.length * SIZE_FIELDS);
    sizes.set(reusable.sizes);
    const rawItems = reusable.rawItems.slice();
    rawItems.length = items.length;
    boxes.length = items.length;
    const xOf = (lane: number) => o.pad + lane * (columnWidth + o.gap);
    for (let index = reusable.count; index < items.length; index++) {
      const lane = shortestLane(heights);
      const item = items[index];
      const { h, inset } = computeHeight(item, columnWidth, o.capRatio);
      boxes[index] = { x: xOf(lane), y: heights[lane], w: columnWidth, h };
      heights[lane] += h + o.gap;
      lanes[lane].push(index);
      recordSize(sizes, index, item, inset);
      rawItems[index] = item;
    }
    const height = items.length ? Math.max(...heights) - o.gap + o.pad : 0;
    const next: Layout = {
      columns,
      columnWidth,
      height,
      boxes,
      lanes,
      breakBox: previous.breakBox,
      breakKind: previous.breakKind,
    };
    layoutMeta.set(next, {
      options: { ...o },
      breakInput: layoutBreak ? { ...layoutBreak } : null,
      count: items.length,
      heights,
      sizes,
      rawItems,
      canAppend: true,
    });
    return next;
  }

  const inner = Math.max(1, o.width - o.pad * 2);
  const columns = Math.max(1, Math.round((inner + o.gap) / (o.target + o.gap)));
  const columnWidth = (inner - o.gap * (columns - 1)) / columns;
  const heights = new Array<number>(columns).fill(o.pad);
  const lanes: number[][] = Array.from({ length: columns }, () => []);
  const boxes: Box[] = new Array(items.length);
  const sizes = new Float64Array(items.length * SIZE_FIELDS);
  const rawItems: LayoutInputItem[] = items.slice();
  const xOf = (lane: number) => o.pad + lane * (columnWidth + o.gap);

  let breakBox: Box | null = null;
  let breakKind: LayoutBreak["kind"] | null = null;
  let placedBand = false;
  let traySettled = layoutBreak?.kind !== "tray";
  const bandAt =
    layoutBreak?.kind === "band" && layoutBreak.at >= 0 && layoutBreak.at < items.length ? layoutBreak.at : -1;
  let bandReach: number | null = null;
  let bandSettled = layoutBreak?.kind !== "band";

  const placeBand = () => {
    if (layoutBreak?.kind !== "band" || breakBox) return;
    const top = Math.max(...heights);
    breakBox = { x: o.pad, y: top, w: inner, h: layoutBreak.height };
    breakKind = "band";
    placedBand = true;
    heights.fill(top + layoutBreak.height + o.gap);
    bandReach = null;
  };

  for (let index = 0; index < items.length; index++) {
    if (layoutBreak?.kind === "tray" && index === layoutBreak.at && layoutBreak.count > 0) {
      const end = Math.min(items.length, index + layoutBreak.count);
      const top = Math.max(...heights);
      const bottom = trayRows(items, index, end, top, columnWidth, o, layoutBreak.pad, boxes, sizes);
      for (let page = index; page < end; page++) {
        const center = boxes[page].x + boxes[page].w / 2 - o.pad;
        lanes[Math.min(columns - 1, Math.max(0, Math.floor(center / (columnWidth + o.gap))))].push(page);
      }
      breakBox = { x: o.pad, y: top, w: inner, h: bottom - top };
      breakKind = "tray";
      traySettled = index + layoutBreak.count <= items.length;
      heights.fill(bottom + o.gap);
      index = end - 1;
      continue;
    }

    const lane = shortestLane(heights);
    if (bandReach !== null && heights[lane] >= bandReach) {
      placeBand();
      bandSettled = true;
    }
    const target = placedBand ? shortestLane(heights) : lane;
    const item = items[index];
    const { h, inset } = computeHeight(item, columnWidth, o.capRatio);
    boxes[index] = { x: xOf(target), y: heights[target], w: columnWidth, h };
    heights[target] += h + o.gap;
    lanes[target].push(index);
    recordSize(sizes, index, item, inset);
    if (index === bandAt) {
      bandReach = boxes[index].y + h;
      bandSettled = false;
    }
  }

  if (bandAt >= 0 && !breakBox) {
    placeBand();
    bandSettled = false;
  }

  const height = items.length ? Math.max(...heights) - o.gap + o.pad : 0;
  const result: Layout = { columns, columnWidth, height, boxes, lanes, breakBox, breakKind };
  const canAppend =
    items.length === 0
      ? layoutBreak === null
      : layoutBreak === null ||
        (layoutBreak.kind === "tray" ? traySettled && layoutBreak.at < items.length : bandAt >= 0 && bandSettled);
  layoutMeta.set(result, {
    options: { ...o },
    breakInput: layoutBreak ? { ...layoutBreak } : null,
    count: items.length,
    heights,
    sizes,
    rawItems,
    canAppend,
  });
  return result;
}

/**
 * Compute stacked sections sequentially and return each section's layout and total canvas height.
 * `start` is where the first section begins (e.g. the height of a header above the sections).
 */
export function layoutSections(
  sections: readonly { key: string; items: LayoutInput; break?: LayoutBreak | null }[],
  o: LayoutOptions,
  previous: readonly SectionLayout[] | null = null,
  start = 0,
): { sections: SectionLayout[]; totalHeight: number } {
  const prevByKey = previous ? new Map(previous.map((s) => [s.key, s.layout])) : null;
  let top = start;
  const out: SectionLayout[] = sections.map((section) => {
    const layout = masonry(section.items, o, section.break ?? null, prevByKey?.get(section.key) ?? null);
    const placed: SectionLayout = { key: section.key, top, layout };
    top += layout.height;
    return placed;
  });
  return { sections: out, totalHeight: top };
}

/**
 * Merge stacked section layouts into one layout in canvas coordinates, following the flat item order of the sections.
 * Selection, arrow-key neighbours and focus return use it so items in later sections resolve to their real boxes.
 * The first section break (e.g. an open tray) is carried over in canvas coordinates.
 */
export function mergeSectionLayouts(sections: readonly SectionLayout[], totalHeight: number): Layout {
  if (sections.length === 1 && sections[0].top === 0) return sections[0].layout;
  const boxes: Box[] = [];
  const lanes: number[][] = [];
  let columns = 1;
  let columnWidth = 1;
  let breakBox: Box | null = null;
  let breakKind: LayoutBreak["kind"] | null = null;
  for (const section of sections) {
    const offset = boxes.length;
    const { layout } = section;
    if (!breakBox && layout.breakBox) {
      breakBox = { ...layout.breakBox, y: layout.breakBox.y + section.top };
      breakKind = layout.breakKind;
    }
    columns = Math.max(columns, layout.columns);
    columnWidth = layout.columnWidth;
    for (const box of layout.boxes) boxes.push(section.top === 0 ? box : { ...box, y: box.y + section.top });
    layout.lanes.forEach((lane, i) => {
      const target = lanes[i] ?? (lanes[i] = []);
      for (const index of lane) target.push(index + offset);
    });
  }
  return { columns, columnWidth, height: totalHeight, boxes, lanes, breakBox, breakKind };
}

function trayRows(
  items: LayoutInput,
  from: number,
  end: number,
  top: number,
  rowHeight: number,
  o: LayoutOptions,
  pad: number,
  boxes: Box[],
  sizes: Float64Array,
) {
  const left = o.pad + pad;
  const room = Math.max(1, o.width - left * 2);
  const ratio = (item: LayoutInputItem) => Math.min(item.h / item.w, o.capRatio ?? Infinity);
  let y = top + pad;
  let row: number[] = [];
  const flush = (fit: boolean) => {
    const natural = row.reduce((sum, page) => sum + rowHeight / ratio(items[page]), 0);
    const h = fit ? (rowHeight * (room - o.gap * (row.length - 1))) / natural : rowHeight;
    let x = left;
    for (const page of row) {
      const w = h / ratio(items[page]);
      boxes[page] = { x, y, w, h };
      recordSize(sizes, page, items[page], 0);
      x += w + o.gap;
    }
    y += h + o.gap;
    row = [];
  };
  for (let page = from; page < end; page++) {
    row.push(page);
    const natural = row.reduce((sum, p) => sum + rowHeight / ratio(items[p]), 0) + o.gap * (row.length - 1);
    if (natural >= room) flush(true);
  }
  if (row.length) flush(false);
  return y - o.gap + pad;
}

/** Binary search per column for item indices intersecting [top, bottom). */
export function visible(layout: Layout, top: number, bottom: number): number[] {
  const out: number[] = [];
  for (const lane of layout.lanes) {
    let lo = 0;
    let hi = lane.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const b = layout.boxes[lane[mid]];
      if (b.y + b.h < top) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < lane.length; i++) {
      const b = layout.boxes[lane[i]];
      if (b.y >= bottom) break;
      out.push(lane[i]);
    }
  }
  return out.sort((a, b) => a - b);
}

/** Item index at canvas coordinates (x, y), snapping to nearest item within nearby screen range; -1 if empty. */
export function cardAt(layout: Layout, x: number, y: number): number {
  let best = -1;
  let bestDistance = Infinity;
  for (const i of visible(layout, y - 400, y + 400)) {
    const b = layout.boxes[i];
    const dx = Math.max(b.x - x, 0, x - (b.x + b.w));
    const dy = Math.max(b.y - y, 0, y - (b.y + b.h));
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return best;
}

export type Anchor = { id: string; delta: number };

/** Capture top-left-most visible item and scroll offset relative to its top edge. */
export function captureAnchor(
  layout: Layout,
  ids: readonly string[],
  scrollTop: number,
  viewport: number,
): Anchor | null {
  let best = -1;
  for (const i of visible(layout, scrollTop, scrollTop + viewport)) {
    const b = layout.boxes[i];
    if (b.y + b.h < scrollTop + 8) continue;
    const a = best < 0 ? null : layout.boxes[best];
    if (!a || b.y < a.y - 1 || (Math.abs(b.y - a.y) <= 1 && b.x < a.x)) best = i;
  }
  if (best < 0) return null;
  return { id: ids[best], delta: scrollTop - layout.boxes[best].y };
}

export function resolveAnchor(layout: Layout, ids: readonly string[], anchor: Anchor | null): number | null {
  if (!anchor) return null;
  const i = ids.indexOf(anchor.id);
  if (i < 0) return null;
  return Math.max(0, layout.boxes[i].y + anchor.delta);
}

/** Compute scrollTop that keeps item center at pointerY within canvas bounds. */
export function zoomScrollTop(layout: Layout, index: number, pointerY: number, viewport: number): number {
  const b = layout.boxes[index];
  return Math.max(0, Math.min(b.y + b.h / 2 - pointerY, layout.height - viewport));
}

export type Direction = "up" | "down" | "left" | "right";

const EPS = 1e-3;
const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 - EPS && b0 < a1 - EPS;
const inTray = (tray: Box | null, b: Box) => tray !== null && b.y >= tray.y - EPS && b.y + b.h <= tray.y + tray.h + EPS;
const better = (d: number, g: number, c: number, bd: number, bg: number, bc: number) =>
  d < bd - EPS || (Math.abs(d - bd) <= EPS && (g < bg - EPS || (Math.abs(g - bg) <= EPS && c < bc - EPS)));

/**
 * Find the visual neighbour in the given arrow direction, respecting tray row boundaries and column adjacency.
 */
export function neighbour(layout: Layout, from: number, dir: Direction): number {
  const a = layout.boxes[from];
  if (!a) return from;
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const trayBox = layout.breakKind === "tray" ? layout.breakBox : null;
  if (dir === "up" || dir === "down") {
    const down = dir === "down";
    const verticalGap = (b: Box) => (down ? b.y - (a.y + a.h) : a.y - (b.y + b.h));
    const byX = new Map<number, { w: number; i: number; gap: number }[]>();
    for (let i = 0; i < layout.boxes.length; i++) {
      if (i === from) continue;
      const b = layout.boxes[i];
      if (!overlaps(a.x, a.x + a.w, b.x, b.x + b.w)) continue;
      if (!(down ? b.y >= a.y + a.h - 1 : b.y + b.h <= a.y + 1)) continue;
      const gap = verticalGap(b);
      const list = byX.get(b.x);
      const slot = list?.find((entry) => entry.w === b.w);
      if (!slot) {
        const entry = { w: b.w, i, gap };
        if (list) list.push(entry);
        else byX.set(b.x, [entry]);
      } else if (gap < slot.gap) {
        slot.i = i;
        slot.gap = gap;
      }
    }
    const pool: number[] = [];
    for (const list of byX.values()) for (const entry of list) pool.push(entry.i);
    if (!pool.length) return from;
    const nearestRow = (indices: number[]) => {
      let minGap = Infinity;
      for (const i of indices) minGap = Math.min(minGap, verticalGap(layout.boxes[i]));
      return indices.filter((i) => verticalGap(layout.boxes[i]) <= minGap + 1);
    };
    const trayPool = trayBox ? pool.filter((i) => inTray(trayBox, layout.boxes[i])) : [];
    let candidates: number[];
    if (inTray(trayBox, a) && trayPool.length) {
      candidates = nearestRow(trayPool);
    } else {
      const frontier = pool.filter((i) => {
        const b = layout.boxes[i];
        return !pool.some((j) => {
          if (j === i) return false;
          const c = layout.boxes[j];
          if (!overlaps(b.x, b.x + b.w, c.x, c.x + c.w)) return false;
          return down ? c.y + c.h <= b.y + 1 : c.y >= b.y + b.h - 1;
        });
      });
      candidates =
        trayBox && frontier.length && frontier.every((i) => inTray(trayBox, layout.boxes[i]))
          ? nearestRow(frontier)
          : frontier;
    }
    let best = from;
    let bestDist = Infinity;
    let bestGap = Infinity;
    let bestCenter = Infinity;
    for (const i of candidates) {
      const b = layout.boxes[i];
      const dist = Math.max(b.x - ax, 0, ax - (b.x + b.w));
      const gap = verticalGap(b);
      const center = Math.abs(b.x + b.w / 2 - ax);
      if (better(dist, gap, center, bestDist, bestGap, bestCenter)) {
        best = i;
        bestDist = dist;
        bestGap = gap;
        bestCenter = center;
      }
    }
    return best;
  }

  const right = dir === "right";
  const allAhead: number[] = [];
  const aligned: number[] = [];
  for (let i = 0; i < layout.boxes.length; i++) {
    if (i === from) continue;
    const b = layout.boxes[i];
    if (!(right ? b.x >= a.x + a.w - 1 : b.x + b.w <= a.x + 1)) continue;
    allAhead.push(i);
    if (overlaps(a.y, a.y + a.h, b.y, b.y + b.h)) aligned.push(i);
  }
  const pool = aligned.length ? aligned : allAhead;
  if (!pool.length) return from;
  let stop = right ? Infinity : -Infinity;
  for (const i of pool) {
    const b = layout.boxes[i];
    stop = right ? Math.min(stop, b.x + b.w) : Math.max(stop, b.x);
  }
  let best = from;
  let bestDist = Infinity;
  let bestGap = Infinity;
  let bestCenter = Infinity;
  for (const i of pool) {
    const b = layout.boxes[i];
    if (right ? b.x >= stop - EPS : b.x + b.w <= stop + EPS) continue;
    const dist = Math.max(b.y - ay, 0, ay - (b.y + b.h));
    const gap = right ? b.x - (a.x + a.w) : a.x - (b.x + b.w);
    const center = Math.abs(b.y + b.h / 2 - ay);
    if (better(dist, gap, center, bestDist, bestGap, bestCenter)) {
      best = i;
      bestDist = dist;
      bestGap = gap;
      bestCenter = center;
    }
  }
  return best;
}
