import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import type { ImportReport } from "../bindings/ImportReport";
import type { ImportTaskSnapshot } from "../bindings/ImportTaskSnapshot";
import { App } from "../App";
import { appStartup } from "../App.fixtures";
import { fakeBackend } from "../test/backend";
import { PICKER_SEARCH_FROM } from "../ui/PickerPopover";
import { ImportMenu } from "./ImportMenu";
import { SaveDestinationDialog, SaveDestinationProvider } from "./SaveDestination";
import { destinationShown, pickOption, pickerNames } from "../test/picker";
const a = { id: "A", name: "浏览库", root: "C:/a" },
  b = { id: "B", name: "保存库", root: "D:/b" };
const libraries = [a, b].map((library) => ({ library, unavailable: null }));
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it("global import shows the prefilled destination, can be changed by hand and does not change browse scope", async () => {
  let submitted: unknown = null;
  const scopes: unknown[] = [];
  const side = { all: 0, trash: 0, folders: [{ id: "folder-b", name: "最终目录", count: 0, children: [] }] };
  fakeBackend.typed({
    ...appStartup,
    tagging_status: { state: "starting" },
    app_info: { productName: "Kinshoko", version: "1" },
    current_library: a,
    registered_libraries: libraries,
    workspace_status: { revision: "test", libraries },
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({ registration, sidebar: side, unassigned: 0, descendants: {} })),
    },
    workspace_browse: (args) => {
      scopes.push((args as { query: { scope: unknown } }).query.scope);
      return { cards: [], total: 0, nextCursor: null, status: { revision: "test", libraries } };
    },
    pick_files: ["C:/source.png"],
    import_contains_eagle: false,
    import_backups: [],
    start_import: (args) => {
      submitted = args;
      return "fixed-task";
    },
    import_tasks: [],
    recovery: { interrupted: [], orphans: [], discardedStaging: 0 },
  });
  render(<App />);
  // #98: the split button picks files first; the panel then asks where to save before anything starts.
  fireEvent.click(await screen.findByRole("button", { name: "导入" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: /^图片/ }));
  const start = await screen.findByRole("button", { name: "开始导入" });
  const menu = screen.getByRole("dialog", { name: "导入图片" });
  expect(within(menu).getByRole("button", { name: "取消" }).className).toBe("k-btn is-quiet");
  expect(start.className).toBe("k-btn is-primary");
  expect(submitted).toBeNull();
  await waitFor(() => expect(within(menu).getByRole("combobox", { name: "放到图库" }).textContent).toBe("浏览库"));
  await pickOption(await within(menu).findByRole("combobox", { name: "放到图库" }), "保存库");
  await pickOption(within(menu).getByRole("combobox", { name: "文件夹" }), "最终目录");
  await destinationShown(menu, "保存库", "最终目录");
  await waitFor(() => expect(start).toHaveProperty("disabled", false));
  fireEvent.click(start);
  await waitFor(() =>
    expect(submitted).toMatchObject({
      libraryId: "B",
      destination: { libraryId: "B", folderId: "folder-b" },
      source: { paths: ["C:/source.png"] },
    }),
  );
  expect(scopes.every((scope) => JSON.stringify(scope) === '{"kind":"all"}')).toBe(true);
});

it("a late start reply and cancel keep the submitted owner after selecting another target", async () => {
  let resolveStart: (id: string) => void = () => {};
  const pendingStart = new Promise<string>((resolve) => {
    resolveStart = resolve;
  });
  let cancelled: unknown;
  const side = { all: 0, trash: 0, folders: [] };
  fakeBackend.typed({
    ...appStartup,
    tagging_status: { state: "starting" },
    app_info: { productName: "Kinshoko", version: "1" },
    current_library: a,
    registered_libraries: libraries,
    workspace_status: { revision: "test", libraries },
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({ registration, sidebar: side, unassigned: 0, descendants: {} })),
    },
    workspace_browse: { cards: [], total: 0, nextCursor: null, status: { revision: "test", libraries } },
    pick_files: ["C:/source.png"],
    import_contains_eagle: false,
    import_backups: [],
    start_import: () => pendingStart,
    cancel_import: (args) => {
      cancelled = args;
      return null;
    },
    import_tasks: [],
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "导入" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: /^图片/ }));
  const start = await screen.findByRole("button", { name: "开始导入" });
  await pickOption(await screen.findByRole("combobox", { name: "放到图库" }), "保存库");
  await waitFor(() => expect(start).toHaveProperty("disabled", false));
  fireEvent.click(start);
  await pickOption(screen.getByRole("combobox", { name: "放到图库" }), "浏览库");
  await act(async () => {
    resolveStart("late-task");
    await pendingStart;
  });
  expect(await screen.findByText("放到 保存库 / 未归类")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "取消导入" }));
  await waitFor(() => expect(cancelled).toEqual({ libraryId: "B", taskId: "late-task" }));
  // 卡片上的保存位置仍是提交时的保存库，不跟着之后的新选择变。
  expect(screen.getByText("放到 保存库 / 未归类")).toBeTruthy();
  expect(screen.queryByText("放到 浏览库 / 未归类")).toBeNull();
});

