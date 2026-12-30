import { expect, it, vi } from "vitest";
import { masonry } from "./layout";
import { appendPage, projectItems, mapPage } from "./wallPages";

it("projects no old cards or layout inputs when appending to 50k", () => {
  const read = vi.fn();
  const wrap = vi.fn((id: number) => ({
    get id() {
      read();
      return String(id);
    },
    get width() {
      read();
      return 100;
    },
    height: 100 + (id % 53),
  }));
  const base = Array.from({ length: 50000 }, (_, i) => i);
  const first = mapPage(base, wrap);
  const old = projectItems(first.items);
  const options = { width: 1100, target: 200, gap: 8, pad: 10, capRatio: 2.6 };
  const layout = masonry(old.input, options);
  read.mockClear();
  wrap.mockClear();
  const next = mapPage(
    appendPage(
      base,
      Array.from({ length: 500 }, (_, i) => 50000 + i),
    ),
    wrap,
    first,
  );
  const result = projectItems(next.items, old);
  expect(wrap).toHaveBeenCalledTimes(500);
  expect(read).toHaveBeenCalledTimes(1000);
  expect(result.position.get("49999")).toBe(49999);
  expect(result.position.get("50499")).toBe(50499);
  expect(old.position.has("50499")).toBe(false);
  expect(old.ids.length).toBe(50000);
  expect(masonry(result.input, options, null, layout)).toEqual(masonry(result.input, options));
});

it("matches fresh placement across page splits, replacement, columns and breaks", () => {
  let seed = 13;
  const random = () => (seed = (seed * 16807) % 2147483647);
  const batch = () =>
    Array.from({ length: (random() % 40) + 1 }, () => ({
      id: String(random()),
      width: (random() % 200) + 1,
      height: (random() % 500) + 1,
    }));
  let items = batch();
  let prev = projectItems(items);
  const options = { width: 900, target: 150, gap: 8, pad: 10, capRatio: 2 };
  let layout = masonry(prev.input, options);
  for (let i = 0; i < 18; i++) {
    items = i === 6 ? items.slice(2).reverse() : appendPage(items, batch());
    const next = projectItems(items, prev);
    expect(next.ids).toEqual(items.map((item) => item.id));
    const opts = { ...options, width: i < 9 ? 900 : 620 };
    const band = i > 11 ? { kind: "band" as const, at: i, height: 25 } : null;
    layout = masonry(next.input, opts, band, layout);
    expect(layout).toEqual(
      masonry(
        items.map((item) => ({ w: item.width, h: item.height })),
        opts,
        band,
      ),
    );
    prev = next;
  }
});

it("isolates sibling appends, duplicate positions and a changed mapping", () => {
  const base = ["a", "b"];
  const wrap = (id: string) => ({ id, width: 10, height: 10 });
  const first = mapPage(base, wrap);
  const old = projectItems(first.items);
  const source = appendPage(base, ["a"]);
  const left = projectItems(mapPage(source, wrap, first).items, old);
  const right = projectItems(mapPage(appendPage(base, ["c"]), wrap, first).items, old);
  expect(left.position.get("a")).toBe(2);
  expect(old.position.get("a")).toBe(0);
  expect(right.position.get("a")).toBe(0);
  expect(left.position.has("c")).toBe(false);
  const resized = mapPage(source, (id) => ({ ...wrap(id), width: 20 }), first);
  expect(resized.items.map((item) => item.width)).toEqual([20, 20, 20]);
});
