import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App";
import {
  library,
  wallPage,
  clean,
  backend,
  sent,
  selectionPanel,
  push,
  importAction,
  libraryAction,
  openLibrary,
  confirmImport,
} from "./App.fixtures";
import "./test/settingsPanel";

describe("主窗口", () => {
  it("打开普通图片文件夹时引导先建图库再导入，提示里的按钮直接进入建库表单", async () => {
    const root = "D:/参考图";
    backend(null, clean, {
      register_library: () =>
        Promise.reject({ code: "libraryUnavailable", root, reason: { code: "notALibrary", path: root } }),
    });
    render(<App />);
    window.__KINSHOKO_TEST_PICKS__ = [root];
    fireEvent.click(await screen.findByRole("button", { name: "打开 Kinshoko 图库" }));
    const hint = await screen.findByText("这里没有 Kinshoko 图库。要整理已有图片，请先新建图库，再导入文件夹。");
    expect(screen.queryByText(/请确认移动盘/)).toBeNull();
    fireEvent.click(within(hint.closest<HTMLElement>(".k-toast")!).getByText("新建图库", { selector: "button" }));
    expect(await screen.findByLabelText("图库名称")).toBeTruthy();
    expect(sent("create_library")).toEqual([]);
  });

  it("打开断开的图库仍提示检查移动盘", async () => {
    const root = "E:/图库";
    backend(null, clean, {
      register_library: () =>
        Promise.reject({ code: "libraryUnavailable", root, reason: { code: "io", detail: "offline" } }),
    });
    render(<App />);
    window.__KINSHOKO_TEST_PICKS__ = [root];
    fireEvent.click(await screen.findByRole("button", { name: "打开 Kinshoko 图库" }));
    expect(await screen.findByText(/请确认移动盘/)).toBeTruthy();
  });

  it("只有待升级的图库时，图片墙直接给升级入口，不说没有图片，也不重复弹提示", async () => {
    backend(null, clean, {
      registered_libraries: [
        {
          library,
          unavailable: { code: "libraryUnavailable", root: library.root, reason: { code: "outdatedLibrary" } },
        },
      ],
      workspace_browse: wallPage({ cards: [], total: 0, nextCursor: null }, library, "fixture-0"),
    });
    render(<App />);
    const wall = await screen.findByRole("heading", { name: "1 个图库需要升级" });
    expect(wall.closest(".k-empty")).toBeTruthy();
    expect(screen.queryByText("图库里还没有参考图。")).toBeNull();
    expect(screen.queryByRole("button", { name: "查看" })).toBeNull();
    expect(screen.queryByRole("button", { name: "全部图片（0 张）" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "升级图库" }));
    const dialog = await screen.findByRole("dialog", { name: "升级图库" });
    // 路径按目录分段写（PathText），末段与图库同名：不限定标题，每次都会找到两处。
    expect(within(dialog).getByText(library.name, { selector: ".k-object-summary-title" })).toBeTruthy();
    expect(sent("upgrade_library")).toEqual([]);
  });
  it("打开另一个图库不动选择和进行中的导入（ADR-0008）", async () => {
    const other = { id: "L2", name: "私人收藏", root: "E:\\私人收藏" };
    backend(library, clean, {
      registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(document.querySelector<HTMLElement>('[data-id="a"]')!, { key: " " });
    await waitFor(() => expect(selectionPanel()).toBeTruthy());
    await push({ kind: "taskProgress", libraryId: "L1", taskId: "T1", progress: { done: 1, total: 4 } });

    await openLibrary();
    await push({ kind: "taskProgress", libraryId: "L1", taskId: "T1", progress: { done: 2, total: 4 } });

    expect(selectionPanel()).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "导入进度" })).getByText("2 / 4")).toBeTruthy();
  });

  it.each(["进行中", "已结束"])("导入%s时打开新建图库对话框再取消，保留结果和重试入口", async (stage) => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");

    window.__KINSHOKO_TEST_PICKS__ = ["D:\\参考"];
    fireEvent.click(importAction("导入文件夹…"));
    await confirmImport();
    await waitFor(() => expect(sent("start_import")).toHaveLength(1));
    await push({ kind: "taskProgress", libraryId: "L1", taskId: "T1", progress: { done: 1, total: 2 } });
    const finish = () =>
      push({
        kind: "taskFinished",
        libraryId: "L1",
        taskId: "T1",
        report: {
          cancelled: false,
          fromEagle: false,
          sealedDuplicates: false,
          privateSummary: false,
          trashDuplicates: false,
          eagleMissing: 0,
          eagleRelocations: [],
          items: [
            { path: "D:\\参考\\坏.png", outcome: { kind: "readFailed", reason: { code: "system", detail: "被占用" } } },
          ],
        },
      });
    if (stage === "已结束") await finish();

    await libraryAction(/新建图库/);
    const dialog = await screen.findByRole("dialog", { name: "新建图库" });
    within(dialog).getByLabelText("图库名称");
    // 模拟导入在用户填写表单期间完成。
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    if (stage === "进行中") await finish();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建图库" })).toBeNull());

    // 有未导入的项，结束的轻提示一直留着；它的“查看”打开结果回执（#388）。
    fireEvent.click(await screen.findByRole("button", { name: "查看" }));
    fireEvent.click(await screen.findByRole("button", { name: /^未导入/ }));
    expect(screen.getByText("D:\\参考\\坏.png")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试失败的 1 项" }));
    await confirmImport();
    await waitFor(() =>
      expect(sent("start_import")).toEqual([
        {
          libraryId: "L1",
          source: { paths: ["D:\\参考"] },
          options: { eagleDeletedContent: "skipDeleted" },
          destination: { libraryId: "L1", folderId: null },
        },
        {
          libraryId: "L1",
          source: { paths: ["D:\\参考\\坏.png"] },
          options: { eagleDeletedContent: "skipDeleted" },
          destination: { libraryId: "L1", folderId: null },
        },
      ]),
    );
  });

  it.each([
    {
      button: "是同一个库",
      choice: { kind: "moved", sourceId: "S1" },
      from: "\\\\?\\D:\\旧\\主库.library",
      to: "\\\\?\\E:\\新\\主库.library",
      shownFrom: "D:\\旧\\主库.library",
      shownTo: "E:\\新\\主库.library",
    },
    {
      button: "是另一个库",
      choice: { kind: "separate" },
      from: "\\\\?\\UNC\\server\\share\\旧\\主库.library",
      to: "\\\\?\\UNC\\server\\share\\新\\主库.library",
      shownFrom: "\\\\server\\share\\旧\\主库.library",
      shownTo: "\\\\server\\share\\新\\主库.library",
    },
  ])(
    "Eagle 资料库疑似搬家时先问画师（$button），确认后再迁入",
    async ({ button, choice, from, to, shownFrom, shownTo }) => {
      backend(library, clean, { confirm_eagle_location: null });
      render(<App />);
      await screen.findAllByRole("img");

      window.__KINSHOKO_TEST_PICKS__ = [shownTo];
      fireEvent.click(importAction("导入文件夹…"));
      await confirmImport();
      await waitFor(() => expect(sent("start_import")).toHaveLength(1));
      await push({
        kind: "taskFinished",
        libraryId: "L1",
        taskId: "T1",
        report: {
          cancelled: false,
          items: [],
          fromEagle: false,
          sealedDuplicates: false,
          privateSummary: false,
          trashDuplicates: false,
          eagleMissing: 0,
          eagleRelocations: [{ sourceId: "S1", from, to, overlapPercent: 100 }],
        },
      });

      const prompt = await screen.findByRole("alert", { name: "Eagle 库换了位置？" });
      expect(within(prompt).getByText(/100% 的图已经从另一个位置导入过/)).toBeTruthy();
      expect(within(prompt).getByText("原位置：" + shownFrom)).toBeTruthy();
      expect(within(prompt).getByText("新位置：" + shownTo)).toBeTruthy();
      fireEvent.click(within(prompt).getByRole("button", { name: button }));
      fireEvent.click(await screen.findByRole("button", { name: "开始导入" }));
      await waitFor(() => expect(sent("start_import")).toHaveLength(2));
      expect(sent("confirm_eagle_location")).toEqual([{ libraryId: "L1", path: to, choice }]);
      expect(sent("start_import").at(-1)).toEqual({
        libraryId: "L1",
        source: { paths: [to] },
        options: { eagleDeletedContent: "skipDeleted" },
        destination: { libraryId: "L1", folderId: null },
      });
      expect(screen.queryByRole("alert", { name: "Eagle 库换了位置？" })).toBeNull();
    },
  );

  it("已有图库时新建图库是对话框：图片墙一直在，建好后关掉对话框并打开新图库（#442）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");

    await libraryAction(/新建图库/);
    const dialog = await screen.findByRole("dialog", { name: "新建图库" });
    expect(document.querySelector('[data-id="a"]')).toBeTruthy();
    expect(document.querySelector(".library-start-content")).toBeNull();
    window.__KINSHOKO_TEST_PICKS__ = ["D:\\新"];
    fireEvent.click(within(dialog).getByRole("button", { name: /^(选择|更换)存放位置$/ }));
    expect(await within(dialog).findByText("D:\\新\\我的参考")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "新建图库" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "新建图库" })).toBeNull());
    expect(sent("create_library")).toEqual([{ parent: "D:\\新", name: "我的参考" }]);
    expect(sent("create_library_unopened")).toEqual([]);
    expect(document.querySelector('[data-id="a"]')).toBeTruthy();
  });

  it("选择导入文件的对话框等待期间打开另一个图库，迟到的选择也要先确认保存位置", async () => {
    const other = { id: "L2", name: "私人收藏", root: "E:\\私人收藏" };
    let resolvePick!: (paths: string[]) => void;
    const picked = new Promise<string[]>((resolve) => {
      resolvePick = resolve;
    });
    backend(library, clean, {
      registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
      pick_files: () => picked,
    });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(importAction("导入文件…"));
    await waitFor(() => expect(sent("pick_files").length).toBe(1));
    await openLibrary();
    await act(() => resolvePick(["D:\\参考.png"]));
    expect(sent("start_import")).toEqual([]);
  });

  it("未连接的图库在侧栏只占一行并可就地重新连接，管理图库里显示原因（#113）", async () => {
    const other = { id: "L2", name: "移动盘参考", root: "E:\\移动盘参考" };
    const reason = "图库暂时无法连接：E:\\移动盘参考。请确认移动盘已连接，搬家后重新登记。";
    const unavailable = { code: "message" as const, message: reason };
    backend(library, clean, {
      registered_libraries: () => [
        { library, unavailable: null },
        { library: other, unavailable },
      ],
    });
    render(<App />);
    await screen.findAllByRole("img");
    const offline = await screen.findByRole("button", { name: "移动盘参考（未连接）" });
    expect(offline).toHaveProperty("disabled", true);
    const group = offline.closest("section")!;
    // 设计系统 v2：不再另起一行说明，“重新连接”在图库名同一行末尾。
    expect(within(group).queryByRole("status")).toBeNull();
    const reads = sent("workspace_directories").length;
    fireEvent.click(within(group).getByRole("button", { name: "重新连接" }));
    await waitFor(() => expect(sent("workspace_directories").length).toBeGreaterThan(reads));
    await libraryAction(/管理图库/);
    const manage = await screen.findByRole("dialog", { name: "管理图库" });
    expect(within(manage).getByText(reason)).toBeTruthy();
    expect(within(manage).getByRole("button", { name: "打开图库…" })).toBeTruthy();
    expect(within(manage).getByRole("button", { name: "移除 移动盘参考" })).toBeTruthy();
  });

  it("在程序设置里显示核心报告的版本", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(await screen.findByText("Kinshoko 9.9.9")).toBeTruthy();
  });

  it("设置读不出来时，设置对话框仍有关闭按钮，并显示原因与重试", async () => {
    backend(library, clean, { shell_settings: () => Promise.reject({ code: "io", detail: "设置文件被占用" }) });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    const dialog = await screen.findByRole("dialog", { name: "程序设置" });
    expect((await within(dialog).findByRole("alert")).textContent).toContain("读写文件失败");
    expect(within(dialog).getByRole("button", { name: "重试" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭设置" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "程序设置" })).toBeNull());
  });

  it("欢迎页用名称区分图库和 .ksk 文件，图片文件夹的导入说明在聚焦时出现", async () => {
    backend(null);
    render(<App />);
    const welcome = within(await screen.findByRole("region", { name: "欢迎使用 Kinshoko" }));
    expect(welcome.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "新建图库",
      "打开 Kinshoko 图库",
      "从备份恢复",
      "导入 .ksk 文件",
    ]);
    const create = welcome.getByRole("button", { name: "新建图库" });
    const open = welcome.getByRole("button", { name: "打开 Kinshoko 图库" });
    const help = "建好后可导入图片或文件夹";
    expect(create.getAttribute("aria-description")).toBe(help);
    expect(open.hasAttribute("aria-description")).toBe(false);
    expect(screen.queryByText(help)).toBeNull();
    act(() => create.focus());
    expect(await screen.findByText(help)).toBeTruthy();
    act(() => open.focus());
    await waitFor(() => expect(screen.queryByText(help)).toBeNull());
  });

  it("没有资料库时引导建库：选新建，选择存放位置后在那里新建并打开", async () => {
    backend(null);
    render(<App />);

    expect(await screen.findByRole("heading", { name: "欢迎使用 Kinshoko" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新建图库" }));
    fireEvent.change(await screen.findByLabelText("图库名称"), {
      target: { value: "工作参考" },
    });
    expect((screen.getByRole("button", { name: "新建图库" }) as HTMLButtonElement).disabled).toBe(true);
    window.__KINSHOKO_TEST_PICKS__ = ["D:\\参考"];
    const choose = within(screen.getByRole("group", { name: "存放位置" })).getByRole("button", {
      name: "选择存放位置",
    });
    expect(screen.getByText("还没选")).toBeTruthy();
    expect(choose.textContent).toBe("选择…");
    fireEvent.click(choose);
    expect(await screen.findByText("D:\\参考\\工作参考")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新建图库" }));

    expect(await screen.findByRole("button", { name: "工作参考（2 张）" })).toBeTruthy();
    expect(sent("create_library")).toEqual([{ parent: "D:\\参考", name: "工作参考" }]);
  });

  it("没有图库时新建图库预填系统的图片文件夹", async () => {
    backend(null, clean, { pictures_folder: "C:\\Users\\画师\\Pictures" });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "新建图库" }));
    expect(await screen.findByText("C:\\Users\\画师\\Pictures\\我的参考")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新建图库" }));
    await waitFor(() =>
      expect(sent("create_library")).toEqual([{ parent: "C:\\Users\\画师\\Pictures", name: "我的参考" }]),
    );
    // 预填的位置不写进“上次新建资料库的位置”。
    expect(sent("remember_new_library_parent")).toEqual([]);
  });

  it("已有图库时新建图库预填到那个图库旁边", async () => {
    backend(library, clean, { pictures_folder: "C:\\Users\\画师\\Pictures" });
    render(<App />);
    await screen.findAllByRole("img");
    await libraryAction(/新建图库/);
    expect(await screen.findByText("D:\\参考\\我的参考")).toBeTruthy();
  });

  it.each([
    ["E:\\新位置", "E:\\新位置"],
    [null, "D:\\参考"],
  ])("文件夹选择未完成时不能新建图库，返回 %s 后才可提交", async (picked, parent) => {
    const picker = Promise.withResolvers<string | null>();
    backend(library, clean, {
      pick_folder: () => {
        chooser.blur();
        return picker.promise;
      },
    });
    render(<App />);
    await screen.findAllByRole("img");
    await libraryAction(/新建图库/);
    const dialog = within(await screen.findByRole("dialog", { name: "新建图库" }));
    await dialog.findByText("D:\\参考\\我的参考");
    const submit = dialog.getByRole<HTMLButtonElement>("button", { name: "新建图库" });
    expect(submit.disabled).toBe(false);

    const chooser = dialog.getByRole<HTMLButtonElement>("button", { name: "更换存放位置" });
    expect(chooser.textContent).toBe("更换…");
    act(() => chooser.focus());
    expect(document.activeElement).toBe(chooser);
    fireEvent.click(chooser);
    await waitFor(() => expect(sent("pick_folder")).toHaveLength(1));
    fireEvent.click(submit);
    expect(sent("create_library")).toEqual([]);
    expect(submit.disabled).toBe(true);
    expect(chooser.disabled).toBe(true);
    expect(document.activeElement).not.toBe(chooser);

    await act(async () => picker.resolve(picked));
    expect(submit.disabled).toBe(false);
    expect(document.activeElement).toBe(chooser);
    fireEvent.click(submit);
    await waitFor(() => expect(sent("create_library")).toEqual([{ parent, name: "我的参考" }]));
  });

  it("没有资料库时新建表单的“返回”回到欢迎页；打开图库登记所选文件夹", async () => {
    backend(null);
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "新建图库" }));
    await screen.findByLabelText("图库名称");
    expect(screen.queryByRole("button", { name: "返回图库" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    window.__KINSHOKO_TEST_PICKS__ = ["E:\\私人收藏"];
    fireEvent.click(await screen.findByRole("button", { name: "打开 Kinshoko 图库" }));
    await waitFor(() => expect(sent("register_library")).toEqual([{ root: "E:\\私人收藏" }]));
  });

  it("打开的资料库在图片墙上按资料库记录的比例显示缩略图", async () => {
    backend(library);
    render(<App />);

    const images = await screen.findAllByRole("img");
    expect(images.map((i) => i.getAttribute("src"))).toEqual([
      "http://thumb.localhost/L1/a/384?v=v2",
      "http://thumb.localhost/L1/b/384?v=v2",
    ]);
    const box = (el: HTMLElement) => el.closest<HTMLElement>("[data-id]")!.style;
    const ratio = (s: CSSStyleDeclaration) => parseFloat(s.height) / parseFloat(s.width);
    expect(ratio(box(images[0]))).toBeCloseTo(2, 3);
    expect(ratio(box(images[1]))).toBeCloseTo(1 / 3, 3);
  });
});

describe("导入快捷键 Ctrl O", () => {
  it("在图片墙上打开选择文件；设置等对话框开着时不响应", async () => {
    backend(library, clean, { pick_files: [] });
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    await waitFor(() => expect(sent("pick_files").length).toBe(1));

    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    await screen.findByRole("dialog");
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(sent("pick_files").length).toBe(1);
  });
});