it("retry starts at its original target and an explicit new choice matches the final submitted target", async () => {
  let submitted: unknown;
  const receipt: ImportTaskSnapshot = {
    taskId: "failed-B",
    destination: { libraryId: "B", folderId: null },
    libraryName: "保存库",
    folderName: "未归类",
    progress: { done: 1, total: 1 },
    finishing: false,
    warnings: [],
    report: {
      items: [{ path: "C:/failed.png", outcome: { kind: "readFailed", reason: { code: "system", detail: "locked" } } }],
      cancelled: false,
      fromEagle: false,
      eagleMissing: 0,
      eagleRelocations: [],
      sealedDuplicates: false,
      privateSummary: false,
      trashDuplicates: false,
    },
  };
  fakeBackend.typed({
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
    import_tasks: [receipt],
    import_contains_eagle: false,
    import_backups: [],
    start_import: (args) => {
      submitted = args;
      return "retry-task";
    },
    recovery: { interrupted: [], orphans: [], discardedStaging: 0 },
  });
  render(
    <SaveDestinationProvider safe>
      <ImportMenu enabled />
    </SaveDestinationProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "查看" }));
  fireEvent.click(await screen.findByRole("button", { name: "重试失败的 1 项" }));
  await screen.findByRole("button", { name: "开始导入" });
  expect(screen.getByRole("combobox", { name: "放到图库" }).textContent).toMatch(/^保存库/);
  await pickOption(screen.getByRole("combobox", { name: "放到图库" }), "浏览库");
  await destinationShown(screen.getByRole("dialog"), "浏览库", "未归类");
  fireEvent.click(screen.getByRole("button", { name: "开始导入" }));
  await waitFor(() =>
    expect(submitted).toMatchObject({ libraryId: "A", destination: { libraryId: "A", folderId: null } }),
  );
});

it("a concrete folder entry prefills its provider and folder without activating it", async () => {
  fakeBackend.typed({
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [{ id: "folder-b", name: "具体目录", children: [], count: 0 }] },
        unassigned: 0,
        descendants: {},
      })),
    },
    import_tasks: [],
    pick_files: ["C:/source.png"],
    import_contains_eagle: false,
    import_backups: [],
  });
  render(
    <SaveDestinationProvider safe>
      <ImportMenu enabled scope={{ kind: "library", libraryId: "B", scope: { kind: "folder", id: "folder-b" } }} />
    </SaveDestinationProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "导入" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: /^图片/ }));
  await screen.findByRole("button", { name: "开始导入" });
  await destinationShown(screen.getByRole("dialog"), "保存库", "具体目录");
  expect(screen.getByRole("combobox", { name: "放到图库" }).textContent).toBe("保存库");
  expect(screen.getByRole("combobox", { name: "文件夹" }).textContent).toBe("具体目录");
});

