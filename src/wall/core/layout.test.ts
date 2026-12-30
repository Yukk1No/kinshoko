import { describe, expect, it, vi } from "vitest";
import { appendPage } from "./wallPages";
import { captureAnchor, resolveAnchor, layoutSections, masonry, neighbour, visible } from "./layout";

const o = { width: 3 * 100 + 2 * 10 + 2 * 20, target: 100, gap: 10, pad: 20, capRatio: null };
const square = (n: number) => Array.from({ length: n }, () => ({ w: 1, h: 1 }));

it("uses the lane index for aligned horizontal neighbours on a large wall", () => {
  const layout = masonry(square(10000), o);
  let reads = 0;
  const boxes = new Proxy(layout.boxes, {
    get(target, key) {
      if (typeof key === "string" && Number.isInteger(Number(key))) reads++;
      return Reflect.get(target, key);
    },
  });
  expect(neighbour({ ...layout, boxes }, 4999, "right")).toBe(5000);
  expect(neighbour({ ...layout, boxes }, 4999, "left")).toBe(4998);
  expect(reads).toBeLessThan(500);
});

describe("共用瀑布流：让出左上角第一格（lead）", () => {
  it("其余项绕着空格排，序号不变；收回后与原来一样", () => {
    const items = square(5);
    const plain = masonry(items, o);
    const led = masonry(items, { ...o, lead: 1.5 }, null, plain);
    expect(led.boxes.map((b) => [b.x, b.y])).toEqual([
      [130, 20],
      [240, 20],
      [130, 130],
      [240, 130],
      [20, 180],
    ]);
    expect(led.columnWidth).toBe(plain.columnWidth);
    expect(masonry(items, o, null, led)).toEqual(plain);
  });

  it("翻下一页时空格留着，接着排的结果与整面重排一样", () => {
    const items = square(12);
    const options = { ...o, lead: 1.5 };
    const appended = masonry(items, options, null, masonry(items.slice(0, 5), options));
    expect(appended).toEqual(masonry(items, options));
  });

  it("只有一列时不让：整面墙只会往下掉", () => {
    const narrow = { ...o, width: 140 };
    expect(masonry(square(3), { ...narrow, lead: 1.5 })).toEqual(masonry(square(3), narrow));
  });

  it("同一批图开合空格各有各的排法，不互相拿错", () => {
    const sections = [{ key: "a", items: square(5) }];
    const plain = layoutSections(sections, o);
    const led = layoutSections(sections, { ...o, lead: 1.5 }, plain.sections);
    expect(led.sections[0].layout.boxes[0].x).toBe(130);
    expect(layoutSections(sections, o, led.sections).sections[0].layout).toBe(plain.sections[0].layout);
  });
});

