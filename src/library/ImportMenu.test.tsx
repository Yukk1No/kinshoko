import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { Channel } from "@tauri-apps/api/core";
import type { ImportUndoResult } from "../bindings/ImportUndoResult";
import type { ImportTaskSnapshot } from "../bindings/ImportTaskSnapshot";
import type { LibraryRegistration } from "../bindings/LibraryRegistration";
import { fakeBackend } from "../test/backend";
import { chooseOption } from "../test/select";
import { useImportReceipts } from "./useImportReceipts";
import { createRef } from "react";
import { ImportMenu, type ImportControl } from "./ImportMenu";
import { dropFiles } from "../test/fileDrop";
import { SaveDestinationProvider } from "./SaveDestination";

beforeEach(() => localStorage.clear());

afterEach(() => {
  vi.unstubAllGlobals();
});

const receipt: ImportTaskSnapshot = {
  taskId: "actual-task",
  destination: { libraryId: "L1", folderId: null },
  libraryName: "参考",
  folderName: null,
  progress: { done: 4, total: 4 },
  finishing: false,
  warnings: [],
  report: {
    cancelled: false,
    fromEagle: false,
    eagleMissing: 0,
    eagleRelocations: [],
    sealedDuplicates: false,
    privateSummary: false,
    trashDuplicates: false,
    items: [
      { path: "new.png", outcome: { kind: "imported", imageId: "new-id" } },
      { path: "sealed-name.png", outcome: { kind: "merged", imageId: "sealed-id" } },
      { path: "visible-name.png", outcome: { kind: "refreshed", imageId: "visible-id" } },
      { path: "missing.png", outcome: { kind: "readFailed", reason: { code: "system", detail: "missing" } } },
    ],
  },
};

/** 结束的通知带“查看”，点了才打开回执卡。 */
const openReceipt = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "查看" }));
  return screen.findByRole("region", { name: "导入结果" });
};

/** 资料库推来的进度事件；写入目标不是可写句柄时它到不了。 */
const progressed = (taskId: string, progress: { done: number; total: number }, libraryId = "L1") =>
  act(() => emit("library-event", { kind: "taskProgress", libraryId, taskId, progress }));

function menu() {
  return <ImportMenu enabled />;
}

