import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { createBackendMirror } from "./backendMirror";
import { useBackendMirrors } from "./useBackendMirror";

// 一组键的镜像（#956 订阅墙按页读已收账本）：键增减时只读新来的键，留下的键不重读；走掉的键退订。

afterEach(cleanup);

function counting() {
  const reads: string[] = [];
  const mirror = createBackendMirror<string, string>({
    read: async (key) => {
      reads.push(key);
      return `v:${key}`;
    },
  });
  return { mirror, reads };
}

it("加一个键只读这个键，快照与键一一对应", async () => {
  const { mirror, reads } = counting();
  const { result, rerender } = renderHook(({ keys }) => useBackendMirrors(mirror, keys), {
    initialProps: { keys: ["a"] as readonly string[] },
  });
  await waitFor(() => expect(result.current[0]?.value).toBe("v:a"));
  rerender({ keys: ["a", "b"] });
  await waitFor(() => expect(result.current.map((s) => s.value)).toEqual(["v:a", "v:b"]));
  expect(reads).toEqual(["a", "b"]);
});

it("没有变化时返回同一个数组；去掉的键退订，再加回来重新读", async () => {
  const { mirror, reads } = counting();
  const { result, rerender } = renderHook(({ keys }) => useBackendMirrors(mirror, keys), {
    initialProps: { keys: ["a", "b"] as readonly string[] },
  });
  await waitFor(() => expect(result.current.every((s) => s.value !== null)).toBe(true));
  const before = result.current;
  rerender({ keys: ["a", "b"] });
  expect(result.current).toBe(before);
  rerender({ keys: ["a"] });
  await act(async () => {});
  rerender({ keys: ["a", "b"] });
  await waitFor(() => expect(result.current[1]?.value).toBe("v:b"));
  expect(reads).toEqual(["a", "b", "b"]);
});

it("卸载时全部退订", async () => {
  const { mirror } = counting();
  const { result, unmount } = renderHook(() => useBackendMirrors(mirror, ["a"]));
  await waitFor(() => expect(result.current[0]?.value).toBe("v:a"));
  unmount();
  expect(mirror.snapshot("a").value).toBeNull();
});

it("keeps duplicate slots in order and leaves the previous snapshot intact on accept", async () => {
  const { mirror, reads } = counting();
  const { result, rerender } = renderHook((keys) => useBackendMirrors(mirror, keys), {
    initialProps: ["a", "b", "a"],
  });
  await waitFor(() => expect(result.current.every((s) => s.value !== null)).toBe(true));
  const before = result.current;
  rerender(["b", "a", "a"]);
  expect(result.current).toEqual([before[1], before[0], before[0]]);
  act(() => mirror.accept("a", "written"));
  expect(result.current[0]).toBe(before[1]);
  expect(result.current[1]).toBe(result.current[2]);
  expect(result.current[2].value).toBe("written");
  expect(before[0].value).toBe("v:a");
  expect(reads).toEqual(["a", "b"]);
});

it("keeps selected slots stable across refreshes and unrelated writes", async () => {
  const mirror = createBackendMirror<string, { id: string; revision: number }>({
    read: async (id) => ({ id, revision: 0 }),
  });
  let renders = 0;
  const { result, rerender } = renderHook(() => {
    renders++;
    return useBackendMirrors(mirror, ["a", "b", "a"], (s) => s.value?.id);
  });
  await waitFor(() => expect(mirror.snapshot("b").refreshing).toBe(false));
  const before = result.current;
  const count = renders;
  const snapshot = mirror.snapshot("a");
  act(() => mirror.accept("a", snapshot.value!));
  expect(mirror.snapshot("a")).toBe(snapshot);
  act(() => mirror.accept("a", { id: "a", revision: 1 }));
  await act(async () => mirror.invalidate("b"));
  expect(renders).toBe(count);
  rerender();
  expect(result.current).toBe(before);
  act(() => mirror.accept("a", { id: "c", revision: 2 }));
  expect(result.current).toEqual(["c", "b", "c"]);
  expect(before).toEqual(["a", "b", "a"]);
});
