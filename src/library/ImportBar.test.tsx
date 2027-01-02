import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Channel } from "@tauri-apps/api/core";
import type { ImportReport } from "../bindings/ImportReport";
import { createRef } from "react";
import { fakeBackend } from "../test/backend";
import dialogsTasksCss from "../ui/dialogs-tasks.css?raw";
import { ImportBar, type ImportActions } from "./ImportBar";
import importCss from "./import.css?raw";

beforeEach(() => localStorage.clear());

const report: ImportReport = {
  items: [],
  cancelled: false,
  fromEagle: false,
  eagleMissing: 0,
  eagleRelocations: [],
  sealedDuplicates: false,
  privateSummary: false,
  trashDuplicates: false,
};

function backend() {
  fakeBackend.typed({
    discover_eagle_libraries: [
      { name: "主库", path: "D:/Eagle/主库.library", items: 3, version: "4.0.0", foundBy: "settings" },
    ],
    start_import: "task-1",
    eagle_tag_mapping: { matched: [], unmatched: [], vocabularySize: 0 },
  });
}

/** 导入入口是顶栏的导入按钮（#98），它经 `actionsRef` 调用导入栏；测试同样经它调用。 */
const actions = createRef<ImportActions>() as { current: ImportActions | null };
const fromEagle = () =>
  act(() => {
    actions.current!.eagle();
  });

/** 结束的通知带“查看”，点了才打开回执卡。 */
const openReceipt = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "查看" }));
  return screen.findByRole("region", { name: "导入结果" });
};

function bar(props: { report: ImportReport | null }) {
  // 测试里启动命令总是返回 task-1，结束的也是它。
  const finished = props.report && { taskId: "task-1", report: props.report };
  return (
    <ImportBar
      actionsRef={actions}
      enabled
      libraryId="L1"
      libraryName="参考"
      running={null}
      finished={finished}
      onStarted={() => {}}
      onDismissReport={() => {}}
    />
  );
}

describe("导入栏：Eagle 迁入后的标签外部对应", () => {
  it("通用入口被后端识别为 Eagle 时，也进入标签对应步骤且只打开一次", async () => {
    backend();
    const { rerender } = render(bar({ report: null }));
    const detected = { ...report, fromEagle: true };
    rerender(bar({ report: detected }));
    expect(await screen.findByRole("dialog", { name: "标签的外部对应" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    rerender(bar({ report: { ...detected } }));
    expect(screen.queryByRole("dialog", { name: "标签的外部对应" })).toBeNull();
  });

  it("从 Eagle 迁入完成后进入“标签的外部对应”一步", async () => {
    backend();
    const { rerender } = render(bar({ report: null }));
    await fromEagle();
    // 行按钮只是选中这个图库，下一步才在导入计划里开始导入。
    const pick = await screen.findByRole("button", { name: "选择 主库" });
    expect(pick.textContent).toBe("选择");
    fireEvent.click(pick);
    const plan = await screen.findByRole("dialog", { name: "从 Eagle 导入" });
    expect((await screen.findByRole<HTMLInputElement>("radio", { name: /继续跳过/ })).checked).toBe(true);
    fireEvent.click(within(plan).getByRole("button", { name: "开始导入" }));
    // 迁入开始后选择资料库的面板收起。
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "从 Eagle 导入" })).toBeNull());
    rerender(bar({ report }));

    expect(await screen.findByRole("dialog", { name: "标签的外部对应" })).toBeTruthy();
  });

  it("“来自”平时收起，点开列出要导入的路径；开关是共用的那一个，没有浏览器的三角", async () => {
    backend();
    render(bar({ report: null }));
    await fromEagle();
    fireEvent.click(await screen.findByRole("button", { name: "选择 主库" }));
    const plan = await screen.findByRole("dialog", { name: "从 Eagle 导入" });
    const summary = within(plan).getByText("来自").closest("summary")!;
    const details = summary.closest("details")!;
    expect(details.className).toBe("k-more k-task-more");
    expect(summary.querySelector("svg.kubai-icon-chevron-right")).toBeTruthy();
    expect(details.open).toBe(false);
    fireEvent.click(summary);
    expect(details.open).toBe(true);
    expect(within(details).getAllByRole("listitem")).toHaveLength(1);
  });

  it("开始导入后对话框连同遮罩一起关闭，窗口仍可点按（#98 本机 r12）", async () => {
    backend();
    render(bar({ report: null }));
    await fromEagle();
    fireEvent.click(await screen.findByRole("button", { name: "选择 主库" }));
    const plan = await screen.findByRole("dialog", { name: "从 Eagle 导入" });
    fireEvent.click(within(plan).getByRole("button", { name: "开始导入" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "从 Eagle 导入" })).toBeNull());
    // 留下的遮罩会盖住整个窗口、吃掉所有点按。
    await waitFor(() => expect(document.querySelector(".k-backdrop")).toBeNull());
  });

  it("普通导入完成后不显示这一步", async () => {
    backend();
    const { rerender } = render(bar({ report: null }));
    rerender(bar({ report: { ...report, items: [{ path: "a.png", outcome: { kind: "imported", imageId: "a" } }] } }));
    await screen.findByText("导入完成");
    expect(screen.queryByRole("dialog", { name: "标签的外部对应" })).toBeNull();
  });
});