describe("共用瀑布流：展开格（band）与多段排布", () => {
  it("没有打断区域时往最短的列里放", () => {
    const layout = masonry([{ w: 1, h: 2 }, ...square(4)], o);
    expect(layout.columns).toBe(3);
    expect(layout.breakBox).toBeNull();
    expect(layout.breakKind).toBeNull();
    expect(layout.boxes.map((b) => [b.x, b.y])).toEqual([
      [20, 20],
      [130, 20],
      [240, 20],
      [130, 130],
      [240, 130],
    ]);
  });

  it("右侧另留 padEnd（滚动区的命中区）：列宽按两边留白之后的宽算，最右的卡与 band 都不伸进去", () => {
    const end = { ...o, width: o.width + 6, padEnd: 26 };
    const layout = masonry(square(6), end, { kind: "band", at: 2, height: 50 });
    expect(layout.columns).toBe(3);
    const right = Math.max(...layout.boxes.map((b) => b.x + b.w));
    expect(right).toBe(end.width - 26);
    expect(layout.boxes[0].x).toBe(20);
    expect(layout.breakBox).toMatchObject({ x: 20, w: end.width - 20 - 26 });
  });

  it("展开组的托盘行也按 padEnd 让出右侧：整行铺满时最右一页不伸进命中区", () => {
    const tray = { kind: "tray" as const, at: 1, count: 8, pad: 7 };
    const options = { width: 500, target: 120, gap: 4, pad: 6, padEnd: 16, capRatio: null };
    const layout = masonry(square(10), options, tray);
    const pages = layout.boxes.slice(1, 9);
    expect(Math.max(...pages.map((b) => b.x + b.w))).toBeCloseTo(500 - 16 - 7);
    expect(Math.min(...pages.map((b) => b.x))).toBe(6 + 7);
  });

  it("band 放在目标项的下沿之下，前面的项位置不变，上下不重叠", () => {
    const items = [{ w: 1, h: 2 }, ...square(8)];
    const plain = masonry(items, o);
    const layout = masonry(items, o, { kind: "band", at: 1, height: 300 });
    expect(layout.boxes.slice(0, 2)).toEqual(plain.boxes.slice(0, 2));
    expect(layout.breakKind).toBe("band");
    const band = layout.breakBox;
    expect(band).not.toBeNull();
    if (!band) return;
    const clicked = layout.boxes[1];
    expect(band.y).toBeGreaterThanOrEqual(clicked.y + clicked.h);
    expect(band.x).toBe(20);
    expect(band.w).toBe(320);
    for (const b of layout.boxes) expect(b.y + b.h <= band.y || b.y >= band.y + band.h).toBe(true);
    expect(layout.boxes.some((b) => b.y >= band.y + band.h)).toBe(true);
    expect(layout.height).toBeGreaterThan(plain.height + 300);
  });

  it("band 在最后一项时接在墙的最下面", () => {
    const layout = masonry(square(3), o, { kind: "band", at: 2, height: 200 });
    expect(layout.breakBox).toEqual({ x: 20, y: 130, w: 320, h: 200 });
    expect(layout.height).toBe(130 + 200 + 20);
  });

  it("layoutSections 依次累加各段顶部偏移并返回总高度", () => {
    const res = layoutSections(
      [
        { key: "s1", items: square(3) },
        { key: "s2", items: square(4) },
      ],
      o,
    );
    expect(res.sections[0].top).toBe(0);
    expect(res.sections[1].top).toBe(res.sections[0].layout.height);
    expect(res.totalHeight).toBe(res.sections[0].layout.height + res.sections[1].layout.height);
    const vis = visible(res.sections[1].layout, 0, 200);
    expect(vis).toEqual([0, 1, 2, 3]);
  });
});

