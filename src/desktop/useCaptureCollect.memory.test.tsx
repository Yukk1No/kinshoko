import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CaptureCollectReceipt } from "../bindings/CaptureCollectReceipt";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import type { CaptureMoveReceipt } from "../bindings/CaptureMoveReceipt";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { SaveMemory } from "../bindings/SaveMemory";
import { SaveDestinationProvider, useSaveDestination } from "../library/SaveDestination";
import { fakeBackend } from "../test/backend";
import { pickOption } from "../test/picker";
import { pushStateChanged } from "../test/stateChanged";
import { useCaptureCollect } from "./useCaptureCollect";

const libA = { id: "A", name: "配色", root: "D:/A" };
const libB = { id: "B", name: "人物参考", root: "D:/B" };
const libC = { id: "C", name: "场景素材", root: "D:/C" };
const registrations = [libA, libB, libC].map((library) => ({ library, unavailable: null }));

const directories = {
  status: { revision: "r1", libraries: registrations },
  registrationOrder: [libA.id, libB.id, libC.id],
  providers: registrations.map((registration) => ({
    registration,
    sidebar: {
      all: 0,
      trash: 0,
      folders: [{ id: `f-${registration.library.id}`, name: "目录", count: 0, children: [] }],
    },
    unassigned: 0,
    descendants: {},
  })),
};

const sampleEntries: CaptureEntry[] = [
  {
    id: "s1",
    width: 1600,
    height: 900,
    createdAt: new Date(2026, 9, 10, 14, 30).getTime(),
    pinned: false,
    collected: [],
    collectionState: "uncollected",
  },
  {
    id: "s2",
    width: 1200,
    height: 800,
    createdAt: new Date(2026, 9, 10, 14, 35).getTime(),
    pinned: false,
    collected: [],
    collectionState: "uncollected",
  },
];

const emptyMemory = (overrides: Partial<SaveMemory> = {}): SaveMemory => ({
  importDestination: { libraryId: "A", folderId: null },
  newLibraryParent: "D:/libs",
  pixivDestination: { libraryId: "A", folderId: "f-A" },
  subscriptionDestination: { libraryId: "B", folderId: null },
  captureDestination: { libraryId: "B", folderId: null },
  ...overrides,
});

const collectReceipt = (
  captureId: string,
  destination: SaveDestination,
  memory: SaveMemory | null,
  requestId = "r",
): CaptureCollectReceipt => ({
  requestId,
  destination,
  placeLabelParts: { library: destination.libraryId, folders: [] },
  items: [
    {
      status: "imported",
      captureId,
      reference: { libraryId: destination.libraryId, imageId: `img-${captureId}` },
      placementId: `place-${captureId}`,
      folders: [],
    },
  ],
  warnings: [],
  memory,
  privateSummary: false,
});

const moveReceipt = (destination: SaveDestination, memory: SaveMemory | null, requestId = "m"): CaptureMoveReceipt => ({
  status: "moved",
  requestId,
  actualDestination: destination,
  reference: null,
  warnings: [],
  memory,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type HarnessApi = {
  saving: () => ReturnType<typeof useSaveDestination>;
  collect: (ids: string[]) => Promise<void>;
  collectTo: (ids: string[]) => void;
};

function Harness({ label, apiRef }: { label: string; apiRef: { current: HarnessApi | null } }) {
  const saving = useSaveDestination();
  const collecting = useCaptureCollect(sampleEntries);
  apiRef.current = {
    saving: () => saving,
    collect: (ids) => collecting.collect(ids),
    collectTo: (ids) => collecting.collectTo(ids),
  };
  return <div data-testid={label}>{collecting.dialogs}</div>;
}

const toastAction = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".k-toast-action")].find((button) => button.textContent === label)!;