describe("封印重复项回执", () => {
  it("默认只提示存在封印重复项，不显示成功项数量或内容", async () => {
    backend();
    render(bar({ report: { ...report, sealedDuplicates: true, privateSummary: true } }));
    expect(await screen.findByText("有封印项重复，是否展开看看")).toBeTruthy();
    expect(screen.queryByText(/新增.*张/)).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
    expect(await screen.findByRole("button", { name: "展开" })).toBeTruthy();
  });
});

it.each([
  ["图片", "files", "pick_files"],
  ["文件夹", "folder", "pick_folder"],
] as const)("选%s的系统窗口打不开时提示，不当作取消", async (_, entry, command) => {
  const fake = fakeBackend.typed({
    [command]: () => {
      throw { code: "system", detail: "dialog" };
    },
  });
  render(bar({ report: null }));
  act(() => actions.current![entry]());
  expect(await screen.findByText(/^无法检查导入来源/)).toBeTruthy();
  expect(fake.calls("start_import")).toHaveLength(0);
});

it("关闭期间迟到的预览字节不会创建图片，且回执仍需重新明确展开", async () => {
  let release!: () => void, channel: Channel<ArrayBuffer> | undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fake = fakeBackend.typed({
    open_import_preview: { id: "receipt-session", items: ["opaque-item"] },
    read_import_preview: (args) => {
      channel = args.onChunk as Channel<ArrayBuffer>;
      return pending.then(() => null);
    },
    close_import_preview: null,
  });
  const calls = () => fake.calls().map((call) => call.command);
  const create = vi.fn(() => "blob:preview");
  vi.stubGlobal("URL", { createObjectURL: create, revokeObjectURL: vi.fn() });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  const { rerender } = render(bar({ report: { ...report, sealedDuplicates: true, privateSummary: true } }));
  fireEvent.click(await screen.findByRole("button", { name: "展开" }));
  await waitFor(() => expect(calls()).toContain("read_import_preview"));
  fireEvent.click(screen.getByRole("button", { name: "关闭重复项预览" }));
  await waitFor(() => expect(calls()).toContain("close_import_preview"));
  channel!.onmessage(new Uint8Array([137, 80, 78, 71]).buffer);
  channel!.onmessage(new ArrayBuffer(0));
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(create).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: "本次封印重复项" })).toBeNull();
  rerender(bar({ report: { ...report, sealedDuplicates: true, privateSummary: true } }));
  expect(screen.queryByRole("dialog", { name: "本次封印重复项" })).toBeNull();
  vi.unstubAllGlobals();
});

it("展开后是界面系统的对话框：标题用规格原话，关闭按钮可用", async () => {
  fakeBackend.typed({
    open_import_preview: { id: "session", items: [] },
    close_import_preview: null,
  });
  render(bar({ report: { ...report, sealedDuplicates: true, privateSummary: true } }));
  fireEvent.click(await screen.findByRole("button", { name: "展开" }));
  const dialog = await screen.findByRole("dialog", { name: "本次封印重复项" });
  expect(dialog.className).toContain("k-dialog");
  expect(dialog.tagName).not.toBe("DIALOG");
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭重复项预览" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "本次封印重复项" })).toBeNull());
});