it("running import does not claim that content is complete before the actual report", async () => {
  const receipt: ImportTaskSnapshot = {
    taskId: "publishing-B",
    destination: { libraryId: "B", folderId: null },
    libraryName: "保存库",
    folderName: null,
    progress: { done: 47, total: 2000 },
    finishing: true,
    warnings: [],
    report: null as ImportReport | null,
  };
  fakeBackend.typed({
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
    import_tasks: () => [{ ...receipt }],
  });
  render(
    <SaveDestinationProvider safe>
      <ImportMenu enabled />
    </SaveDestinationProvider>,
  );
  await screen.findByText("放到 保存库 / 未归类");
  expect(screen.queryByText("已导入，正在把标签信息存进图库…")).toBeNull();
  receipt.progress = { done: 2000, total: 2000 };
  receipt.report = {
    items: [],
    cancelled: false,
    fromEagle: false,
    eagleMissing: 0,
    eagleRelocations: [],
    sealedDuplicates: false,
    privateSummary: false,
    trashDuplicates: false,
  };
  expect(await screen.findByText("已导入，正在把标签信息存进图库…")).toBeTruthy();
});

it("保存位置读取一直遇到“浏览结果已变化”时最多重试 3 次，然后显示问题", async () => {
  let calls = 0;
  fakeBackend.typed({
    workspace_directories: () => {
      calls++;
      return Promise.reject({ code: "cursorExpired" });
    },
  });
  const { SaveDestinationPicker } = await import("./SaveDestination");
  render(
    <SaveDestinationProvider safe>
      <SaveDestinationPicker value={null} onChange={() => {}} />
    </SaveDestinationProvider>,
  );
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("浏览结果已变化"), { timeout: 3000 });
  await new Promise((resolve) => setTimeout(resolve, 600));
  expect(calls).toBe(4);
});

function openDestination(read: () => Promise<WorkspaceDirectories>, initial: SaveDestination | null = null) {
  fakeBackend.typed({ workspace_directories: read });
  const onClose = vi.fn();
  render(
    <SaveDestinationProvider safe>
      <SaveDestinationDialog title="保存位置" initial={initial} onConfirm={vi.fn()} onClose={onClose} />
    </SaveDestinationProvider>,
  );
  return onClose;
}

it("读取结束后才引导零图库用户取消并去建库，不能误报搜索无匹配", async () => {
  const pending = Promise.withResolvers<WorkspaceDirectories>();
  const close = openDestination(() => pending.promise);
  expect(await screen.findByText("正在读取图库…")).toBeTruthy();
  expect(screen.queryByText(/还没有图库|所有图库均未连接/)).toBeNull();
  await act(async () =>
    pending.resolve({ status: { revision: "empty", libraries: [] }, registrationOrder: [], providers: [] }),
  );
  expect(await screen.findByText("还没有图库。请先取消，去「图片与文件夹」新建或打开图库。")).toBeTruthy();
  expect(screen.queryByText("正在读取图库…")).toBeNull();
  expect(screen.getByRole("combobox", { name: "图库" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "保存" })).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(close).toHaveBeenCalledOnce();
});

it("已有图库全部未连接时只提示重新连接，仍可查看未连接的图库", async () => {
  const registration = { library: a, unavailable: { code: "io" as const, detail: "offline" } };
  openDestination(
    async () => ({
      status: { revision: "offline", libraries: [registration] },
      registrationOrder: [a.id],
      providers: [{ registration, sidebar: null, unassigned: 0, descendants: {} }],
    }),
    { libraryId: a.id, folderId: null },
  );
  expect(await screen.findByText("所有图库均未连接。请先重新连接图库。")).toBeTruthy();
  expect(screen.queryByText(/这个位置暂时无法使用|还没有图库/)).toBeNull();
  expect(screen.getByRole("button", { name: "保存" })).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("combobox", { name: "图库" }));
  expect((await screen.findByRole("option")).getAttribute("aria-disabled")).toBe("true");
});

it("读取失败时保留出错原因", async () => {
  openDestination(() => Promise.reject({ code: "message", message: "目录读取失败" }));
  expect(await screen.findByText("目录读取失败")).toBeTruthy();
  expect(screen.queryByText(/正在读取图库|还没有图库|所有图库均未连接/)).toBeNull();
});

