import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { useLayoutEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { safeModeMirror } from "../state/settings";
import { fakeBackend } from "../test/backend";
import { useSettingsLens } from "./useSettingsLens";

// 设置页的查看视角：标签分组与个人近似对应表共用这一份“安全模式视角 + 修订”。

afterEach(cleanup);

type Seen = { safe: boolean | null; revision: string | null; generation: number };

/** 只记提交了的渲染：渲染阶段推进代次时，被丢弃的那一遍不算画出来。 */
function committed(onError: (error: unknown) => void) {
  const seen: Seen[] = [];
  const view = renderHook(
    ({ report }) => {
      const lens = useSettingsLens(report);
      useLayoutEffect(() => {
        seen.push({ safe: lens.safe, revision: lens.revision, generation: lens.generation });
      });
      return lens;
    },
    { initialProps: { report: onError } },
  );
  return { view, seen };
}

it("视角或修订一变，提交出来的那一帧代次已经前进（#183）", async () => {
  fakeBackend.typed({ workspace_status: { revision: "R1", libraries: [] } });
  const { view, seen } = committed(vi.fn());
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  const start = view.result.current.generation;

  await act(async () => {
    await emit("safe-mode-setting", false);
  });
  await waitFor(() => expect(view.result.current.safe).toBe(false));
  await act(async () => {
    await emit("workspace-changed", { revision: "R2", libraries: [] });
  });
  await waitFor(() => expect(view.result.current.revision).toBe("R2"));

  expect(view.result.current.generation).toBeGreaterThanOrEqual(start + 2);
  // 每一帧里视角或修订与上一帧不同，代次也与上一帧不同：没有一帧带着新视角却还是旧代次。
  for (let i = 1; i < seen.length; i++) {
    const [before, now] = [seen[i - 1], seen[i]];
    const lensMoved = before.safe !== null && now.safe !== before.safe;
    const revisionMoved = now.revision !== null && now.revision !== before.revision;
    if (lensMoved || revisionMoved) expect(now.generation).not.toBe(before.generation);
  }
});

it("工作区状态读取失败只报一次，换了报告函数也不重报；仍按失败算基线就绪", async () => {
  const fake = fakeBackend.typed({});
  fake.on("workspace_status", () => {
    throw { code: "io" };
  });
  const first = vi.fn();
  const { view } = committed(first);
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  expect(first).toHaveBeenCalledTimes(1);
  const second = vi.fn();
  view.rerender({ report: second });
  await act(async () => {});
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
});

it("开关来回切换和同值范围推送都推进代次，同值校准不重置代次", async () => {
  fakeBackend.typed({ safe_mode: true });
  const { view } = committed(vi.fn());
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  const start = view.result.current;
  await act(async () => {
    await emit("safe-mode-setting", false);
    await emit("safe-mode-setting", true);
  });
  expect(view.result.current.safe).toBe(true);
  expect(view.result.current.generation).toBeGreaterThan(start.generation);
  const roundTrip = view.result.current.safeGeneration;
  await act(async () => {
    await emit("safe-mode-setting", true);
  });
  const confirmed = view.result.current.safeGeneration;
  expect(confirmed).toBeGreaterThan(roundTrip);
  await act(async () => safeModeMirror.invalidate());
  expect(view.result.current.safeGeneration).toBe(confirmed);
});