describe("导入结束走轻提示（#388）", () => {
  function serve(tasks: ImportTaskSnapshot[]) {
    fakeBackend.typed({ import_tasks: tasks });
  }

  it("收尾中的任务都显示进行中，只有还没有报告的任务能取消", async () => {
    const other = { ...receipt, taskId: "other", libraryName: "速写", finishing: true, report: null };
    const backend = fakeBackend.typed({
      import_tasks: [other, { ...receipt, finishing: true }],
      cancel_import: () => null,
    });
    render(menu());
    const switcher = () => screen.getByRole("combobox", { name: "导入任务" });
    const cancel = () => screen.getByRole<HTMLButtonElement>("button", { name: "取消导入" });
    await screen.findByRole("region", { name: "导入进度" });
    await chooseOption(switcher(), /参考/);
    expect.soft(switcher().textContent).toBe("参考 / 未归类（进行中）");
    expect.soft(cancel().disabled).toBe(true);
    fireEvent.click(cancel());
    expect.soft(backend.calls("cancel_import")).toHaveLength(0);
    await chooseOption(switcher(), "速写 / 未归类（进行中）");
    fireEvent.click(cancel());
    expect(backend.calls("cancel_import").map((call) => call.args)).toEqual([{ libraryId: "L1", taskId: "other" }]);
  });

  it("结束时只发一条轻提示，回执卡不自己弹出；“查看”打开它", async () => {
    serve([receipt]);
    render(<>{menu()}</>);
    const title = await screen.findByText("导入完成");
    expect(title.closest(".k-toast")?.textContent).toContain("放到 参考 / 未归类");
    expect(screen.queryByRole("region", { name: "导入结果" })).toBeNull();
    const region = await openReceipt();
    fireEvent.click(screen.getByRole("button", { name: "未导入 1 张" }));
    expect(region.textContent).toContain("missing.png");
    // 未归类没有可撤销的文件夹批次。
    expect(within(region).queryByRole("button", { name: "撤销" })).toBeNull();
    expect(screen.queryByText("导入完成", { selector: ".k-toast-title" })).toBeNull();
  });

  it("从查看进入结果卡，撤销用原图库和任务，部分保留后不能再次撤销", async () => {
    const reply = Promise.withResolvers<ImportUndoResult>();
    const task = { ...receipt, destination: { libraryId: "L2", folderId: "F" }, folderName: "人物" };
    const backend = fakeBackend.typed({ import_tasks: [task], undo_import_batch: () => reply.promise });
    const first = render(menu());
    const card = within(await openReceipt());
    const undo = () => card.queryByRole("button", { name: "撤销" });
    fireEvent.click(card.getByRole("button", { name: "撤销" }));
    expect(undo()?.matches(":enabled")).toBeFalsy();
    await act(async () => reply.resolve({ undoneCount: 1, skippedCount: 1, privateSummary: false }));
    await screen.findByText("1 张导入后有改动，没有撤销");
    expect(undo()?.matches(":enabled")).toBeFalsy();
    expect(card.getByText("导入完成")).toBeTruthy();
    expect(backend.calls("undo_import_batch").map((call) => call.args)).toEqual([
      { libraryId: "L2", taskId: "actual-task" },
    ]);
    expect(backend.calls("dismiss_import")).toHaveLength(0);

    first.unmount();
    render(menu());
    fireEvent.click(await screen.findByRole("button", { name: "导入" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "导入任务" }));
    const reopened = await screen.findByRole("region", { name: "导入结果" });
    expect(within(reopened).queryByRole("button", { name: "撤销" })).toBeNull();
  });

  it("没有要处理的项时不带“查看”", async () => {
    serve([
      {
        ...receipt,
        report: { ...receipt.report!, items: [{ path: "a.png", outcome: { kind: "imported", imageId: "a" } }] },
      },
    ]);
    render(<>{menu()}</>);
    expect((await screen.findByText("导入完成")).closest(".k-toast")?.textContent).toContain("新增 1");
    expect(screen.queryByRole("button", { name: "查看" })).toBeNull();
  });

  it("重新打开主窗口时保留回执，不再提示已经显示过的导入结果", async () => {
    serve([{ ...receipt, taskId: "before-window-reopen" }]);
    const first = render(menu());
    await screen.findByText("导入完成");
    first.unmount();

    render(menu());
    fireEvent.click(screen.getByRole("button", { name: "导入" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "导入任务" }));
    const region = await screen.findByRole("region", { name: "导入结果" });
    fireEvent.click(screen.getByRole("button", { name: "未导入 1 张" }));
    expect(region.textContent).toContain("missing.png");
    expect(screen.queryByText("导入完成", { selector: ".k-toast-title" })).toBeNull();
  });

  it.each(["10000000000000000000000000000000", "f0000000000000000000000000000000"])(
    "重新打开主窗口时只提示关闭期间完成的新任务（%s）",
    async (taskId) => {
      const seen = [
        { ...receipt, taskId: "4000000000000000000000000000000", folderName: "第一次" },
        { ...receipt, taskId: "8000000000000000000000000000000", folderName: "第二次" },
      ];
      for (const [index, previous] of seen.entries()) {
        serve(seen.slice(0, index + 1));
        const first = render(menu());
        await screen.findByText(`放到 参考 / ${previous.folderName}`, { exact: false });
        first.unmount();
      }
      serve([...seen, { ...receipt, taskId, folderName: "第三次" }].sort((a, b) => a.taskId.localeCompare(b.taskId)));

      const reopened = render(menu());
      const notices = await screen.findAllByText("导入完成", { selector: ".k-toast-title" });
      expect(notices).toHaveLength(1);
      expect(notices[0].closest(".k-toast")?.textContent).toContain("放到 参考 / 第三次");
      const region = await openReceipt();
      expect(region.textContent).toContain("放到 参考 / 第三次");
      reopened.unmount();

      render(menu());
      fireEvent.click(screen.getByRole("button", { name: "导入" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "导入任务" }));
      await screen.findByRole("region", { name: "导入结果" });
      expect(screen.queryByText("导入完成", { selector: ".k-toast-title" })).toBeNull();
    },
  );

  it("从导入菜单打开回执再关掉时，这个任务的结束提示一并收起", async () => {
    serve([receipt]);
    render(<>{menu()}</>);
    await screen.findByText("导入完成");
    fireEvent.click(screen.getByRole("button", { name: "导入" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "导入任务" }));
    await screen.findByRole("region", { name: "导入结果" });
    expect(document.querySelector(".k-toast")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "关闭导入结果" }));
    await waitFor(() => expect(document.querySelector(".k-toast")).toBeNull());
  });

  it("任务有警告（标签信息没存进图库）时提示写出警告、带“查看”且不自动消失", async () => {
    serve([
      {
        ...receipt,
        warnings: [{ code: "savedDefinitionsNotSaved", cause: { code: "message", message: "磁盘已满" } }],
        report: { ...receipt.report!, items: [{ path: "a.png", outcome: { kind: "imported", imageId: "a" } }] },
      },
    ]);
    render(<>{menu()}</>);
    expect((await screen.findByText("导入完成")).closest(".k-toast")?.textContent).toContain(
      "图库里的标签信息还没更新：磁盘已满",
    );
    expect(screen.getByRole("button", { name: "查看" })).toBeTruthy();
  });

  it("“查看”先选中提示所属的任务，即使之后开始了别的导入", async () => {
    const running: ImportTaskSnapshot = {
      ...receipt,
      taskId: "next-task",
      folderName: "人物",
      progress: { done: 1, total: 9 },
      report: null,
    };
    let calls = 0;
    fakeBackend.typed({ import_tasks: () => (++calls === 1 ? [receipt] : [receipt, running]) });
    render(<>{menu()}</>);
    await screen.findByText("导入完成");
    await screen.findByRole("region", { name: "导入进度" }, { timeout: 3000 });
    const region = await openReceipt();
    fireEvent.click(screen.getByRole("button", { name: "未导入 1 张" }));
    expect(region.textContent).toContain("missing.png");
  });

  it.each([false, true])("查看旧回执时，后台任务结束前各入口仍忙（收尾 %s）", async (finishing) => {
    const background = { ...receipt, taskId: "background", report: finishing ? receipt.report : null, finishing };
    let tasks = [receipt, background];
    const backend = fakeBackend.typed({
      import_tasks: () => tasks,
      pick_files: [],
      pick_folder: null,
      discover_eagle_libraries: [],
      stage_clipboard_import: "clipboard.png",
      import_backups: [],
      import_contains_eagle: false,
    });
    const control = createRef<ImportControl>();
    render(<ImportMenu enabled control={control} />);
    const card = within(await openReceipt());
    expect(screen.queryByRole("region", { name: "导入进度" })).toBeNull();
    expect(card.getByRole("button", { name: "重试失败的 1 项" })).toHaveProperty("disabled", true);
    await act(async () => {
      control.current!.files();
      control.current!.folder();
      control.current!.eagle();
    });
    await expect(control.current!.clipboard()).rejects.toMatchObject({ code: "message" });
    await dropFiles()(["a.png"]);
    expect(await screen.findByText("正在导入，结束后再拖进来")).toBeTruthy();
    for (const command of [
      "pick_files",
      "pick_folder",
      "discover_eagle_libraries",
      "stage_clipboard_import",
      "import_backups",
    ] as const)
      expect(backend.calls(command)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "正在导入" }));
    const items = await screen.findAllByRole("menuitem");
    expect(
      items.filter((item) => item.getAttribute("aria-disabled") !== "true").map((item) => item.textContent),
    ).toEqual(["导入任务"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "导入任务" }));
    tasks = [receipt];
    await waitFor(() =>
      expect(card.getByRole("button", { name: "重试失败的 1 项" })).toHaveProperty("disabled", false),
    );
    await act(async () => control.current!.files());
    expect(backend.calls("pick_files")).toHaveLength(1);
  });

  describe("进度取事件和轮询里更靠前的", () => {
    const polled: ImportTaskSnapshot = { ...receipt, taskId: "T", progress: { done: 5, total: 30 }, report: null };
    const shown = async (text: string) =>
      expect((await screen.findByRole("region", { name: "导入进度" })).textContent).toContain(text);
    const card = async (event: { done: number; total: number }) => {
      render(menu());
      await shown("5 / 30");
      await progressed("T", event);
    };

    it("目标图库不是可写句柄时事件到不了：启动时记下的 0/0 不盖住轮询", async () => {
      serve([polled]);
      await card({ done: 0, total: 0 });
      await shown("5 / 30");
    });

    it("事件比轮询新时用事件", async () => {
      serve([polled]);
      await card({ done: 9, total: 30 });
      await shown("9 / 30");
    });
  });

  it("安全模式打开时，已显示的提示原地收起数字", async () => {
    serve([receipt]);
    render(<>{menu()}</>);
    const toast = () => screen.getByText("导入完成").closest(".k-toast")!;
    await screen.findByText("导入完成");
    expect(toast().textContent).toContain("已存在 1");
    await act(() => emit("safe-mode-setting", true));
    await waitFor(() => expect(toast().textContent).not.toMatch(/新增|已存在|更新/));
    expect(toast().textContent).toContain("内容处理结果已保留");
    expect(screen.getAllByText("导入完成")).toHaveLength(1);
  });
});

