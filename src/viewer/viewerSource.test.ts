import { describe, expect, it } from "vitest";
import { initialSource, type SourceEvent, type SourceState, stepSource } from "./viewerSource";

const FULL = "http://thumb.localhost/L1/a/full";
const FIT = "http://thumb.localhost/L1/a/fit-1500";

/** 卡片 A 的一份“已经发生过一些事”的状态，用来确认别的图的事件不碰它。 */
const busy = (): SourceState => ({
  key: "L1/a",
  loaded: FIT,
  derived: { src: FIT, ready: true },
  failed: FULL,
  retry: 2,
  requestedPx: 1500,
});

describe("viewerSource", () => {
  it("刚打开的图什么都还没读，按给定宽度请求", () => {
    expect(initialSource("L1/a", 2400)).toEqual({
      key: "L1/a",
      loaded: null,
      derived: null,
      failed: null,
      retry: 0,
      requestedPx: 2400,
    });
  });

  it.each<SourceEvent>([
    { kind: "decoded", key: "L1/b", src: FULL, original: true },
    { kind: "failed", key: "L1/b", src: FIT },
    { kind: "standInLoaded", key: "L1/b", src: FIT },
    { kind: "retried", key: "L1/b" },
    { kind: "requested", key: "L1/b", px: 800 },
  ])("别的图迟到的 $kind 原样返回当前图的状态", (event) => {
    const state = busy();
    expect(stepSource(state, event)).toBe(state);
  });

  it("解码完原图只换上它，派生图替身留着上一张", () => {
    const state = { ...initialSource("L1/a", 2400), derived: { src: FIT, ready: true } };
    expect(stepSource(state, { kind: "decoded", key: "L1/a", src: FULL, original: true })).toEqual({
      ...state,
      loaded: FULL,
    });
  });

  it("解码完缩小派生图同时记成派生图替身，替身元素还没读完", () => {
    const state = { ...initialSource("L1/a", 1500), loaded: FULL };
    expect(stepSource(state, { kind: "decoded", key: "L1/a", src: FIT, original: false })).toEqual({
      ...state,
      loaded: FIT,
      derived: { src: FIT, ready: false },
    });
  });

  it("替身元素读完时只在地址相符时置为能顶上", () => {
    const state = { ...initialSource("L1/a", 1500), derived: { src: FIT, ready: false } };
    expect(stepSource(state, { kind: "standInLoaded", key: "L1/a", src: FIT }).derived).toEqual({
      src: FIT,
      ready: true,
    });
    expect(stepSource(state, { kind: "standInLoaded", key: "L1/a", src: FULL })).toBe(state);
    const none = initialSource("L1/a", 1500);
    expect(stepSource(none, { kind: "standInLoaded", key: "L1/a", src: FIT })).toBe(none);
  });

  it("读取失败记下失败的地址", () => {
    const state = initialSource("L1/a", 1500);
    const failed = stepSource(state, { kind: "failed", key: "L1/a", src: FIT });
    expect(failed).toEqual({ ...state, failed: FIT });
    expect(stepSource(failed, { kind: "failed", key: "L1/a", src: FIT })).toBe(failed);
  });

  it("每按一次重试，次数加一", () => {
    const once = stepSource(initialSource("L1/a", 1500), { kind: "retried", key: "L1/a" });
    expect(once.retry).toBe(1);
    expect(stepSource(once, { kind: "retried", key: "L1/a" }).retry).toBe(2);
  });

  it("缩放中请求新的宽度；宽度没变时原样返回", () => {
    const state = initialSource("L1/a", 1500);
    expect(stepSource(state, { kind: "requested", key: "L1/a", px: 900 }).requestedPx).toBe(900);
    expect(stepSource(state, { kind: "requested", key: "L1/a", px: 1500 })).toBe(state);
  });
});

it("clears the error when a previously failed source decodes on a later visit", () => {
  const state = busy();
  const recovered = stepSource(state, { kind: "decoded", key: state.key, src: FULL, original: true });
  expect(recovered.failed).toBeNull();
  expect(recovered.loaded).toBe(FULL);
});
