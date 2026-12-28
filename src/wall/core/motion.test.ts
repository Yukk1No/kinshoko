import { afterEach, describe, expect, it, vi } from "vitest";
import { visibleWallItem, wallBadges } from "./motion";

const box = (el: HTMLElement, x: number, y: number, w: number, h: number) =>
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(x, y, w, h));

function wall() {
  const root = document.createElement("div");
  root.innerHTML = `<div data-wall-scroller=""><div data-wall-item="a"></div><div data-wall-item="far"></div><div data-wall-item="flat"></div></div><div data-wall-item="loose"></div>`;
  const [scroller] = root.children as unknown as HTMLElement[];
  box(scroller, 0, 0, 500, 400);
  const item = (id: string) => root.querySelector<HTMLElement>(`[data-wall-item="${id}"]`)!;
  box(item("a"), 10, 390, 100, 80);
  box(item("far"), 10, 900, 100, 80);
  box(item("flat"), 10, 10, 0, 80);
  box(item("loose"), 10, 10, 100, 80);
  return root;
}

afterEach(() => vi.restoreAllMocks());

it("collects nested and direct badges up to the next item without scanning leaf nodes", () => {
  const root = document.createElement("div");
  root.innerHTML = `<i data-wall-item></i><b data-wall-badge></b><div><i data-wall-badge></i></div>
    <i data-wall-item></i><b data-wall-badge></b>`;
  const [item, direct, group] = root.children;
  const scan = vi.spyOn(direct, "querySelectorAll");
  expect(wallBadges(item as HTMLElement)).toEqual([direct, group.firstElementChild]);
  expect(scan).not.toHaveBeenCalled();
});

describe("visibleWallItem", () => {
  it("answers the item and its box while part of it shows in the scroller", () => {
    const found = visibleWallItem(wall(), "a");
    expect(found?.el.dataset.wallItem).toBe("a");
    expect(found?.rect.top).toBe(390);
  });

  it.each(["far", "flat", "loose", "missing"])("answers null for %s", (id) => {
    expect(visibleWallItem(wall(), id)).toBeNull();
  });
});