describe("导入回执上下文撤销", () => {
  for (const [event, payload] of [
    ["safe-mode-setting", true],
    ["workspace-changed", { revision: "after", libraries: [] }],
  ] as const) {
    it(`${event} 隐去旧成功统计，并拒绝迟到的旧快照`, async () => {
      let calls = 0,
        release!: (value: ImportTaskSnapshot[]) => void;
      const pending = new Promise<ImportTaskSnapshot[]>((resolve) => {
        release = resolve;
      });
      fakeBackend.typed({
        import_tasks: () => {
          calls++;
          return calls === 1 ? [receipt] : pending;
        },
      });
      render(menu());
      const region = await openReceipt();
      expect(region.textContent).toContain("已存在 1");
      expect(region.textContent).toContain("更新 1");
      fireEvent.click(screen.getByRole("button", { name: "未导入 1 张" }));
      await waitFor(() => expect(calls).toBe(2));
      await act(() => emit(event, payload));
      expect(region.textContent).not.toMatch(/新增|已存在|更新/);
      expect(region.textContent).toContain("missing.png");
      await act(async () => {
        release([receipt]);
        await pending;
      });
      expect(region.textContent).not.toMatch(/新增|已存在|更新/);
      expect(region.textContent).not.toContain("sealed-name");
      expect(region.textContent).toContain("missing.png");
    });
  }
});