describe("useCaptureCollect 保存位置记忆同步", () => {
  it("收藏到回执延迟期间改了导入和 pixiv 目标，旧回执到达后只更新截图目标、不覆盖其他入口", async () => {
    let backendMemory = emptyMemory();
    const pendingCollect = deferred<CaptureCollectReceipt>();
    const backend = fakeBackend.typed({
      workspace_directories: directories,
      save_memory: () => ({ ...backendMemory }),
      remember_import_destination: ({ destination }) => {
        backendMemory = { ...backendMemory, importDestination: destination };
        return null;
      },
      remember_pixiv_destination: ({ destination }) => {
        backendMemory = { ...backendMemory, pixivDestination: destination };
        return null;
      },
      collect_captures: () => pendingCollect.promise,
    });

    const apiRef: { current: HarnessApi | null } = { current: null };
    render(
      <SaveDestinationProvider safe={false}>
        <Harness label="main" apiRef={apiRef} />
      </SaveDestinationProvider>,
    );

    await waitFor(() => expect(apiRef.current?.saving().ready).toBe(true));
    await waitFor(() =>
      expect(apiRef.current?.saving().memory.importDestination).toEqual({ libraryId: "A", folderId: null }),
    );
    expect(backend.calls("save_memory")).toHaveLength(1);

    // 打开“收藏截图”对话框并改选目标为 C / 未归类
    act(() => apiRef.current?.collectTo(["s1"]));
    const dialog = await screen.findByRole("dialog", { name: "收藏截图" });
    await pickOption(within(dialog).getByRole("combobox", { name: "图库" }), "场景素材");
    fireEvent.click(within(dialog).getByRole("button", { name: "收藏" }));
    await waitFor(() => expect(backend.calls("collect_captures")).toHaveLength(1));

    // 回执尚未返回时，后端已经写好旧快照；随后用户在导入与 pixiv 改了新目标
    const staleSnapshot = emptyMemory({ captureDestination: { libraryId: "C", folderId: null } });
    const nextImport: SaveDestination = { libraryId: "C", folderId: "f-C" };
    const nextPixiv: SaveDestination = { libraryId: "B", folderId: "f-B" };
    act(() => {
      apiRef.current?.saving().rememberImport(nextImport);
      apiRef.current?.saving().rememberPixiv(nextPixiv);
    });
    await waitFor(() => {
      expect(apiRef.current?.saving().memory.importDestination).toEqual(nextImport);
      expect(apiRef.current?.saving().memory.pixivDestination).toEqual(nextPixiv);
    });

    // 晚到的截图旧回执落地
    await act(async () => {
      pendingCollect.resolve(collectReceipt("s1", { libraryId: "C", folderId: null }, staleSnapshot));
      await pendingCollect.promise;
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "收藏截图" })).toBeNull());

    // 导入和 pixiv 的新目标保留，仅 captureDestination 更新为回执中的目标，不触发多余重读
    expect(apiRef.current?.saving().memory.importDestination).toEqual(nextImport);
    expect(apiRef.current?.saving().memory.pixivDestination).toEqual(nextPixiv);
    expect(apiRef.current?.saving().memory.captureDestination).toEqual({ libraryId: "C", folderId: null });
    expect(backend.calls("save_memory")).toHaveLength(1);
  });

  it("换位置回执延迟期间改了导入和 pixiv 目标，旧回执到达后不覆盖其他入口", async () => {
    let backendMemory = emptyMemory();
    const pendingMove = deferred<CaptureMoveReceipt>();
    const backend = fakeBackend.typed({
      workspace_directories: directories,
      save_memory: () => ({ ...backendMemory }),
      remember_import_destination: ({ destination }) => {
        backendMemory = { ...backendMemory, importDestination: destination };
        return null;
      },
      remember_pixiv_destination: ({ destination }) => {
        backendMemory = { ...backendMemory, pixivDestination: destination };
        return null;
      },
      collect_captures: () => collectReceipt("s1", { libraryId: "B", folderId: null }, null),
      move_collected_capture: () => pendingMove.promise,
    });

    const apiRef: { current: HarnessApi | null } = { current: null };
    render(
      <SaveDestinationProvider safe={false}>
        <Harness label="main" apiRef={apiRef} />
      </SaveDestinationProvider>,
    );

    await waitFor(() => expect(apiRef.current?.saving().ready).toBe(true));
    await waitFor(() =>
      expect(apiRef.current?.saving().memory.captureDestination).toEqual({ libraryId: "B", folderId: null }),
    );

    await act(async () => {
      await apiRef.current?.collect(["s1"]);
    });
    fireEvent.click(await screen.findByRole("button", { name: "换位置" }));
    const dialog = await screen.findByRole("dialog", { name: "换位置" });
    await pickOption(within(dialog).getByRole("combobox", { name: "图库" }), "场景素材");
    fireEvent.click(within(dialog).getByRole("button", { name: "换到这里" }));
    await waitFor(() => expect(backend.calls("move_collected_capture")).toHaveLength(1));

    const staleSnapshot = emptyMemory({ captureDestination: { libraryId: "C", folderId: null } });
    const nextImport: SaveDestination = { libraryId: "B", folderId: "f-B" };
    const nextPixiv: SaveDestination = { libraryId: "C", folderId: "f-C" };
    act(() => {
      apiRef.current?.saving().rememberImport(nextImport);
      apiRef.current?.saving().rememberPixiv(nextPixiv);
    });
    await waitFor(() => {
      expect(apiRef.current?.saving().memory.importDestination).toEqual(nextImport);
      expect(apiRef.current?.saving().memory.pixivDestination).toEqual(nextPixiv);
    });

    await act(async () => {
      pendingMove.resolve(moveReceipt({ libraryId: "C", folderId: null }, staleSnapshot));
      await pendingMove.promise;
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "换位置" })).toBeNull());

    expect(apiRef.current?.saving().memory.importDestination).toEqual(nextImport);
    expect(apiRef.current?.saving().memory.pixivDestination).toEqual(nextPixiv);
    expect(apiRef.current?.saving().memory.captureDestination).toEqual({ libraryId: "C", folderId: null });
    expect(backend.calls("save_memory")).toHaveLength(1);
  });

  it("同入口并发乱序时以 save_memory 失效重读回到后端真实状态，不被晚到旧回执洗回", async () => {
    const destA: SaveDestination = { libraryId: "A", folderId: null };
    const destC: SaveDestination = { libraryId: "C", folderId: null };
    let backendMemory = emptyMemory();
    const first = deferred<CaptureCollectReceipt>();
    const second = deferred<CaptureCollectReceipt>();
    let collectCount = 0;

    const backend = fakeBackend.typed({
      workspace_directories: directories,
      save_memory: () => ({ ...backendMemory }),
      collect_captures: () => {
        collectCount++;
        return collectCount === 1 ? first.promise : second.promise;
      },
    });

    const firstRef: { current: HarnessApi | null } = { current: null };
    const secondRef: { current: HarnessApi | null } = { current: null };
    render(
      <SaveDestinationProvider safe={false}>
        <Harness label="first" apiRef={firstRef} />
        <Harness label="second" apiRef={secondRef} />
      </SaveDestinationProvider>,
    );

    await waitFor(() => expect(firstRef.current?.saving().ready).toBe(true));
    await waitFor(() =>
      expect(firstRef.current?.saving().memory.captureDestination).toEqual({ libraryId: "B", folderId: null }),
    );

    // 发起第一笔（目标 A），尚在途
    act(() => firstRef.current?.collectTo(["s1"]));
    const dialog1 = await screen.findByRole("dialog", { name: "收藏截图" });
    await pickOption(within(dialog1).getByRole("combobox", { name: "图库" }), "配色");
    fireEvent.click(within(dialog1).getByRole("button", { name: "收藏" }));
    await waitFor(() => expect(backend.calls("collect_captures")).toHaveLength(1));

    // 同时发起第二笔（目标 C）
    act(() => secondRef.current?.collectTo(["s2"]));
    const dialogs = await screen.findAllByRole("dialog", { name: "收藏截图" });
    const dialog2 = dialogs[dialogs.length - 1];
    await pickOption(within(dialog2).getByRole("combobox", { name: "图库" }), "场景素材");
    fireEvent.click(within(dialog2).getByRole("button", { name: "收藏" }));
    await waitFor(() => expect(backend.calls("collect_captures")).toHaveLength(2));

    // 后端最终落盘的是第二笔的目标 C，且导入也被更新了
    const finalImport: SaveDestination = { libraryId: "C", folderId: "f-C" };
    backendMemory = emptyMemory({ captureDestination: destC, importDestination: finalImport });

    // 第二笔先返回，第一笔晚到返回旧快照（captureDestination: A）
    await act(async () => {
      second.resolve(collectReceipt("s2", destC, emptyMemory({ captureDestination: destC })));
      await second.promise;
    });
    await act(async () => {
      first.resolve(collectReceipt("s1", destA, emptyMemory({ captureDestination: destA })));
      await first.promise;
    });

    await waitFor(() => {
      expect(firstRef.current?.saving().memory.captureDestination).toEqual(destC);
      expect(firstRef.current?.saving().memory.importDestination).toEqual(finalImport);
    });
    expect(backend.calls("save_memory").length).toBeGreaterThan(1);
  });

  it("同一 requestId 重放（收藏失败后重试）不拿旧回执覆盖，改为失效重读回到真实后端状态", async () => {
    const staleDest: SaveDestination = { libraryId: "A", folderId: null };
    const latestDest: SaveDestination = { libraryId: "C", folderId: "f-C" };
    const latestImport: SaveDestination = { libraryId: "C", folderId: null };
    const latestPixiv: SaveDestination = { libraryId: "B", folderId: "f-B" };
    let backendMemory = emptyMemory();
    let attempts = 0;

    const backend = fakeBackend.typed({
      workspace_directories: directories,
      save_memory: () => ({ ...backendMemory }),
      collect_captures: ({ requestId }) => {
        attempts++;
        if (attempts === 1) {
          // 模拟首次请求其实已在后端落账并存了旧快照，但前端收到错误
          return Promise.reject({ code: "message", message: "回执丢失" });
        }
        // 重试时后端按同一 requestId 重放旧快照
        return collectReceipt("s1", staleDest, emptyMemory({ captureDestination: staleDest }), requestId);
      },
    });

    const apiRef: { current: HarnessApi | null } = { current: null };
    render(
      <SaveDestinationProvider safe={false}>
        <Harness label="main" apiRef={apiRef} />
      </SaveDestinationProvider>,
    );

    await waitFor(() => expect(apiRef.current?.saving().ready).toBe(true));
    await waitFor(() =>
      expect(apiRef.current?.saving().memory.captureDestination).toEqual({ libraryId: "B", folderId: null }),
    );

    // 首次确认失败，对话框保持打开
    act(() => apiRef.current?.collectTo(["s1"]));
    const dialog = await screen.findByRole("dialog", { name: "收藏截图" });
    await pickOption(within(dialog).getByRole("combobox", { name: "图库" }), "配色");
    fireEvent.click(within(dialog).getByRole("button", { name: "收藏" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("回执丢失"));

    // 期间后端真实记忆已更新到最新状态
    backendMemory = emptyMemory({
      captureDestination: latestDest,
      importDestination: latestImport,
      pixivDestination: latestPixiv,
    });

    // 同一个对话框再次点“收藏”，沿用同一 requestId 触发重放
    fireEvent.click(within(dialog).getByRole("button", { name: "收藏" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "收藏截图" })).toBeNull());
    expect(backend.calls("collect_captures")[1].args.requestId).toBe(
      backend.calls("collect_captures")[0].args.requestId,
    );

    // 重放不拿旧快照里的 staleDest 覆盖，而是失效重读回到真实后端状态
    await waitFor(() => {
      expect(apiRef.current?.saving().memory.captureDestination).toEqual(latestDest);
      expect(apiRef.current?.saving().memory.importDestination).toEqual(latestImport);
      expect(apiRef.current?.saving().memory.pixivDestination).toEqual(latestPixiv);
    });
    expect(backend.calls("save_memory").length).toBeGreaterThan(1);
  });

  it("换位置 pending 后沿用同一 requestId 重试并拿到 AppliedRecord(memory: null) 时，通过失效重读同步最新记忆", async () => {
    const movedDest: SaveDestination = { libraryId: "C", folderId: null };
    let backendMemory = emptyMemory();
    let moveAttempts = 0;

    const backend = fakeBackend.typed({
      workspace_directories: directories,
      save_memory: () => ({ ...backendMemory }),
      collect_captures: () => collectReceipt("s1", { libraryId: "B", folderId: null }, null),
      move_collected_capture: ({ requestId }) => {
        moveAttempts++;
        if (moveAttempts === 1) {
          return {
            status: "pending",
            requestId,
            reason: { code: "message", message: "还在移" },
          };
        }
        // 模拟 MoveOrigin::AppliedRecord：移动已完成且写过记忆，重放回执 memory 为 null
        backendMemory = emptyMemory({ captureDestination: movedDest });
        return moveReceipt(movedDest, null, requestId);
      },
    });

    const apiRef: { current: HarnessApi | null } = { current: null };
    render(
      <SaveDestinationProvider safe={false}>
        <Harness label="main" apiRef={apiRef} />
      </SaveDestinationProvider>,
    );

    await waitFor(() => expect(apiRef.current?.saving().ready).toBe(true));
    await waitFor(() =>
      expect(apiRef.current?.saving().memory.captureDestination).toEqual({ libraryId: "B", folderId: null }),
    );

    await act(async () => {
      await apiRef.current?.collect(["s1"]);
    });
    fireEvent.click(await screen.findByRole("button", { name: "换位置" }));
    const dialog = await screen.findByRole("dialog", { name: "换位置" });
    await pickOption(within(dialog).getByRole("combobox", { name: "图库" }), "场景素材");
    fireEvent.click(within(dialog).getByRole("button", { name: "换到这里" }));
    expect(await screen.findByText("还在移")).toBeTruthy();

    await act(async () => {
      fireEvent.click(toastAction("重试"));
    });
    await waitFor(() => expect(apiRef.current?.saving().memory.captureDestination).toEqual(movedDest));
    expect(backend.calls("move_collected_capture")[1].args.requestId).toBe(
      backend.calls("move_collected_capture")[0].args.requestId,
    );
    expect(backend.calls("save_memory").length).toBeGreaterThan(1);
  });

  it("收藏在途期间遇到 workspace 失效重读（如取消登记清掉记忆），晚到旧回执不能写回旧目标", async () => {
    let backendMemory = emptyMemory();
    const pendingCollect = deferred<CaptureCollectReceipt>();
    const backend = fakeBackend.typed({
      workspace_directories: directories,
      save_memory: () => ({ ...backendMemory }),
      collect_captures: () => pendingCollect.promise,
    });

    const apiRef: { current: HarnessApi | null } = { current: null };
    render(
      <SaveDestinationProvider safe={false}>
        <Harness label="main" apiRef={apiRef} />
      </SaveDestinationProvider>,
    );

    await waitFor(() => expect(apiRef.current?.saving().ready).toBe(true));
    await waitFor(() =>
      expect(apiRef.current?.saving().memory.captureDestination).toEqual({ libraryId: "B", folderId: null }),
    );

    act(() => apiRef.current?.collectTo(["s1"]));
    const dialog = await screen.findByRole("dialog", { name: "收藏截图" });
    await pickOption(within(dialog).getByRole("combobox", { name: "图库" }), "场景素材");
    fireEvent.click(within(dialog).getByRole("button", { name: "收藏" }));
    await waitFor(() => expect(backend.calls("collect_captures")).toHaveLength(1));

    // 在途期间图库 C 被取消登记，后端清空了 captureDestination 并推送 workspace 主题
    backendMemory = emptyMemory({ captureDestination: null });
    await act(async () => {
      await pushStateChanged(["workspace"]);
    });
    await waitFor(() => expect(apiRef.current?.saving().memory.captureDestination).toBeNull());

    // 取消登记前生成的旧回执晚到，带着 captureDestination: C
    await act(async () => {
      pendingCollect.resolve(
        collectReceipt(
          "s1",
          { libraryId: "C", folderId: null },
          emptyMemory({ captureDestination: { libraryId: "C", folderId: null } }),
        ),
      );
      await pendingCollect.promise;
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "收藏截图" })).toBeNull());

    // 通过失效重读回到真实后端状态 null，不能把已取消登记的 C 写回
    await waitFor(() => expect(apiRef.current?.saving().memory.captureDestination).toBeNull());
    expect(backend.calls("save_memory").length).toBeGreaterThanOrEqual(3);
  });
});
