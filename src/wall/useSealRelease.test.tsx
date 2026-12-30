import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useRef } from "react";
import type { MasonryWallHandle } from "./core";
import type { BrowserCard } from "./wallShared";
import type { WallStore } from "./wallResults";
import { findCardElement } from "./wallShared";
import { visibleTargets } from "../shell/sealfx";
import { useSealRelease } from "./useSealRelease";

function makeCard(id: string, adult: boolean): BrowserCard {
  return {
    id,
    width: 100,
    height: 100,
    adult,
    libraryId: "L1",
    imageId: id,
    sources: [],
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("useSealRelease 引用稳定", () => {
  it("关闭安全模式下追加无成人卡的新页时不更换 revealed 引用且不触发额外重渲染", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    const revealedHistory: ReadonlySet<string>[] = [];

    const store: WallStore = {
      now: () => ({ cards: [], cursor: null, total: null, stacked: 0, error: null, openSet: null, palettes: null }),
      update: () => {},
    };

    function Harness({ cards }: { cards: BrowserCard[] }) {
      const scroller = useRef<HTMLDivElement>(null);
      const coreRef = useRef<MasonryWallHandle | null>({
        scroller: () => scroller.current,
        layout: () => null,
        layoutSnapshot: () => ({ boxes: new Map(), scrollTop: 0 }),
        prepareReflow: () => {},
        scheduleReflow: () => {},
        beginRestore: () => {},
        restoring: () => false,
        getAnchor: () => null,
        setAnchor: () => {},
        visibleItemId: () => null,
        previewDensity: () => {},
        selectAll: () => {},
        scrollToSection: () => {},
        prepareTrayOpen: () => {},
        prepareTrayClose: () => null,
      });
      const sealDrop = useRef(0);
      const releasePage = useRef(false);
      const { revealed, fxHost } = useSealRelease({
        safeMode: false,
        cards,
        store,
        coreRef,
        sealDrop,
        viewerOpen: false,
        releasePage,
      });
      revealedHistory.push(revealed);
      return (
        <div ref={scroller}>
          <div ref={fxHost} />
        </div>
      );
    }

    const first = [makeCard("a1", true), makeCard("g1", false)];
    const view = render(<Harness cards={first} />);
    act(() => {
      vi.runOnlyPendingTimers();
    });
    const settledAfterFirst = revealedHistory.at(-1)!;
    expect(settledAfterFirst.has("a1")).toBe(true);
    const rendersBeforeAppend = revealedHistory.length;

    // 追加一页全年龄卡片：不触发额外 setRevealed，不产生新 Set 引用。
    view.rerender(<Harness cards={[...first, makeCard("g2", false), makeCard("g3", false)]} />);
    act(() => {
      vi.runOnlyPendingTimers();
    });
    expect(revealedHistory).toHaveLength(rendersBeforeAppend + 1);
    expect(revealedHistory.at(-1)).toBe(settledAfterFirst);

    // 再追加含新成人卡的一页：更新为包含全部成人卡的新 Set。
    view.rerender(<Harness cards={[...first, makeCard("g2", false), makeCard("a2", true)]} />);
    act(() => {
      vi.runOnlyPendingTimers();
    });
    const settledAfterAdult = revealedHistory.at(-1)!;
    expect(settledAfterAdult).not.toBe(settledAfterFirst);
    expect(settledAfterAdult.has("a1")).toBe(true);
    expect(settledAfterAdult.has("a2")).toBe(true);
  });
});

it("40 个目标十帧都读实时位置，只取一次墙卡列表", () => {
  const root = document.createElement("div");
  const rect = new DOMRect(0, 0, 100, 100);
  root.getBoundingClientRect = () => rect;
  const ids = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const el = document.createElement("div");
    el.className = "card";
    el.dataset.id = el.dataset.wallItem = String(i);
    if (i % 2 && ids.size < 40) ids.add(String(i));
    el.getBoundingClientRect = () => rect;
    el.append(document.createElement("img"));
    root.append(el);
  }
  const baseline = () => {
    let sum = 0;
    for (let frame = 0; frame < 10; frame++)
      for (const id of ids) sum += findCardElement(root, id)!.getBoundingClientRect().width;
    return sum;
  };
  const indexed = () => {
    const batch = visibleTargets(root, ".card", "id", "img", ids);
    let sum = 0;
    for (let frame = 0; frame < 10; frame++) for (const item of batch) sum += item.target()!.width;
    return sum;
  };
  const scan = vi.spyOn(root, "querySelectorAll");
  expect(baseline()).toBe(40000);
  expect(scan).toHaveBeenCalledTimes(400);
  scan.mockClear();
  expect(indexed()).toBe(40000);
  expect(scan).toHaveBeenCalledTimes(1);
});