for (const phase of ["已显示图片", "读取尚未完成"] as const)
  it(`登记的资料库变化立即遮蔽${phase}，保留实际任务回执并要求再次同意`, async () => {
    const closed: string[] = [];
    let registered = false;
    let libraries = [{ library: { id: "L1", name: "参考", root: "D:/a" }, unavailable: null } as LibraryRegistration];
    let channel: Channel<ArrayBuffer> | undefined, release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sealed = {
      ...receipt,
      progress: { done: 0, total: 0 },
      report: { ...receipt.report!, items: [], sealedDuplicates: true, privateSummary: true },
    };
    fakeBackend.typed({
      import_tasks: [sealed],
      open_import_preview: { id: "actual-receipt-session", items: ["opaque-item"] },
      read_import_preview: (args) => {
        channel = args.onChunk as Channel<ArrayBuffer>;
        if (phase === "读取尚未完成") return pending.then(() => null);
        channel.onmessage(new Uint8Array([137, 80, 78, 71]).buffer);
        channel.onmessage(new ArrayBuffer(0));
        return null;
      },
      close_import_preview: (args) => {
        closed.push(args.sessionId as string);
        return null;
      },
      workspace_directories: () => {
        registered = true;
        return {
          status: { revision: "r", libraries },
          registrationOrder: [],
          providers: libraries.map((registration) => ({
            registration,
            sidebar: { all: 0, trash: 0, folders: [] },
            unassigned: 0,
            descendants: {},
          })),
        };
      },
    });
    const revoke = vi.fn(),
      create = vi.fn(() => "blob:actual-receipt-preview");
    vi.stubGlobal("URL", { createObjectURL: create, revokeObjectURL: revoke });
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute("open");
    };
    render(
      <SaveDestinationProvider safe>
        <ImportMenu enabled />
      </SaveDestinationProvider>,
    );
    await waitFor(() => expect(registered).toBe(true));
    expect(await screen.findByText("有封印项重复，是否展开看看")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "展开" }));
    if (phase === "已显示图片") expect(await screen.findByRole("img", { name: "本次导入的重复项" })).toBeTruthy();
    else await waitFor(() => expect(channel).toBeDefined());
    libraries = [...libraries, { library: { id: "L2", name: "新登记", root: "E:/b" }, unavailable: null }];
    await act(() => emit("workspace-changed", { revision: "r2", libraries }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "本次封印重复项" })).toBeNull());
    expect(screen.queryByRole("dialog", { name: "本次封印重复项" })).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    await waitFor(() => expect(closed).toContain("actual-receipt-session"));
    if (phase === "已显示图片") expect(revoke).toHaveBeenCalledWith("blob:actual-receipt-preview");
    else {
      await act(async () => {
        channel!.onmessage(new Uint8Array([137, 80, 78, 71]).buffer);
        channel!.onmessage(new ArrayBuffer(0));
        release();
        await pending;
      });
      expect(create).not.toHaveBeenCalled();
      expect(screen.queryByRole("img")).toBeNull();
    }
    fireEvent.click(screen.getByRole("button", { name: "导入" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "导入任务" }));
    expect((await screen.findByRole("region", { name: "导入结果" })).textContent).toContain("放到 参考 / 未归类");
    expect(screen.queryByRole("img")).toBeNull();
  });