it("有可用图库时搜索无匹配只显示查找结果", async () => {
  const entries = Array.from({ length: PICKER_SEARCH_FROM }, (_, i) => ({
    library: { id: String(i), name: "图库" + i, root: "D:/" + i },
    unavailable: null,
  }));
  openDestination(async () => ({
    status: { revision: "ready", libraries: entries },
    registrationOrder: [],
    providers: entries.map((registration) => ({
      registration,
      sidebar: { all: 0, trash: 0, folders: [] },
      unassigned: 0,
      descendants: {},
    })),
  }));
  const trigger = await screen.findByRole("combobox", { name: "图库" });
  await waitFor(() => expect(trigger).toHaveProperty("disabled", false));
  fireEvent.click(trigger);
  fireEvent.change(await screen.findByRole("combobox", { name: "查找图库" }), { target: { value: "missing" } });
  expect(await screen.findByText("没有这个图库")).toBeTruthy();
  expect(screen.queryByText(/还没有图库|所有图库均未连接/)).toBeNull();
});

it("每个入口按自己的初值打开：上一个对话框确认的位置不会带进下一个（#149）", async () => {
  fakeBackend.typed({
    workspace_directories: {
      status: { revision: "test", libraries },
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [{ id: "folder-b", name: "具体目录", children: [], count: 0 }] },
        unassigned: 0,
        descendants: {},
      })),
    },
  });
  const confirmed: unknown[] = [];
  const dialog = (title: string, initial: { libraryId: string; folderId: string | null } | null) => (
    <SaveDestinationProvider safe>
      <SaveDestinationDialog
        key={title}
        title={title}
        initial={initial}
        onConfirm={async (value) => {
          confirmed.push(value);
        }}
        onClose={() => {}}
      />
    </SaveDestinationProvider>
  );
  const { rerender } = render(dialog("收藏截图", { libraryId: "B", folderId: "folder-b" }));
  const save = await screen.findByRole("button", { name: "保存" });
  await waitFor(() => expect(save).toHaveProperty("disabled", false));
  fireEvent.click(save);
  await waitFor(() => expect(confirmed).toEqual([{ libraryId: "B", folderId: "folder-b" }]));

  // 组包导入没有记忆时给 null：不拿截图刚选的位置补上。
  rerender(dialog("导入参考组包", null));
  const library = await screen.findByRole("combobox", { name: "图库" });
  expect(library.textContent).toBe("选择图库…");
  expect(screen.getByRole("button", { name: "保存" })).toHaveProperty("disabled", true);
});

it("触发器只写图库名；展开后只有重名的图库在名称下写位置，没连接的不能选", async () => {
  const twins = [
    { library: { id: "A", name: "参考图", root: "D:/素材/人物/参考图" }, unavailable: null },
    { library: { id: "B", name: "参考图", root: "E:/备用/旧盘/参考图" }, unavailable: null },
    { library: { id: "C", name: "速写", root: "D:/素材/速写" }, unavailable: null },
    { library: { id: "D", name: "移动盘", root: "F:/图" }, unavailable: { code: "io" as const, detail: "盘不在" } },
  ];
  fakeBackend.typed({
    workspace_directories: {
      status: { revision: "test", libraries: twins },
      registrationOrder: [],
      providers: twins.map((registration) => ({
        registration,
        sidebar: registration.unavailable ? null : { all: 0, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
  });
  const onChange = vi.fn();
  const { SaveDestinationPicker } = await import("./SaveDestination");
  const { container } = render(
    <SaveDestinationProvider safe>
      <SaveDestinationPicker value={{ libraryId: "A", folderId: null }} onChange={onChange} />
    </SaveDestinationProvider>,
  );
  const trigger = await screen.findByRole("combobox", { name: "图库" });
  await waitFor(() => expect(trigger.textContent).toBe("参考图"));
  // 去处就写在两个字段里，下面不再复述。
  expect(container.textContent).not.toMatch(/放到|素材|D:/);
  expect(await pickerNames(trigger)).toEqual(["参考图", "参考图", "速写", "移动盘"]);
  fireEvent.click(trigger);
  const rows = await screen.findAllByRole("option");
  expect(rows.map((row) => row.querySelector(".k-picker-detail")?.textContent ?? null)).toEqual([
    expect.stringContaining("人物"),
    expect.stringContaining("旧盘"),
    null,
    "未连接",
  ]);
  expect(rows[2].title).toBe("D:/素材/速写");
  expect(rows[3].getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(rows[3]);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(rows[1]);
  expect(onChange).toHaveBeenCalledWith({ libraryId: "B", folderId: null });
});