describe("前缀增量复用（#713 性能不变量）", () => {
  it("keys section geometry by columns and width when density changes", () => {
    const sections = [{ key: "first", items: square(30) }];
    const first = layoutSections(sections, o);
    const sameColumns = layoutSections(sections, { ...o, target: 105 }, first.sections);
    expect(sameColumns.sections[0].layout).toBe(first.sections[0].layout);

    const wider = layoutSections(sections, { ...o, width: o.width + 9, target: 105 }, sameColumns.sections);
    expect(wider.sections[0].layout.columns).toBe(3);
    expect(wider.sections[0].layout.boxes[0]).toEqual({ x: 20, y: 20, w: 103, h: 103 });
  });

  it("reopens the same viewport geometry and invalidates it when an input changes", () => {
    const items = square(30);
    const sections = [{ key: "first", items }];
    const wide = layoutSections(sections, o);
    const narrow = layoutSections(sections, { ...o, width: 210 }, wide.sections);
    expect(narrow.sections[0].layout.columns).toBe(2);
    const reopened = layoutSections(sections, o, narrow.sections, 17);
    expect(reopened.sections[0].top).toBe(17);
    expect(reopened.sections[0].layout).toBe(wide.sections[0].layout);
    const tray = { kind: "tray" as const, at: 2, count: 4, pad: 8 };
    const changed = layoutSections([{ ...sections[0], break: tray }], o, reopened.sections);
    expect(changed.sections[0].layout).toEqual(masonry(items, o, tray));
    const replacement = [{ w: 2, h: 1 }, ...items.slice(1)];
    expect(layoutSections([{ key: "first", items: replacement }], o, changed.sections).sections[0].layout).toEqual(
      masonry(replacement, o),
    );
  });
  it("无打断区域尾部追加新页时复用前缀 Box 对象引用且几何与全量一致", () => {
    const first = Array.from({ length: 12 }, (_, i) => ({ w: 100, h: 100 + (i % 4) * 30 }));
    const prev = masonry(first, o);
    expect(
      masonry(
        first.map((item) => ({ ...item })),
        o,
        null,
        prev,
      ),
    ).toBe(prev);

    const extra = Array.from({ length: 8 }, (_, i) => ({ w: 100, h: 120 + (i % 3) * 40 }));
    const appended = [...first, ...extra];
    const incremental = masonry(appended, o, null, prev);
    const full = masonry(appended, o);

    expect(incremental).toEqual(full);
    for (let i = 0; i < first.length; i++) {
      expect(incremental.boxes[i]).toBe(prev.boxes[i]);
    }
  });

  it("带 tray 或已落位 band 尾部追加时仍复用前缀 Box 引用", () => {
    const firstTray = square(8);
    const trayBreak = { kind: "tray" as const, at: 2, count: 3, pad: 12 };
    const prevTray = masonry(firstTray, o, trayBreak);
    const nextTrayItems = [...firstTray, ...square(5)];
    const nextTray = masonry(nextTrayItems, o, trayBreak, prevTray);
    expect(nextTray).toEqual(masonry(nextTrayItems, o, trayBreak));
    for (let i = 0; i < firstTray.length; i++) {
      expect(nextTray.boxes[i]).toBe(prevTray.boxes[i]);
    }

    const firstBand = [{ w: 1, h: 2 }, ...square(8)];
    const bandBreak = { kind: "band" as const, at: 1, height: 240 };
    const prevBand = masonry(firstBand, o, bandBreak);
    const nextBandItems = [...firstBand, ...square(4)];
    const nextBand = masonry(nextBandItems, o, bandBreak, prevBand);
    expect(nextBand).toEqual(masonry(nextBandItems, o, bandBreak));
    for (let i = 0; i < firstBand.length; i++) {
      expect(nextBand.boxes[i]).toBe(prevBand.boxes[i]);
    }
  });

  it("band 尚未在旧页内落位（贴在末尾）时追加新页会重算以先补满上方列", () => {
    const first = square(3);
    const bandBreak = { kind: "band" as const, at: 1, height: 200 };
    const prev = masonry(first, o, bandBreak);
    const appended = [...first, ...square(4)];
    const next = masonry(appended, o, bandBreak, prev);
    expect(next).toEqual(masonry(appended, o, bandBreak));
  });
});

it("shares the size prefix across pages and matches a fresh 50k layout and anchor", () => {
  const items = Array.from({ length: 50000 }, (_, i) => ({ w: 100, h: 50 + (i % 170) }));
  const base = masonry(items, o);
  const next = appendPage(items, items.slice(0, 500));
  const copy = vi.spyOn(Float64Array.prototype, "set");
  const appended = masonry(next, o, null, base);
  const copies = copy.mock.calls.length;
  copy.mockRestore();
  const full = masonry(next, o);
  const ids = next.map((_, i) => String(i));
  const anchor = (layout: typeof full) => captureAnchor(layout, ids, base.height - 321, 680);
  expect(JSON.stringify(appended)).toBe(JSON.stringify(full));
  expect(anchor(appended)).toEqual(anchor(full));
  expect(resolveAnchor(appended, ids, anchor(full))).toBe(resolveAnchor(full, ids, anchor(full)));
  expect(copies).toBe(0);
});

it("validates every block after an unproven append and invalidates changed geometry", () => {
  const items = square(10);
  let layout = masonry(items.slice(0, 4), o);
  for (const end of [6, 8, 10]) layout = masonry(items.slice(0, end), o, null, layout);
  for (const index of [0, 5, 9]) {
    const changed = items.with(index, { w: 1, h: 2 });
    expect(masonry(changed, o, null, layout)).toEqual(masonry(changed, o));
  }
  for (const options of [
    { ...o, width: 370 },
    { ...o, target: 200 },
    { ...o, gap: 9 },
  ]) {
    expect(masonry(items, options, null, layout)).toEqual(masonry(items, options));
  }
});