it("另一个图库的任务回执关闭后，不留下“正在导入”的空卡片，仍可开始导入（#98 本机 r14）", async () => {
  const other = {
    ...receipt,
    taskId: "other-library-task",
    destination: { libraryId: "L2", folderId: null },
    libraryName: "另一个",
  };
  let tasks: ImportTaskSnapshot[] = [other];
  fakeBackend.typed({
    import_tasks: () => tasks,
    dismiss_import: () => {
      tasks = [];
      return null;
    },
  });
  render(menu());
  await openReceipt();
  // 启动时记下的“进行中”：关闭回执后不能借它复活成空的进度卡片。
  await progressed("other-library-task", { done: 0, total: 0 }, "L2");
  fireEvent.click(screen.getByRole("button", { name: "关闭导入结果" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "导入结果" })).toBeNull());
  await new Promise((resolve) => setTimeout(resolve, 900));
  expect(screen.queryByRole("region", { name: "导入进度" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "导入" }));
  expect((await screen.findByRole("menuitem", { name: /^图片/ })).getAttribute("aria-disabled")).not.toBe("true");
});

it("回执轮询碰上浏览结果变化时只重读，不在卡片上留下“浏览结果已变化”（#98 本机 r16）", async () => {
  let calls = 0;
  fakeBackend.typed({
    import_tasks: () => {
      calls++;
      if (calls === 1) throw { code: "cursorExpired" };
      return [receipt];
    },
  });
  render(menu());
  const region = await openReceipt();
  await waitFor(() => expect(calls).toBeGreaterThan(2));
  expect(region.textContent).not.toContain("浏览结果已变化");
  expect(screen.queryByRole("alert")).toBeNull();
});

