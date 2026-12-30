import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SearchInput } from "../bindings/SearchInput";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { editSharedApprox } from "../ipc";
import { fakeBackend } from "../test/backend";
import { useSearchState, useSearchTree as useTree } from "./useSearchTree";

afterEach(cleanup);

const input: SearchInput = {
  conditions: [{ any: [{ kind: "text", text: "蓝", dismissed: [] }], negate: false }],
  exact: false,
};

/** 条件与条件树的状态平时由图片页外面拿着。 */
const useSearchTree = (props: Omit<Parameters<typeof useTree>[0], "state">) =>
  useTree({ ...props, state: useSearchState(props.safe) });

const hookProps = {
  safe: false,
  status: null,
  vocabulary: 0,
  onError: () => {},
  setReloadKey: () => {},
  invalidate: () => {},
};

it("changeSearch 改查找条件，并恰好通知一次条件变了", () => {
  const invalidate = vi.fn();
  const { result } = renderHook(() =>
    useSearchTree({
      ...hookProps,
      invalidate,
    }),
  );
  act(() => result.current.changeSearch({ conditions: [], exact: true }));
  expect(result.current.search.exact).toBe(true);
  expect(invalidate).toHaveBeenCalledTimes(1);
  expect(invalidate).toHaveBeenCalledWith({ kind: "conditionsChanged" });
});

it("workspace_resolve 遇到游标过期时重试，成功后交付条件树", async () => {
  let calls = 0;
  const fresh: ConditionTree = { conditions: [] };
  fakeBackend.typed({
    workspace_resolve: () => {
      calls++;
      if (calls === 1) return Promise.reject({ code: "cursorExpired" });
      return fresh;
    },
  });
  const { result } = renderHook(() => useSearchTree(hookProps));
  act(() => result.current.changeSearch(input));

  await waitFor(() => expect(result.current.tree).toBe(fresh));
  expect(calls).toBe(2);
});

it("词表主题只重读一次，读完前显示旧树但不给返回保存", async () => {
  const prior: ConditionTree = { conditions: [] };
  const fresh: ConditionTree = { conditions: [] };
  let finish!: (tree: ConditionTree) => void;
  const pending = new Promise<ConditionTree>((resolve) => {
    finish = resolve;
  });
  const app = fakeBackend.typed({ workspace_resolve: prior });
  const setReloadKey = vi.fn();
  const view = renderHook(({ vocabulary }) => useSearchTree({ ...hookProps, vocabulary, setReloadKey }), {
    initialProps: { vocabulary: 0 },
  });
  act(() => view.result.current.changeSearch(input));
  await waitFor(() => expect(view.result.current.keep.hold()).not.toBeNull());
  app.on("workspace_resolve", () => pending);

  await act(() => emit("state-changed", { topics: ["library-images"] }));
  expect(app.calls("workspace_resolve")).toHaveLength(1);
  await act(() => emit("state-changed", { topics: ["vocabulary"] }));
  await waitFor(() => expect(app.calls("workspace_resolve")).toHaveLength(2));
  await act(() => emit("library-event", { kind: "vocabularyChanged", libraryId: "L1", revision: 2 }));
  view.rerender({ vocabulary: 1 });
  expect(app.calls("workspace_resolve")).toHaveLength(2);
  expect(view.result.current.tree).toBe(prior);
  expect(view.result.current.keep.hold()).toBeNull();

  await act(() => finish(fresh));
  expect(view.result.current.tree).toBe(fresh);
  expect(view.result.current.keep.hold()).not.toBeNull();
  expect(setReloadKey).toHaveBeenCalledTimes(1);
});

it("词表重读时先发的旧解析迟到，不覆盖新解析", async () => {
  const pending: Array<(value: ConditionTree) => void> = [];
  fakeBackend.typed({
    workspace_resolve: () =>
      new Promise<ConditionTree>((resolve) => {
        pending.push(resolve);
      }),
  });
  const view = renderHook(() => useSearchTree(hookProps));
  act(() => view.result.current.changeSearch(input));
  await waitFor(() => expect(pending).toHaveLength(1));

  await act(() => emit("state-changed", { topics: ["vocabulary"] }));
  await waitFor(() => expect(pending).toHaveLength(2));
  const oldTree: ConditionTree = { conditions: [] };
  const newTree: ConditionTree = { conditions: [] };
  await act(async () => pending[1](newTree));
  await waitFor(() => expect(view.result.current.tree).toBe(newTree));

  await act(async () => pending[0](oldTree));
  expect(view.result.current.tree).toBe(newTree);
});

