import { cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, expect, it } from "vitest";
import { type BackendMirror, createBackendMirror } from "./backendMirror";
import { useBackendMirror } from "./useBackendMirror";

// 重读信号：上层的计数（词表代次、reloadKey、视角）变了而键没变时，镜像自己重读这一键，组件不再手写前后比较。

afterEach(cleanup);

function counting() {
  const reads: string[] = [];
  const mirror = createBackendMirror<string, string>({
    read: async (key) => {
      reads.push(key);
      return `v${reads.length}:${key}`;
    },
  });
  return { mirror, reads };
}

type Props = { mirrorKey: string; signal: number; enabled?: boolean };

function reader(mirror: BackendMirror<string, string>) {
  return renderHook(
    ({ mirrorKey, signal, enabled = true }: Props) => useBackendMirror(mirror, mirrorKey, enabled, [signal]),
    { initialProps: { mirrorKey: "a", signal: 0 } as Props },
  );
}

it("信号变了、键没变：重读这一键；信号不变的重渲染不读", async () => {
  const { mirror, reads } = counting();
  const view = reader(mirror);
  await waitFor(() => expect(view.result.current.value).toBe("v1:a"));
  view.rerender({ mirrorKey: "a", signal: 0 });
  view.rerender({ mirrorKey: "a", signal: 1 });
  await waitFor(() => expect(view.result.current.value).toBe("v2:a"));
  view.rerender({ mirrorKey: "a", signal: 1 });
  await waitFor(() => expect(view.result.current.refreshing).toBe(false));
  expect(reads).toEqual(["a", "a"]);
});

it("键与信号一起变：只由新键的订阅读一次", async () => {
  const { mirror, reads } = counting();
  const view = reader(mirror);
  await waitFor(() => expect(view.result.current.value).toBe("v1:a"));
  view.rerender({ mirrorKey: "b", signal: 1 });
  await waitFor(() => expect(view.result.current.value).toBe("v2:b"));
  expect(reads).toEqual(["a", "b"]);
});

it("上次或这次没启用：信号变化不另外重读", async () => {
  const { mirror, reads } = counting();
  // 另一个订阅者一直拿着这一键：这里重读会多发一次读取。
  const holder = renderHook(() => useBackendMirror(mirror, "a"));
  await waitFor(() => expect(holder.result.current.value).toBe("v1:a"));
  const view = renderHook(
    ({ mirrorKey, signal, enabled = true }: Props) => useBackendMirror(mirror, mirrorKey, enabled, [signal]),
    { initialProps: { mirrorKey: "a", signal: 0, enabled: false } as Props },
  );
  view.rerender({ mirrorKey: "a", signal: 1, enabled: true });
  view.rerender({ mirrorKey: "a", signal: 2, enabled: false });
  view.rerender({ mirrorKey: "a", signal: 3, enabled: true });
  await waitFor(() => expect(view.result.current.value).toBe("v1:a"));
  expect(reads).toEqual(["a"]);
});

it("信号在渲染里推进时，同一次提交里就已开始重读，不先画出一帧旧内容（#183）", async () => {
  const { mirror } = counting();
  const committed: { signal: number; refreshing: boolean }[] = [];
  function Reader({ signal }: { signal: number }) {
    useBackendMirror(mirror, "a", true, [signal]);
    return null;
  }
  // 父组件的 layout effect 排在子组件之后、绘制之前：这时镜像应当已经在重读。
  function Probe({ signal }: { signal: number }) {
    useLayoutEffect(() => {
      committed.push({ signal, refreshing: mirror.snapshot("a").refreshing });
    });
    return <Reader signal={signal} />;
  }
  const view = render(<Probe signal={0} />);
  await waitFor(() => expect(mirror.snapshot("a").value).toBe("v1:a"));
  view.rerender(<Probe signal={1} />);
  expect(committed.at(-1)).toEqual({ signal: 1, refreshing: true });
  await waitFor(() => expect(mirror.snapshot("a").value).toBe("v2:a"));
});
