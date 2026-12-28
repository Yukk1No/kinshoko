import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { act } from "react";
import { App } from "./App";
import { backend, clean, library, push, selectionBar, sent } from "./App.fixtures";
import type { CaptureEntry } from "./bindings/CaptureEntry";
import type { LibraryInfo } from "./bindings/LibraryInfo";
import { pushStateChanged } from "./test/stateChanged";
import { workspaceCard } from "./test/workspacePage";

it("在图库里查看已收藏截图：打开原图并切到收藏它的图库", async () => {
  const other = { id: "L2", name: "私人收藏", root: "E:\\私人收藏" };
  const capture: CaptureEntry = {
    id: "screenshot",
    width: 1600,
    height: 900,
    createdAt: Date.now(),
    pinned: false,
    collected: [{ libraryId: other.id, imageId: "a" }],
    collectionState: "collected",
  };
  backend(library, clean, {
    registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
    capture_history: () => [capture],
    workspace_card: () => workspaceCard({ id: "a", width: 1600, height: 900 }, other.id),
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: `${library.name}（2 张）` }));
  await waitFor(() =>
    expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { libraryId: library.id } } }),
  );
  fireEvent.click(screen.getByRole("button", { name: "截图" }));
  fireEvent.contextMenu(await screen.findByRole("button", { name: /已收藏到「私人收藏」/ }));
  fireEvent.click(
    within(await screen.findByRole("menu", { name: "截图菜单" })).getByRole("menuitem", { name: "在图库里查看" }),
  );

  const viewer = await screen.findByRole("region", { name: "原图查看器" });
  expect(viewer.querySelector("img")?.getAttribute("src")).toMatch(/^http:\/\/thumb\.localhost\/L2\/a\//);
  expect(sent("workspace_card")).toEqual([{ libraryId: other.id, imageId: "a", safeMode: true }]);
  await waitFor(() =>
    expect(sent("workspace_browse").at(-1)).toMatchObject({
      query: { scope: { kind: "library", libraryId: other.id, scope: { kind: "all" } } },
    }),
  );
  expect(screen.getByRole("button", { name: "图片与文件夹" }).getAttribute("aria-current")).toBe("page");
  expect(await screen.findByRole("button", { name: "私人收藏（2 张）", current: "page" })).toBeTruthy();
});

