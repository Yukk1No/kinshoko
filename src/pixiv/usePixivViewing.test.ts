import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { work } from "./PixivCollect.fixtures";
import { usePixivViewing } from "./usePixivViewing";

// 查看器翻到已读到的末尾附近时要下一页作品（#735）。读来的一页可能没有可看的（安全模式滤掉、重复），
// 这时仍在末尾附近，要接着要，不能停在最后一张、“下一张”按不动。

const props = (sections: { key: string; works: ReturnType<typeof work>[] }[], onNearEnd: () => void) => ({
  sections,
  active: true,
  onNearEnd,
  select: () => {},
});

describe("查看器的翻页顺序要下一页作品", () => {
  it("读来的一页没有可看的作品时，仍在末尾附近就接着要", () => {
    const onNearEnd = vi.fn();
    const first = [{ key: "following", works: [work("1")] }];
    const { result, rerender } = renderHook((p) => usePixivViewing(p), { initialProps: props(first, onNearEnd) });
    act(() => result.current.open("following:1"));
    expect(onNearEnd).toHaveBeenCalledTimes(1);
    // 读来的作品全被滤掉：可看的还是那一件，但这一段换了一份。
    rerender(props([{ key: "following", works: [work("1")] }], onNearEnd));
    expect(onNearEnd).toHaveBeenCalledTimes(2);
  });

  it("在已读到的最后一张还往后翻，也要下一页作品", () => {
    const onNearEnd = vi.fn();
    const sections = [{ key: "following", works: [work("1")] }];
    const { result } = renderHook((p) => usePixivViewing(p), { initialProps: props(sections, onNearEnd) });
    act(() => result.current.open("following:1"));
    onNearEnd.mockClear();
    act(() => result.current.step(1));
    expect(onNearEnd).toHaveBeenCalledTimes(1);
    expect(result.current.position).toEqual({ index: 0, total: 1 });
    act(() => result.current.step(-1));
    expect(onNearEnd).toHaveBeenCalledTimes(1);
  });
});

it("同代相邻步进不扫前缀，跨段同作重排按段定位，详情取首次匹配", () => {
  const item = work("x");
  const sections = [
    { key: "a", works: [item, work("y")] },
    { key: "b", works: [item] },
  ];
  const { result, rerender } = renderHook((p) => usePixivViewing(p), { initialProps: props(sections, vi.fn()) });
  act(() => result.current.open("a:y"));
  const scan = vi.spyOn(Array.prototype, "findIndex");
  act(() => result.current.step(1));
  const scans = scan.mock.instances.filter((list) => Array.isArray(list) && list[0]?.hostId === "a:x");
  scan.mockRestore();
  expect(scans).toHaveLength(0);
  expect(result.current.current?.hostId).toBe("b:x");
  rerender(props([...sections].reverse(), vi.fn()));
  expect(result.current.position?.index).toBe(0);
  act(() => result.current.openWork(item));
  expect(result.current.current?.hostId).toBe("b:x");
});

it("expands pages only while viewing and opens the first section containing the requested page", () => {
  const short = work("x");
  const long = work("x", { pages: [...short.pages, ...short.pages], pageCount: 2 });
  const other = work("y");
  const readPages = vi.fn(() => other.pages);
  const unrelated = {
    ...other,
    get pages() {
      return readPages();
    },
  };
  const sections = [
    { key: "a", works: [short] },
    { key: "b", works: [long, unrelated] },
  ];
  const initialProps = props(sections, vi.fn());
  const { result, rerender } = renderHook(usePixivViewing, { initialProps });
  rerender({ ...initialProps, sections: [...sections] });
  expect(readPages).not.toHaveBeenCalled();
  act(() => result.current.openWork(short, 1));
  expect(result.current.current?.hostId).toBe("b:x");
  expect(result.current.position).toEqual({ index: 2, total: 4 });
  act(() => result.current.step(-1));
  expect(readPages).toHaveBeenCalledTimes(1);
  act(() => result.current.close());
  rerender(initialProps);
  expect(readPages).toHaveBeenCalledTimes(1);
  act(() => result.current.open("b:x"));
  rerender({ ...initialProps, active: false });
  expect(result.current.current).toBeNull();
  rerender(initialProps);
  expect(readPages).toHaveBeenCalledTimes(2);
});