describe("导入任务轮询", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("没有任务卡时读取失败只提示一次，空列表恢复后撤下，再失败能重新提示", async () => {
    let failed = true;
    fakeBackend.typed({
      import_tasks: () => {
        if (failed) throw { code: "message", message: "回执读不到" };
        return [];
      },
    });
    render(menu());
    await tick(0);
    const notice = screen.getByText("回执读不到");
    expect(notice.closest(".k-toast")).toBeTruthy();
    await tick(800);
    expect(screen.getByText("回执读不到")).toBe(notice);
    failed = false;
    await tick(400);
    await tick(200);
    expect(screen.queryByText("回执读不到")).toBeNull();
    failed = true;
    await tick(600);
    expect(screen.getByText("回执读不到")).toBeTruthy();
  });

  it("关闭失败只留在原任务，轮询成功不会清掉它", async () => {
    const other = { ...receipt, taskId: "other" };
    const closing = Promise.withResolvers<null>();
    fakeBackend.typed({ import_tasks: [receipt, other], dismiss_import: () => closing.promise });
    const { result } = renderHook(useImportReceipts);
    await tick(0);
    act(() => result.current.select(receipt.taskId));
    act(() => result.current.dismiss());
    act(() => result.current.select(other.taskId));
    closing.reject({ code: "message", message: "关闭失败" });
    await tick(0);
    expect(result.current.problem).toBeNull();
    await tick(800);
    act(() => result.current.select(receipt.taskId));
    expect(result.current.problem).toBe("关闭失败");
    act(() => result.current.select(other.taskId));
    expect(result.current.problem).toBeNull();
  });

  it("慢读的成功不能撤下新读取的错误，切换工作区后撤下", async () => {
    const old = Promise.withResolvers<ImportTaskSnapshot[]>();
    let calls = 0;
    fakeBackend.typed({
      import_tasks: () => {
        if (++calls === 1) return old.promise;
        throw { code: "message", message: "新读取失败" };
      },
    });
    const { result } = renderHook(useImportReceipts);
    await tick(0);
    act(() => result.current.started("new", null));
    await tick(400);
    old.resolve([]);
    await tick(0);
    expect(result.current.readProblem).toBe("新读取失败");
    await act(() => emit("workspace-changed", { revision: "r2", libraries: [] }));
    expect(result.current.readProblem).toBeNull();
  });

  it.each(["空列表", "错误"])("新任务的快照先到，旧读取迟到的%s不影响回执和下次轮询", async (late) => {
    const old = Promise.withResolvers<ImportTaskSnapshot[]>();
    const running = { ...receipt, report: null, progress: { done: 1, total: 4 } };
    let calls = 0;
    fakeBackend.typed({ import_tasks: () => (++calls === 1 ? old.promise : [running]) });
    const { result } = renderHook(useImportReceipts);
    await tick(0);
    expect(calls).toBe(1);
    act(() => result.current.started(receipt.taskId, { ...running, progress: { done: 0, total: 0 } }));
    await tick(400);
    expect(result.current.tasks).toEqual([running]);
    await tick(100);
    if (late === "空列表") old.resolve([]);
    else old.reject({ code: "system", detail: "late" });
    await tick(0);
    expect.soft(result.current.tasks).toEqual([running]);
    expect.soft(result.current.busy).toBe(true);
    expect.soft(result.current.readProblem).toBeNull();
    await tick(299);
    expect(calls).toBe(2);
    await tick(1);
    expect(calls).toBe(3);
  });

  it("反复催读合并到首次催读后 400 ms，收尾期间保持这个间隔", async () => {
    let calls = 0;
    fakeBackend.typed({ import_tasks: () => (++calls === 1 ? [] : [{ ...receipt, finishing: true }]) });
    const { result } = renderHook(useImportReceipts);
    await tick(0);
    act(() => result.current.started("first", null));
    await tick(200);
    act(() => result.current.started(receipt.taskId, null));
    await tick(200);
    expect(calls).toBe(2);
    expect(result.current.running?.finalizing).toBe(true);
    await tick(399);
    expect(calls).toBe(2);
    await tick(1);
    expect(calls).toBe(3);
  });

  it("有进行中的任务时每 400 ms 读一次进度", async () => {
    const running = { ...receipt, report: null, progress: { done: 1, total: 3 } };
    const backend = fakeBackend.typed({ import_tasks: [running] });
    render(menu());
    await tick(10_000);
    expect(backend.calls("import_tasks")).toHaveLength(26);
  });

  it.each([
    ["没有任务", [] as ImportTaskSnapshot[]],
    ["只有已结束的回执", [receipt]],
  ])("%s时逐渐放慢，最长间隔 3200 ms", async (_, tasks) => {
    const backend = fakeBackend.typed({ import_tasks: tasks });
    render(menu());
    let calls = 1;
    for (const delay of [800, 1600, 3200, 3200]) {
      await tick(delay - 1);
      expect(backend.calls("import_tasks")).toHaveLength(calls);
      await tick(1);
      expect(backend.calls("import_tasks")).toHaveLength(++calls);
    }
  });
});