it("词表换代后新解析失败，不能再为返回保留旧树", async () => {
  const prior: ConditionTree = { conditions: [] };
  const onError = vi.fn();
  const app = fakeBackend.typed({ workspace_resolve: prior });
  const view = renderHook(() => useSearchTree({ ...hookProps, onError }));
  act(() => view.result.current.changeSearch(input));
  await waitFor(() => expect(view.result.current.keep.hold()).not.toBeNull());
  app.on("workspace_resolve", () => Promise.reject({ code: "message", message: "Resolution failed" }));
  await act(() => emit("state-changed", { topics: ["vocabulary"] }));
  await waitFor(() => expect(onError).toHaveBeenCalledOnce());
  expect(view.result.current.tree).toBe(prior);
  expect(view.result.current.keep.hold()).toBeNull();
});

it("共享近似写入后重读正在使用的条件树", async () => {
  const prior: ConditionTree = { conditions: [] };
  const fresh: ConditionTree = { conditions: [] };
  const app = fakeBackend.typed({ workspace_resolve: prior, edit_shared_approx: null });
  const { result } = renderHook(() => useSearchTree(hookProps));
  act(() => result.current.changeSearch(input));
  await waitFor(() => expect(result.current.tree).toBe(prior));
  app.on("workspace_resolve", fresh);

  await act(() => editSharedApprox({ kind: "remove", a: "A", b: "B" }, false));
  await waitFor(() => expect(result.current.tree).toBe(fresh));
  expect(app.calls("workspace_resolve")).toHaveLength(2);
});

it("可用资料库变化时重读条件树，单独推进工作区修订时不重读", async () => {
  const prior: ConditionTree = { conditions: [] };
  const fresh: ConditionTree = { conditions: [] };
  const library = { id: "L1", name: "First", root: "C:/first" };
  const status: WorkspaceStatus = { revision: "r1", libraries: [{ library, unavailable: null }] };
  const app = fakeBackend.typed({ workspace_resolve: prior });
  const view = renderHook(({ status }) => useSearchTree({ ...hookProps, status }), { initialProps: { status } });
  act(() => view.result.current.changeSearch(input));
  await waitFor(() => expect(view.result.current.tree).toBe(prior));
  app.on("workspace_resolve", fresh);

  view.rerender({ status: { ...status, revision: "r2" } });
  expect(app.calls("workspace_resolve")).toHaveLength(1);

  view.rerender({
    status: {
      revision: "r3",
      libraries: [...status.libraries, { library: { id: "L2", name: "Second", root: "C:/second" }, unavailable: null }],
    },
  });
  await waitFor(() => expect(view.result.current.tree).toBe(fresh));
  expect(app.calls("workspace_resolve")).toHaveLength(2);
});

it("安全模式切换后，旧视角的树只留在旧视角标记下；新解析到达才换标记", async () => {
  const pending: Array<(value: ConditionTree) => void> = [];
  fakeBackend.typed({
    workspace_resolve: () =>
      new Promise<ConditionTree>((resolve) => {
        pending.push(resolve);
      }),
  });
  const view = renderHook(
    ({ safe }) =>
      useSearchTree({
        ...hookProps,
        safe,
      }),
    { initialProps: { safe: false } },
  );
  act(() => view.result.current.changeSearch(input));
  await waitFor(() => expect(pending).toHaveLength(1));
  const oldTree: ConditionTree = { conditions: [] };
  await act(async () => pending[0](oldTree));
  await waitFor(() => expect(view.result.current.tree).toBe(oldTree));
  expect(view.result.current.treeSafe).toBe(false);

  view.rerender({ safe: true });
  await waitFor(() => expect(pending).toHaveLength(2));
  expect(view.result.current.tree).toBe(oldTree);
  expect(view.result.current.treeSafe).toBe(false);
  const newTree: ConditionTree = { conditions: [] };
  await act(async () => pending[1](newTree));
  await waitFor(() => expect(view.result.current.tree).toBe(newTree));
  expect(view.result.current.treeSafe).toBe(true);
});

it("恢复快照时一起恢复树的安全视角和归属键", async () => {
  const prior: ConditionTree = { conditions: [] };
  const fresh: ConditionTree = { conditions: [] };
  const app = fakeBackend.typed({ workspace_resolve: prior });
  const view = renderHook((safe) => useSearchTree({ ...hookProps, safe }), { initialProps: false });
  act(() => view.result.current.changeSearch(input));
  await waitFor(() => expect(view.result.current.tree).toBe(prior));
  const restore = view.result.current.keep.hold();
  expect(restore).not.toBeNull();
  app.on("workspace_resolve", () => fresh);
  view.rerender(true);
  await waitFor(() => expect(view.result.current.tree).toBe(fresh));
  act(() => restore?.());
  expect(view.result.current.tree).toBe(prior);
  expect(view.result.current.keep.current).toBe(false);
  expect(view.result.current.treeSafe).toBe(false);
});