/** ADR-0008：界面没有“窗口打开的资料库”，后端按需切换可写句柄不影响界面状态。 */
describe("A 库导入中，整理 B 库文件夹", () => {
  const other = { id: "L2", name: "私人收藏", root: "E:\\私人收藏" };
  const card = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const importing = {
    taskId: "T1",
    destination: { libraryId: "L1", folderId: null },
    libraryName: library.name,
    folderName: null,
    progress: { done: 1, total: 5 },
    report: null,
    finishing: false,
    warnings: [],
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  async function organizeInB() {
    let tasks: unknown[] = [importing];
    let held: Promise<void> | null = null;
    backend(library, clean, {
      registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
      import_tasks: async () => {
        await held;
        return tasks;
      },
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(await screen.findByRole("button", { name: "私人收藏（2 张）" }));
    await waitFor(() =>
      expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { libraryId: "L2" } } }),
    );
    await waitFor(() => expect(card("a")).toBeTruthy());
    fireEvent.keyDown(card("a"), { key: " " });
    fireEvent.click(card("b"), { ctrlKey: true });
    await waitFor(() => expect(selectionBar()).toBeTruthy());
    return {
      finishTasks: (value: unknown[]) => {
        tasks = value;
      },
      /**
       * 把导入进度的轮询（有进行中的任务时每 400ms 一次，见 `useImportReceipts`）接到假时钟上：扣住一次回应，
       * 换好时钟再放行，之后的轮询只随假时钟走，与机器快慢无关。返回时离下一次轮询还有 200ms。
       */
      pollOnFakeClock: async () => {
        let release!: () => void;
        held = new Promise((resolve) => {
          release = resolve;
        });
        const polled = sent("import_tasks").length;
        await waitFor(() => expect(sent("import_tasks").length).toBe(polled + 1), { timeout: 5_000 });
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        held = null;
        await act(async () => {
          release();
          await vi.advanceTimersByTimeAsync(200);
        });
      },
    };
  }

  it("整理请求带着 B；可写句柄切到 B 后，范围、选择和 A 的进度都不动", async () => {
    const { pollOnFakeClock } = await organizeInB();
    await screen.findByText(`放到 ${library.name} / 未归类`);

    fireEvent.click(screen.getByRole("button", { name: "加入文件夹" }));
    fireEvent.click(await screen.findByRole("option", { name: /发型/ }));
    await waitFor(() =>
      expect(sent("workspace_move_to_folder")).toMatchObject([
        { libraryId: "L2", targets: [{ imageId: "a" }, { imageId: "b" }], folderId: "F2", from: null },
      ]),
    );

    await pollOnFakeClock();
    /** 发生 `event` 后 1.2 秒（三个轮询周期）里，每次读取在第几毫秒发出。 */
    const readsAfter = async (event: () => Promise<void>) => {
      const watched = ["workspace_browse", "workspace_directories", "import_tasks"];
      const seen: string[] = [];
      let from = watched.map((name) => sent(name).length);
      const note = (at: number) => {
        const now = watched.map((name) => sent(name).length);
        watched.forEach((name, i) => {
          for (let n = from[i]; n < now[i]; n++) seen.push(`${at} ${name}`);
        });
        from = now;
      };
      await act(event);
      note(0);
      for (let at = 100; at <= 1_200; at += 100) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        note(at);
      }
      return seen;
    };
    const polling = ["200 import_tasks", "600 import_tasks", "1000 import_tasks"];
    expect(await readsAfter(async () => {})).toEqual(polling);
    // 与 `window_events.rs` 相同：先发 state-changed，再发带着新句柄的 writable-library。
    // 既不多读，也不打乱轮询的节奏。
    expect(
      await readsAfter(async () => {
        await pushStateChanged(["writable-library"]);
        await emit("writable-library", other satisfies LibraryInfo);
      }),
    ).toEqual(polling);
    vi.useRealTimers();
    await push({ kind: "taskProgress", libraryId: "L1", taskId: "T1", progress: { done: 2, total: 5 } });

    expect(within(selectionBar()!).getByText("已选 2 张")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "导入进度" })).getByText("2 / 5")).toBeTruthy();
    expect(screen.getByText(`放到 ${library.name} / 未归类`)).toBeTruthy();
    expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { libraryId: "L2" } } });
  });

  it("等 A 的导入收尾时只给轻提示，A 的结果回执照样归 A", async () => {
    const { finishTasks } = await organizeInB();
    await screen.findByText(`放到 ${library.name} / 未归类`);

    await act(() => emit("organize-waiting", { finishing: [library.name] }));
    expect(await screen.findByText("导入完成后再整理")).toBeTruthy();

    finishTasks([]);
    const report = {
      cancelled: true,
      items: [],
      fromEagle: false,
      sealedDuplicates: false,
      privateSummary: false,
      trashDuplicates: false,
      eagleMissing: 0,
      eagleRelocations: [],
    };
    await push({ kind: "taskFinished", libraryId: "L1", taskId: "T1", report });

    await waitFor(() => expect(screen.queryByRole("region", { name: "导入进度" })).toBeNull());
    expect(within(selectionBar()!).getByText("已选 2 张")).toBeTruthy();
    expect(sent("workspace_browse").at(-1)).toMatchObject({ query: { scope: { libraryId: "L2" } } });
  });

  it("B 的句柄与 A 的句柄各确认一次安全模式：只算一次", async () => {
    await organizeInB();

    await push({ kind: "safeModeChanged", libraryId: "L1", on: true });
    await waitFor(() => expect(selectionBar()).toBeNull());
    await waitFor(() => expect(card("a")).toBeTruthy());
    fireEvent.keyDown(card("a"), { key: " " });
    fireEvent.click(card("b"), { ctrlKey: true });
    await waitFor(() => expect(selectionBar()).toBeTruthy());

    await push({ kind: "safeModeChanged", libraryId: "L2", on: true });

    expect(selectionBar()).toBeTruthy();
  });

  it("回收站按回执所属的图库打开，不用缺省图库", async () => {
    backend(library, clean, {
      registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
    });
    render(<App />);
    await screen.findAllByRole("img");

    const report = {
      cancelled: false,
      items: [],
      fromEagle: false,
      sealedDuplicates: false,
      privateSummary: false,
      trashDuplicates: true,
      eagleMissing: 0,
      eagleRelocations: [],
    };
    await push({ kind: "taskFinished", libraryId: "L2", taskId: "T9", report });
    fireEvent.click(await screen.findByRole("button", { name: "查看" }));
    fireEvent.click(await screen.findByRole("button", { name: "去回收站" }));

    await waitFor(() =>
      expect(sent("workspace_browse").at(-1)).toMatchObject({
        query: { scope: { libraryId: "L2", scope: { kind: "trash" } } },
      }),
    );
  });
});
