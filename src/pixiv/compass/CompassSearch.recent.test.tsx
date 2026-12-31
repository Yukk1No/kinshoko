import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompassSearch, recentRowsShown } from "./CompassSearch";
import { recentSearches, rememberSearch } from "./searchHistory";
import type { SearchControls } from "./types";
import { HOLD_DELAY, SWEEP } from "./useHoldSweep";

function controls(over: Partial<SearchControls> = {}): SearchControls {
  return {
    open: true,
    text: "",
    kind: "works",
    onOpen: vi.fn(),
    onText: vi.fn(),
    onKind: vi.fn(),
    onSubmit: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
}

function seed() {
  rememberSearch({ word: "夕焼け 海", kind: "works" });
  rememberSearch({ word: "背景", kind: "works" });
  rememberSearch({ word: "青野", kind: "artists" });
}

const list = () => screen.queryByRole("listbox", { name: "最近搜索" });
const rows = () => within(list()!).getAllByRole("option");
const input = () => screen.getByRole("searchbox", { name: "搜索" });
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("订阅页搜索条的最近搜索", () => {
  it("框空着、有记录时在搜索条上方列出，最近的在上面；作品与画师一起列并标出类型", () => {
    seed();
    render(<CompassSearch search={controls()} compact={false} />);
    expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual([
      "青野，画师",
      "背景，作品",
      "夕焼け 海，作品",
    ]);
    expect(within(rows()[0]!).getByText("画师")).toBeTruthy();
  });

  it("没有记录就不弹；框里有字就收起", () => {
    const { rerender } = render(<CompassSearch search={controls()} compact={false} />);
    expect(list()).toBeNull();
    seed();
    rerender(<CompassSearch search={controls({ text: "a" })} compact={false} />);
    expect(list()).toBeNull();
    rerender(<CompassSearch search={controls()} compact={false} />);
    expect(list()).not.toBeNull();
  });

  it("点一条就按它记下的类型直接搜，不用先切换类型", () => {
    seed();
    const search = controls({ kind: "works" });
    render(<CompassSearch search={search} compact={false} />);
    fireEvent.click(rows()[0]!);
    expect(search.onKind).toHaveBeenCalledWith("artists");
    expect(search.onText).toHaveBeenCalledWith("青野");
    expect(search.onSubmit).toHaveBeenCalledWith({ kind: "artists", word: "青野" });
  });

  it("在列表上按下不让焦点离开搜索框（不然框空失焦会先收起搜索条）", () => {
    seed();
    render(<CompassSearch search={controls()} compact={false} />);
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    rows()[1]!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("↓ ↑ 在列表里移动，回车按选中的那条搜索", () => {
    seed();
    const search = controls();
    render(<CompassSearch search={search} compact={false} />);
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(input().getAttribute("aria-activedescendant")).toBe(rows()[1]!.id);
    expect(rows()[1]!.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(search.onSubmit).toHaveBeenCalledWith({ kind: "artists", word: "青野" });
  });

  it("点 × 删掉这一条，不先确认", () => {
    seed();
    vi.useFakeTimers();
    render(<CompassSearch search={controls()} compact={false} />);
    const remove = within(rows()[1]!).getByRole("button", { name: "删除“背景”" });
    fireEvent.pointerDown(remove, { button: 0 });
    advance(100);
    fireEvent.pointerUp(remove);
    expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual(["青野，画师", "夕焼け 海，作品"]);
  });

  it("按住 × 不放：逐条扩展到所有条目，按满松手清空全部，轻提示能撤销", () => {
    seed();
    vi.useFakeTimers();
    render(<CompassSearch search={controls()} compact={false} />);
    const remove = within(rows()[0]!).getByRole("button", { name: "删除“青野”" });
    fireEvent.pointerDown(remove, { button: 0 });
    advance(HOLD_DELAY);
    expect(rows().map((row) => row.hasAttribute("data-lit"))).toEqual([true, false, false]);
    advance(SWEEP / 2);
    expect(rows().map((row) => row.hasAttribute("data-lit"))).toEqual([true, true, false]);
    advance(SWEEP / 2);
    expect(rows().every((row) => row.hasAttribute("data-lit"))).toBe(true);
    fireEvent.pointerUp(remove);
    // 列表收起有退场动画，这里看存的记录。
    expect(recentSearches()).toEqual([]);
    expect(screen.getByText("已清空最近搜索")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(recentSearches().map((entry) => entry.word)).toEqual(["青野", "背景", "夕焼け 海"]);
    expect(rows()).toHaveLength(3);
  });

  it.each(["×", "Delete"])("长按 %s 清空失败时保留列表且不提示，重试成功后能撤销", (trigger) => {
    seed();
    const previous = recentSearches();
    vi.useFakeTimers();
    render(<CompassSearch search={controls()} compact={false} />);
    const removeItem = Storage.prototype.removeItem;
    const storage = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
      if (key === "kinshoko.pixiv.recentSearches") throw new Error("storage unavailable");
      removeItem.call(this, key);
    });
    if (trigger === "Delete") fireEvent.keyDown(input(), { key: "ArrowDown" });
    const hold = () => {
      const remove = within(rows()[0]!).getByRole("button", { name: "删除“青野”" });
      if (trigger === "Delete") fireEvent.keyDown(input(), { key: "Delete" });
      else fireEvent.pointerDown(remove, { button: 0 });
      advance(HOLD_DELAY + SWEEP);
      if (trigger === "Delete") fireEvent.keyUp(input(), { key: "Delete" });
      else fireEvent.pointerUp(remove);
    };

    hold();
    expect(recentSearches()).toEqual(previous);
    expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual([
      "青野，画师",
      "背景，作品",
      "夕焼け 海，作品",
    ]);
    expect(screen.queryByText("已清空最近搜索")).toBeNull();
    expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();

    storage.mockRestore();
    hold();
    expect(recentSearches()).toEqual([]);
    expect(screen.getByText("已清空最近搜索")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(recentSearches()).toEqual(previous);
    expect(rows()).toHaveLength(previous.length);
  });

  it("按住到一半松手就取消，一条都不删", () => {
    seed();
    vi.useFakeTimers();
    render(<CompassSearch search={controls()} compact={false} />);
    const remove = within(rows()[2]!).getByRole("button", { name: "删除“夕焼け 海”" });
    fireEvent.pointerDown(remove, { button: 0 });
    advance(HOLD_DELAY + SWEEP / 2);
    fireEvent.pointerUp(remove);
    expect(rows()).toHaveLength(3);
    expect(rows().some((row) => row.hasAttribute("data-lit"))).toBe(false);
  });

  it("按住时指针拖开就取消", () => {
    seed();
    vi.useFakeTimers();
    render(<CompassSearch search={controls()} compact={false} />);
    const remove = within(rows()[0]!).getByRole("button", { name: "删除“青野”" });
    fireEvent.pointerDown(remove, { button: 0, clientX: 10, clientY: 10 });
    advance(HOLD_DELAY + SWEEP + 10);
    fireEvent.pointerMove(remove, { clientX: 10, clientY: 14 });
    expect(rows().every((row) => row.hasAttribute("data-lit"))).toBe(true);
    fireEvent.pointerMove(remove, { clientX: 40, clientY: 10 });
    fireEvent.pointerUp(remove);
    expect(rows()).toHaveLength(3);
  });

  it("键盘：选中一条按 Delete 删掉它；按住 Delete 不放清空全部，中途松开取消", () => {
    seed();
    vi.useFakeTimers();
    render(<CompassSearch search={controls()} compact={false} />);
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Delete" });
    fireEvent.keyUp(input(), { key: "Delete" });
    expect(rows().map((row) => row.getAttribute("aria-label"))).toEqual(["背景，作品", "夕焼け 海，作品"]);

    fireEvent.keyDown(input(), { key: "Delete" });
    advance(HOLD_DELAY);
    fireEvent.keyDown(input(), { key: "Delete", repeat: true });
    advance(SWEEP / 2);
    fireEvent.keyUp(input(), { key: "Delete" });
    expect(rows()).toHaveLength(2);

    fireEvent.keyDown(input(), { key: "Delete" });
    advance(HOLD_DELAY + SWEEP + 10);
    fireEvent.keyUp(input(), { key: "Delete" });
    expect(recentSearches()).toEqual([]);
    expect(screen.getByText("已清空最近搜索")).toBeTruthy();
  });

  it("按住 Delete 时焦点离开搜索框（比如按 Tab）就取消，不再扩展", () => {
    seed();
    vi.useFakeTimers();
    render(<CompassSearch search={controls()} compact={false} />);
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Delete" });
    advance(HOLD_DELAY + SWEEP / 2);
    expect(rows().some((row) => row.hasAttribute("data-lit"))).toBe(true);
    fireEvent.blur(input(), { relatedTarget: screen.getByRole("button", { name: "关闭搜索" }) });
    advance(SWEEP);
    expect(rows().some((row) => row.hasAttribute("data-lit"))).toBe(false);
    expect(rows()).toHaveLength(3);
  });

  it("存着的都列出来，一次露出几条：常规 6、紧凑 4、上方放不下时再少，其余滚动；按住清空的是全部", () => {
    for (let i = 0; i < 10; i++) rememberSearch({ word: `词${i}`, kind: "works" });
    vi.useFakeTimers();
    const { rerender } = render(<CompassSearch search={controls()} compact={false} />);
    expect(rows()).toHaveLength(10);
    expect(list()!.style.getPropertyValue("--pw-recent-rows")).toBe("6");
    rerender(<CompassSearch search={controls()} compact />);
    expect(list()!.style.getPropertyValue("--pw-recent-rows")).toBe("4");
    const remove = within(rows()[0]!).getByRole("button", { name: "删除“词9”" });
    fireEvent.pointerDown(remove, { button: 0 });
    advance(HOLD_DELAY + SWEEP + 10);
    expect(rows().every((row) => row.hasAttribute("data-lit"))).toBe(true);
    fireEvent.pointerUp(remove);
    expect(recentSearches()).toEqual([]);
    expect(recentRowsShown(false, 100)).toBe(2);
    expect(recentRowsShown(true, 10)).toBe(1);
  });
});
