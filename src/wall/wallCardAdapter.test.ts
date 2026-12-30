import { beforeAll, describe, expect, it, vi } from "vitest";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { masonry } from "./layout";
import { createWallCardAdapter, type WallCardItem } from "./wallCardAdapter";
import { resolveCachedCardNode, type RenderedItemCache } from "./core/itemNodeCache";
import type { CardHandlers } from "./WallCard";
import { imageDragMode, type BrowserCard } from "./wallShared";

function card(id: string): BrowserCard {
  return {
    id,
    width: 200,
    height: 300,
    adult: false,
    libraryId: "L1",
    imageId: id,
    sources: [{ libraryId: "L1", libraryName: "主库", imageId: id, unavailable: null, matches: true, deleted: false }],
  };
}

const noopHandlers = {
  current: {
    openTray: vi.fn(),
  } satisfies CardHandlers,
};

describe("生产挂卡适配器与共用节点缓存", () => {
  const layoutOpts = { width: 800, target: 240, gap: 8, pad: 12, capRatio: 2.6 };
  const base = {
    safeMode: true,
    revealed: new Set<string>(),
    arriving: new Set<string>(),
    tier: 256,
    language: "zh-CN",
    thumbnailPx: 240,
    dragMode: imageDragMode({ kind: "all" }),
    cardHandlers: noopHandlers,
    lastOpened: { current: null },
    uiScale: 1,
  };
  const first = card("a");
  const box = masonry([{ w: first.width, h: first.height }], layoutOpts).boxes[0];
  const cache: RenderedItemCache<WallCardItem> = new Map();
  const args = {
    item: { ...first, card: first },
    index: 0,
    setSize: -1,
    box,
    selected: false,
    trayIndex: 0,
    adapter: createWallCardAdapter(base),
    handlersRef: { current: { click: vi.fn(), itemKeyDown: vi.fn(), dragStart: vi.fn(), toggle: vi.fn() } },
    interactive: true,
    prevCache: cache,
  };
  let node: ReturnType<typeof resolveCachedCardNode>;
  beforeAll(() => {
    mockConvertFileSrc("windows");
    node = resolveCachedCardNode({ ...args, prevCache: new Map(), nextCache: cache });
  });

  it("翻页追加后的新坐标对象与等价卡片复用原节点", () => {
    const appended = [structuredClone(first), card("b")];
    const next = masonry(
      appended.map((c) => ({ w: c.width, h: c.height })),
      layoutOpts,
    ).boxes[0];
    expect(next).not.toBe(box);
    expect(
      resolveCachedCardNode({ ...args, box: next, item: { ...args.item, card: appended[0] }, nextCache: new Map() }),
    ).toBe(node);
  });

  it("坐标、选中态、占位图、浏览范围或遮挡变化使缓存失效", () => {
    for (const patch of [
      { box: { ...box, y: box.y + 10 } },
      { index: 1 },
      { setSize: 2 },
      { setSize: undefined },
      { selected: true },
      { item: { ...args.item, card: { ...first, placeholder: "data:image/png;base64,abc" } } },
      {
        adapter: createWallCardAdapter({
          ...base,
          dragMode: imageDragMode({ kind: "library", libraryId: "L1", scope: { kind: "all" } }),
        }),
      },
      { adapter: createWallCardAdapter({ ...base, arriving: new Set(["a"]) }) },
      { adapter: createWallCardAdapter({ ...base, language: "en" }) },
      { trayIndex: 1 },
    ]) {
      expect(resolveCachedCardNode({ ...args, ...patch, nextCache: new Map() })).not.toBe(node);
    }
  });
});