it("切换到另一张回执不会自动沿用前一张回执的明确同意", async () => {
  const opened: string[] = [];
  fakeBackend.typed({
    open_import_preview: (args) => {
      opened.push(args.taskId as string);
      return { id: "session", items: [] };
    },
  });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
  const receiptBar = (taskId: string) => (
    <ImportBar
      enabled
      libraryId="L1"
      libraryName="参考"
      running={null}
      finished={{ taskId, report: { ...report, sealedDuplicates: true, privateSummary: true } }}
      onStarted={() => {}}
      onDismissReport={() => {}}
    />
  );
  const { rerender } = render(receiptBar("task-first"));
  fireEvent.click(await screen.findByRole("button", { name: "展开" }));
  await waitFor(() => expect(opened).toEqual(["task-first"]));
  rerender(receiptBar("task-next"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(opened).toEqual(["task-first"]);
  expect(screen.queryByRole("dialog", { name: "本次封印重复项" })).toBeNull();
});

describe("导入对话框与右下角卡片（#98）", () => {
  it("Eagle 的删过的图默认继续跳过，选“这次也导入”只对这次任务生效", async () => {
    const started: unknown[] = [];
    fakeBackend.typed({
      discover_eagle_libraries: [
        { name: "主库", path: "D:/Eagle/主库.library", items: 3, version: "4.0.0", foundBy: "settings" },
      ],
      start_import: (args) => {
        started.push(args);
        return "task-1";
      },
    });
    render(bar({ report: null }));
    await fromEagle();
    fireEvent.click(await screen.findByRole("button", { name: "选择 主库" }));
    const plan = await screen.findByRole("dialog", { name: "从 Eagle 导入" });
    const skip = within(plan).getByRole<HTMLInputElement>("radio", { name: /继续跳过.*之前删掉的不再导入/ });
    const once = within(plan).getByRole<HTMLInputElement>("radio", { name: /这次也导入.*只对这一次有效/ });
    expect(skip.checked).toBe(true);
    fireEvent.click(once);
    expect(once.checked).toBe(true);
    fireEvent.click(within(plan).getByRole("button", { name: "开始导入" }));
    await waitFor(() => expect(started).toHaveLength(1));
    expect(started[0]).toMatchObject({ options: { eagleDeletedContent: "allowThisImport" } });
  });

  it("进度卡显示保存位置与进度，可以后台进行，再从导入菜单找回", async () => {
    backend();
    const actions = { current: null as null | { showTasks: () => void } };
    const view = () => (
      <ImportBar
        enabled
        libraryId="L1"
        libraryName="参考"
        ownerLabel="参考 / 人物"
        running={{ taskId: "task-1", progress: { done: 12, total: 38 } }}
        finished={null}
        onStarted={() => {}}
        onDismissReport={() => {}}
        actionsRef={actions as never}
      />
    );
    const { rerender } = render(view());
    const card = await screen.findByRole("region", { name: "导入进度" });
    expect(within(card).getByText("放到 参考 / 人物")).toBeTruthy();
    expect(within(card).getByText("12 / 38")).toBeTruthy();
    expect(within(card).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("12");
    expect(within(card).getByRole("button", { name: "取消导入" }).textContent).toBe("取消");
    fireEvent.click(within(card).getByRole("button", { name: "后台进行" }));
    expect(screen.queryByRole("region", { name: "导入进度" })).toBeNull();
    rerender(view());
    expect(screen.queryByRole("region", { name: "导入进度" })).toBeNull();
    await act(async () => actions.current!.showTasks());
    expect(screen.getByRole("region", { name: "导入进度" })).toBeTruthy();
  });

  it("结果卡列出新增、已存在与失败，重试只针对读取失败的项", async () => {
    backend();
    const finished = {
      taskId: "task-1",
      report: {
        ...report,
        items: [
          { path: "a.png", outcome: { kind: "imported", imageId: "a" } },
          { path: "b.png", outcome: { kind: "merged", imageId: "b" } },
          { path: "c.txt", outcome: { kind: "unsupported" } },
          { path: "d.png", outcome: { kind: "readFailed", reason: { code: "message", message: "被占用" } } },
          { path: "empty.jpg", outcome: { kind: "emptyFile" } },
        ],
      },
    } as never;
    render(
      <ImportBar
        enabled
        libraryId="L1"
        libraryName="参考"
        running={null}
        finished={finished}
        onStarted={() => {}}
        onDismissReport={() => {}}
      />,
    );
    const card = await openReceipt();
    expect(card.textContent).toContain("新增 1");
    expect(card.textContent).toContain("已存在 1");
    expect(card.textContent).not.toContain("没导入");
    expect(within(card).queryByText("未导入的文件")).toBeNull();
    const rejected = within(card).getByRole("button", { name: "未导入 3 张" });
    expect(rejected.getAttribute("aria-expanded")).toBe("false");
    expect(within(card).queryByText("读取失败：被占用")).toBeNull();
    fireEvent.click(rejected);
    expect(rejected.getAttribute("aria-expanded")).toBe("true");
    expect(within(card).getByText("读取失败：被占用")).toBeTruthy();
    expect(within(card).getByText("c.txt")).toBeTruthy();
    expect(within(card).getByText("文件为空").closest("li")?.textContent).toBe("empty.jpg文件为空");
    fireEvent.click(rejected);
    expect(within(card).queryByText("读取失败：被占用")).toBeNull();
    expect(within(card).getByRole("button", { name: "重试失败的 1 项" }).textContent).toBe("重新导入");
  });

  it("导入文件夹后重试失败的文件，带上原来所选的文件夹；这样的导入没有“撤销”", async () => {
    backend();
    const started: unknown[] = [];
    fakeBackend.typed({
      import_backups: [],
      import_contains_eagle: false,
      start_import: (args) => {
        started.push(args);
        return "task-2";
      },
    });
    const folders = [{ path: "D:\\参考", named: false }];
    const path = "D:\\参考\\人物\\b.png";
    const destination = { libraryId: "L1", folderId: "F1" };
    render(
      <ImportBar
        enabled
        libraryId="L1"
        libraryName="参考"
        running={null}
        finished={{
          taskId: "task-1",
          destination,
          report: {
            ...report,
            folders,
            subfolders: true,
            items: [
              { path: "D:\\参考\\人物\\a.png", outcome: { kind: "imported", imageId: "a" } },
              { path, outcome: { kind: "readFailed", reason: { code: "message", message: "被占用" } } },
            ],
          },
        }}
        onStarted={() => {}}
        onDismissReport={() => {}}
      />,
    );
    const card = await openReceipt();
    expect(within(card).queryByRole("button", { name: "撤销" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "重试失败的 1 项" }));
    await waitFor(() => expect(started).toHaveLength(1));
    expect(started[0]).toMatchObject({ source: { paths: [path] }, folders, destination });
  });

  it.each(["C:\\参考\\selected.png", "C:\\参考\\selected-folder"])(
    "在导入回执里用中文说明找不到 %s，并只显示一次原路径",
    async (path) => {
      backend();
      render(
        bar({
          report: {
            ...report,
            items: [{ path, outcome: { kind: "readFailed", reason: { code: "importSourceMissing" } } }],
          },
        }),
      );
      const card = within(await openReceipt());
      fireEvent.click(card.getByRole("button", { name: "未导入 1 张" }));

      expect(card.getByText(path).closest("li")?.textContent).toBe(`${path}读取失败：找不到了，可能已被移走或删除`);
    },
  );

  it.each([
    ["merged", "这些图片已在图库中"],
    ["refreshed", "已更新图片信息"],
  ] as const)("Eagle 只有 %s 时结果卡与提示一致，没有警告或撤销", async (kind, title) => {
    backend();
    const finished = {
      taskId: "eagle",
      destination: { libraryId: "L1", folderId: "F1" },
      report: { ...report, fromEagle: true, items: [{ path: "a.png", outcome: { kind, imageId: "a" } }] },
    };
    render(
      <ImportBar
        enabled
        libraryId="L1"
        libraryName="参考"
        running={null}
        finished={finished}
        onStarted={() => {}}
        onDismissReport={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "完成" }));
    expect(screen.getByText(title)).toBeTruthy();
    const card = await openReceipt();
    expect(within(card).getByText(title)).toBeTruthy();
    expect(card.querySelector(".k-task-icon.is-error")).toBeNull();
    expect(within(card).queryByRole("button", { name: "撤销" })).toBeNull();
  });

  it("一张也没导入时提示未导入图片，仍可查看和重试失败项", async () => {
    backend();
    render(
      bar({
        report: {
          ...report,
          items: [{ path: "bad.png", outcome: { kind: "readFailed", reason: { code: "message", message: "被占用" } } }],
        },
      }),
    );

    const title = await screen.findByText("未导入图片");
    expect(title.closest(".k-toast")?.querySelector(".k-toast-icon .kubai-icon-circle-alert")).toBeTruthy();
    const receipt = await openReceipt();
    const card = within(receipt);
    expect(card.getByText("未导入图片")).toBeTruthy();
    expect(receipt.querySelector(".k-task-icon.is-error")).toBeTruthy();
    expect(card.queryByText("导入完成")).toBeNull();
    fireEvent.click(card.getByRole("button", { name: "未导入 1 张" }));
    expect(card.getByText("bad.png").closest("li")?.textContent).toBe("bad.png读取失败：被占用");
    expect(card.getByRole("button", { name: "重试失败的 1 项" })).toBeTruthy();
  });

  it("未导入的文件路径与读取失败原因都能在长词内换行", async () => {
    backend();
    const path = `C:\\${"a".repeat(180)}.png`;
    const detail = `Could not read ${"b".repeat(180)}`;
    render(
      <>
        <style>{importCss + dialogsTasksCss}</style>
        {bar({
          report: {
            ...report,
            items: [{ path, outcome: { kind: "readFailed", reason: { code: "message", message: detail } } }],
          },
        })}
      </>,
    );
    const card = within(await openReceipt());
    fireEvent.click(card.getByRole("button", { name: "未导入 1 张" }));

    expect(getComputedStyle(card.getByText(path)).overflowWrap).toBe("anywhere");
    const reason = getComputedStyle(card.getByText(`读取失败：${detail}`));
    expect(reason.whiteSpace).toBe("normal");
    expect(reason.overflowWrap).toBe("anywhere");
  });

  it("全部导入成功时没有未导入这一行，也就没有可点开的东西", async () => {
    backend();
    const finished = {
      taskId: "task-1",
      report: { ...report, items: [{ path: "a.png", outcome: { kind: "imported", imageId: "a" } }] },
    } as never;
    render(
      <ImportBar
        enabled
        libraryId="L1"
        libraryName="参考"
        running={null}
        finished={finished}
        onStarted={() => {}}
        onDismissReport={() => {}}
      />,
    );
    const title = await screen.findByText("导入完成");
    expect(title.closest(".k-toast")?.textContent).not.toContain("未导入");
    expect(screen.queryByRole("button", { name: "查看" })).toBeNull();
  });

  it("换一个任务的回执时收起未导入的文件", async () => {
    backend();
    const failing = (taskId: string, path: string) =>
      ({ taskId, report: { ...report, items: [{ path, outcome: { kind: "unsupported" } }] } }) as never;
    const ui = (finished: never) => (
      <ImportBar
        enabled
        libraryId="L1"
        libraryName="参考"
        running={null}
        finished={finished}
        onStarted={() => {}}
        onDismissReport={() => {}}
      />
    );
    const view = render(ui(failing("task-1", "a.txt")));
    fireEvent.click(within(await openReceipt()).getByRole("button", { name: "未导入 1 张" }));
    expect(screen.getByText("a.txt")).toBeTruthy();
    view.rerender(ui(failing("task-2", "b.txt")));
    expect((await screen.findByRole("button", { name: "未导入 1 张" })).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("b.txt")).toBeNull();
  });
});
