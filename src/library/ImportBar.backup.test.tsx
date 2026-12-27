// 选中的路径里有图库备份（备份文件夹，或手动压成 ZIP 的备份文件夹）时的恢复卡。
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef } from "react";
import { emit } from "@tauri-apps/api/event";
import { empty } from "../settings/Backup.fixtures";
import { planNames } from "../backup/BackupFileRestore.fixtures";
import { fakeBackend } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { ImportBar, type ImportActions } from "./ImportBar";

const actions = createRef<ImportActions>() as { current: ImportActions | null };

function bar() {
  return (
    <ImportBar
      actionsRef={actions}
      enabled
      libraryId="L1"
      libraryName="参考"
      running={null}
      finished={null}
      onStarted={() => {}}
      onDismissReport={() => {}}
    />
  );
}

// 旧格式的备份文件夹与压缩包不是备份文件：仍用询问卡。
const notAFile = () => Promise.reject({ code: "notAKinshokoFile" });

describe("选中的路径里有图库备份", () => {
  const snapshot = (id: string, unixMs: number) => ({
    id,
    createdAt: { unixMs, offsetMinutes: 480 },
    libraries: [{ id: "old", name: "参考" }],
    groups: [],
    skipped: [],
  });
  const restored = {
    snapshotId: "s1",
    libraries: [{ oldId: "old", library: { id: "new", name: "参考", root: "D:/恢复/参考" } }],
    groups: [],
    check: {
      originals: { checked: 1, problems: [] },
      curation: { checked: 1, problems: [] },
      groups: { checked: 0, problems: [] },
    },
    unregistered: null,
  };

  it.each([false, true])("恢复提示只重试登记，移除过的图库不报成功（已移除 %s）", async (removed) => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      import_contains_eagle: false,
      pick_folder: "D:/恢复",
      backup_source_snapshots: { snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] },
      restore_backup_source: {
        ...restored,
        unregistered: {
          restoreId: "r1",
          libraries: [
            { id: "new", name: "参考", root: "D:/恢复/参考", reason: { code: "message", message: "磁盘已满" } },
          ],
        },
      },
      retry_restore_registration: () => (removed ? Promise.reject({ code: "unknownLibrary" }) : null),
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    expect(await screen.findByText("图库已恢复，还没加入列表")).toBeTruthy();
    expect(screen.getByText(/磁盘已满/)).toBeTruthy();
    expect(screen.queryByText("这是图库备份")).toBeNull();
    expect(screen.queryByText(/已恢复为新图库/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "加入列表" }));
    expect(await screen.findByText(removed ? "仍未加入列表" : "已加入图库列表")).toBeTruthy();
    if (removed) expect(screen.queryByText("已加入图库列表")).toBeNull();
    expect(fake.calls("retry_restore_registration").map((c) => c.args)).toEqual([
      { restoreId: "r1", libraryIds: ["new"] },
    ]);
    expect(fake.calls("restore_backup_source")).toHaveLength(1);
  });

  it("备份不当散图导入，别的图照常导入；只有一份时点恢复选好位置后恢复成新图库", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      import_contains_eagle: false,
      start_import: "task-1",
      pick_folder: "D:/恢复",
      backup_source_snapshots: { snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] },
      restore_backup_source: restored,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/移动盘", "D:/图/a.png"]);
    });

    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    expect(within(card).getByText("E:/移动盘")).toBeTruthy();
    await waitFor(() => expect(fake.calls("start_import")).toHaveLength(1));
    expect(fake.calls("start_import")[0].args.source).toEqual({ paths: ["D:/图/a.png"] });

    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(screen.queryByRole("alert", { name: "这是图库备份" })).toBeNull());
    expect(fake.calls("backup_source_snapshots").map((c) => c.args)).toEqual([{ source: "E:/移动盘" }]);
    expect(fake.calls("restore_backup_source").map((c) => c.args)).toEqual([
      { source: "E:/移动盘", snapshotId: "s1", into: "D:/恢复" },
    ]);
    const title = await screen.findByText("已恢复为新图库：参考，可从图库菜单打开");
    expect(title.closest(".k-toast")?.getAttribute("data-tone")).toBe("success");
  });

  it("手动压成 ZIP 的备份里有几个日期时先挑日期，恢复挑中的那一天", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["D:/下载/备份.zip"],
      pick_folder: "D:/恢复",
      backup_source_snapshots: {
        snapshots: [snapshot("new", 1_796_795_262_698), snapshot("old", 1_796_708_862_698)],
        unreadable: [],
      },
      restore_backup_source: restored,
    });
    render(bar());
    act(() => {
      actions.current!.paths(["D:/下载/备份.zip"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    const dates = await within(card).findAllByRole("button", { name: /\d+月\d+日/ });
    expect(dates).toHaveLength(2);
    expect(fake.calls("pick_folder")).toEqual([]);
    fireEvent.click(dates[1]);
    await waitFor(() => expect(screen.queryByRole("alert", { name: "这是图库备份" })).toBeNull());
    expect(fake.calls("restore_backup_source").map((c) => c.args)).toEqual([
      { source: "D:/下载/备份.zip", snapshotId: "old", into: "D:/恢复" },
    ]);
    expect(fake.calls("start_import")).toEqual([]);
  });

  it("两个日期里有一个读不了时不直接恢复剩下的那天，写出读不了的是哪天", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["D:/下载/备份.zip"],
      pick_folder: "D:/恢复",
      backup_source_snapshots: {
        snapshots: [snapshot("old", 1_796_708_862_698)],
        unreadable: [
          {
            id: "20261209-134742-279b7d",
            createdAt: { unixMs: 1_796_795_262_698, offsetMinutes: 480 },
            reason: { code: "manifestDamaged", detail: "EOF" },
          },
        ],
      },
      restore_backup_source: restored,
    });
    render(bar());
    act(() => {
      actions.current!.paths(["D:/下载/备份.zip"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    expect(await within(card).findByText(/12月9日 13:47 的备份无法恢复：这份记录已损坏$/)).toBeTruthy();
    expect(fake.calls("pick_folder")).toEqual([]);
    fireEvent.click(within(card).getByRole("button", { name: /12月8日/ }));
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    expect(fake.calls("restore_backup_source")[0]?.args).toMatchObject({ snapshotId: "old" });
  });

  it("列日期时连点恢复只问一次位置", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["D:/下载/备份.zip"],
      pick_folder: null,
      backup_source_snapshots: { snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] },
    });
    render(bar());
    act(() => {
      actions.current!.paths(["D:/下载/备份.zip"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    const button = within(card).getByRole("button", { name: "恢复…" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(fake.calls("pick_folder")).toHaveLength(1));
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    expect(fake.calls("backup_source_snapshots")).toHaveLength(1);
    expect(fake.calls("pick_folder")).toHaveLength(1);
  });

  it("只选了日期且缺少原图时提示选择完整备份文件夹", async () => {
    const chosen = "E:/kinshoko-backup/snapshots/20261005-090000-abcdef";
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: [chosen],
      backup_source_snapshots: () => Promise.reject({ code: "backupFolderRequired" }),
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths([chosen]);
    });

    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    expect(await screen.findByText(/请选择完整备份文件夹/)).toBeTruthy();
    expect(fake.calls("pick_folder")).toEqual([]);
    expect(fake.calls("restore_backup_source")).toEqual([]);
  });

  it("只选了备份时不开始导入；选恢复位置时取消就什么都不做", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘/kinshoko-backup"],
      backup_source_snapshots: { snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] },
      pick_folder: null,
    });
    render(bar());
    act(() => {
      actions.current!.paths(["E:/移动盘/kinshoko-backup"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("pick_folder")).toHaveLength(1));
    expect(fake.calls("restore_backup_source")).toEqual([]);
    expect(fake.calls("start_import")).toEqual([]);
    fireEvent.click(within(card).getByRole("button", { name: "不恢复" }));
    expect(screen.queryByRole("alert", { name: "这是图库备份" })).toBeNull();
  });

  it("恢复时显示原图写了多少，可以取消；取消后卡片留着，不报错", async () => {
    let stop = (_: unknown) => {};
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      pick_folder: "D:/恢复",
      backup_status: empty,
      backup_source_snapshots: { snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] },
      restore_backup_source: () =>
        new Promise((_, reject) => {
          stop = reject;
        }),
      cancel_restore: null,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    // 总量算出来之前只说在恢复，不闪“0 B / 0 B”。
    await act(() => emit("backup-status", { ...empty, restoring: { doneBytes: 0, totalBytes: 0 } }));
    expect(within(card).getByText("正在恢复并核对…")).toBeTruthy();
    await act(() =>
      emit("backup-status", { ...empty, restoring: { doneBytes: 1024 * 1024, totalBytes: 3 * 1024 * 1024 } }),
    );
    expect(within(card).getByText("正在恢复 1 MB / 3 MB")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(fake.calls("cancel_restore")).toHaveLength(1));
    expect(within(card).getByText("正在取消…")).toBeTruthy();

    await act(async () => {
      stop({ code: "restoreCancelled" });
      await emit("backup-status", empty);
    });
    expect(await within(card).findByRole("button", { name: "恢复…" })).toBeTruthy();
    expect(screen.queryByText(/无法恢复/)).toBeNull();
    expect(screen.getByRole("alert", { name: "这是图库备份" })).toBe(card);
  });

  it("原图写完后只剩核对，不再给取消", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      pick_folder: "D:/恢复",
      backup_status: empty,
      backup_source_snapshots: { snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] },
      restore_backup_source: () => new Promise(() => {}),
    });
    render(bar());
    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    await act(() => emit("backup-status", { ...empty, restoring: { doneBytes: 3, totalBytes: 3 } }));
    expect(within(card).getByText("正在恢复并核对…")).toBeTruthy();
    expect(within(card).queryByRole("button", { name: "取消" })).toBeNull();
  });

  it("读不到恢复进度时报一次", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      pick_folder: "D:/恢复",
      backup_status: () => Promise.reject({ code: "io", detail: "坏了" }),
      backup_source_snapshots: { snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] },
      restore_backup_source: () => new Promise(() => {}),
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    expect(await screen.findByText(/无法恢复备份.*读写文件失败/)).toBeTruthy();
  });

  it("读取单日期期间关闭卡片后，晚回结果不再弹出存放位置也不报错", async () => {
    const pending = Promise.withResolvers<{ snapshots: ReturnType<typeof snapshot>[]; unreadable: [] }>();
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      pick_folder: "D:/恢复",
      backup_source_snapshots: () => pending.promise,
      restore_backup_source: restored,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));

    fireEvent.click(within(card).getByRole("button", { name: "不恢复" }));
    expect(screen.queryByRole("alert", { name: "这是图库备份" })).toBeNull();

    await act(async () => {
      pending.resolve({ snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] });
    });
    expect(fake.calls("pick_folder")).toEqual([]);
    expect(fake.calls("restore_backup_source")).toEqual([]);
    expect(screen.queryByText(/无法恢复/)).toBeNull();
  });

  it.each(["读取失败", "空日期"])("读取期间关闭卡片后，晚回%s不再报错", async (kind) => {
    const pending = Promise.withResolvers<{ snapshots: ReturnType<typeof snapshot>[]; unreadable: [] }>();
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      pick_folder: "D:/恢复",
      backup_source_snapshots: () => pending.promise,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));

    fireEvent.click(within(card).getByRole("button", { name: "不恢复" }));
    expect(screen.queryByRole("alert", { name: "这是图库备份" })).toBeNull();

    await act(async () => {
      if (kind === "读取失败") pending.reject({ code: "backupFolderRequired" });
      else pending.resolve({ snapshots: [], unreadable: [] });
    });
    expect(fake.calls("pick_folder")).toEqual([]);
    expect(screen.queryByText(/无法恢复/)).toBeNull();
  });

  it("选存放位置期间关闭卡片后，晚回目录不再开始恢复也不报错", async () => {
    const into = Promise.withResolvers<string | null>();
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      backup_source_snapshots: { snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] },
      pick_folder: () => into.promise,
      restore_backup_source: restored,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("pick_folder")).toHaveLength(1));

    fireEvent.click(within(card).getByRole("button", { name: "不恢复" }));
    expect(screen.queryByRole("alert", { name: "这是图库备份" })).toBeNull();

    await act(async () => {
      into.resolve("D:/恢复");
    });
    expect(fake.calls("restore_backup_source")).toEqual([]);
    expect(screen.queryByText(/无法恢复/)).toBeNull();
    expect(screen.queryByText(/已恢复为新图库/)).toBeNull();
  });

  it("关闭后又拖入同一路径，早先未返回的读取不再弹出存放位置", async () => {
    const first = Promise.withResolvers<{ snapshots: ReturnType<typeof snapshot>[]; unreadable: [] }>();
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/移动盘"],
      pick_folder: "D:/恢复",
      backup_source_snapshots: () => first.promise,
      restore_backup_source: restored,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));

    fireEvent.click(within(card).getByRole("button", { name: "不恢复" }));
    expect(screen.queryByRole("alert", { name: "这是图库备份" })).toBeNull();

    act(() => {
      actions.current!.paths(["E:/移动盘"]);
    });
    const reopened = await screen.findByRole("alert", { name: "这是图库备份" });

    await act(async () => {
      first.resolve({ snapshots: [snapshot("s1", 1_796_795_262_698)], unreadable: [] });
    });
    expect(fake.calls("pick_folder")).toEqual([]);
    expect(fake.calls("restore_backup_source")).toEqual([]);
    expect(within(reopened).getByRole<HTMLButtonElement>("button", { name: "恢复…" }).disabled).toBe(false);
  });

  it("乱序切换恢复源 A/B 时，旧源 A 晚回单日期被丢弃不可提交，只按 B 恢复所选日期", async () => {
    const first = Promise.withResolvers<{ snapshots: ReturnType<typeof snapshot>[]; unreadable: [] }>();
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/备份A", "E:/备份B"],
      pick_folder: "D:/恢复",
      backup_source_snapshots: ({ source }) =>
        source === "E:/备份A"
          ? first.promise
          : {
              snapshots: [snapshot("B1", 1_796_795_262_698), snapshot("B2", 1_796_708_862_698)],
              unreadable: [],
            },
      restore_backup_source: restored,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/备份A", "E:/备份B"]);
    });
    const cards = await screen.findAllByRole("alert", { name: "这是图库备份" });
    expect(cards).toHaveLength(2);
    const [cardA, cardB] = cards;

    fireEvent.click(within(cardA).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));

    fireEvent.click(within(cardB).getByRole("button", { name: "恢复…" }));
    const datesB = await within(cardB).findAllByRole("button", { name: /\d+月\d+日/ });
    expect(datesB).toHaveLength(2);

    await act(async () => {
      first.resolve({ snapshots: [snapshot("A1", 1_796_795_262_698)], unreadable: [] });
    });
    expect(fake.calls("pick_folder")).toEqual([]);
    expect(fake.calls("restore_backup_source")).toEqual([]);
    expect(within(cardA).getByRole("button", { name: "恢复…" })).toBeTruthy();

    fireEvent.click(datesB[1]);
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    expect(fake.calls("restore_backup_source")[0]?.args).toEqual({
      source: "E:/备份B",
      snapshotId: "B2",
      into: "D:/恢复",
    });
    expect(screen.queryByText(/无法恢复/)).toBeNull();
  });

  it("关闭无关卡片 B 时，不中断卡片 A 正在进行的读取与恢复", async () => {
    const pendingA = Promise.withResolvers<{ snapshots: ReturnType<typeof snapshot>[]; unreadable: [] }>();
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/备份A", "E:/备份B"],
      pick_folder: "D:/恢复",
      backup_source_snapshots: () => pendingA.promise,
      restore_backup_source: restored,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/备份A", "E:/备份B"]);
    });
    const [cardA, cardB] = await screen.findAllByRole("alert", { name: "这是图库备份" });

    fireEvent.click(within(cardA).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));

    fireEvent.click(within(cardB).getByRole("button", { name: "不恢复" }));
    expect(screen.getAllByRole("alert", { name: "这是图库备份" })).toHaveLength(1);

    await act(async () => {
      pendingA.resolve({ snapshots: [snapshot("A1", 1_796_795_262_698)], unreadable: [] });
    });
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    expect(fake.calls("restore_backup_source")[0]?.args).toEqual({
      source: "E:/备份A",
      snapshotId: "A1",
      into: "D:/恢复",
    });
  });

  it("乱序切换源 A/B 时，旧源 A 晚回多日期或失败不覆盖 B 也不报错", async () => {
    const first = Promise.withResolvers<{ snapshots: ReturnType<typeof snapshot>[]; unreadable: [] }>();
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["E:/备份A", "E:/备份B"],
      pick_folder: "D:/恢复",
      backup_source_snapshots: ({ source }) =>
        source === "E:/备份A"
          ? first.promise
          : {
              snapshots: [snapshot("B1", 1_796_795_262_698), snapshot("B2", 1_796_708_862_698)],
              unreadable: [],
            },
      restore_backup_source: restored,
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["E:/备份A", "E:/备份B"]);
    });
    const [cardA, cardB] = await screen.findAllByRole("alert", { name: "这是图库备份" });

    fireEvent.click(within(cardA).getByRole("button", { name: "恢复…" }));
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));

    fireEvent.click(within(cardB).getByRole("button", { name: "恢复…" }));
    const datesB = await within(cardB).findAllByRole("button", { name: /\d+月\d+日/ });
    expect(datesB).toHaveLength(2);

    await act(async () => {
      first.reject({ code: "backupFolderRequired" });
    });
    expect(screen.queryByText(/无法恢复/)).toBeNull();
    expect(within(cardA).getByRole("button", { name: "恢复…" })).toBeTruthy();
    expect(within(cardB).getAllByRole("button", { name: /\d+月\d+日/ })).toHaveLength(2);
  });

  it("展开多日期后关闭卡片再重新拖入同一路径，回到初始恢复按钮不残留旧日期", async () => {
    fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: notAFile,
      import_backups: ["D:/下载/备份.zip"],
      backup_source_snapshots: {
        snapshots: [snapshot("new", 1_796_795_262_698), snapshot("old", 1_796_708_862_698)],
        unreadable: [],
      },
    });
    render(<ToastProvider>{bar()}</ToastProvider>);
    act(() => {
      actions.current!.paths(["D:/下载/备份.zip"]);
    });
    const card = await screen.findByRole("alert", { name: "这是图库备份" });
    fireEvent.click(within(card).getByRole("button", { name: "恢复…" }));
    expect(await within(card).findAllByRole("button", { name: /\d+月\d+日/ })).toHaveLength(2);

    fireEvent.click(within(card).getByRole("button", { name: "不恢复" }));
    expect(screen.queryByRole("alert", { name: "这是图库备份" })).toBeNull();

    act(() => {
      actions.current!.paths(["D:/下载/备份.zip"]);
    });
    const reopened = await screen.findByRole("alert", { name: "这是图库备份" });
    expect(within(reopened).getByRole("button", { name: "恢复…" })).toBeTruthy();
    expect(within(reopened).queryAllByRole("button", { name: /\d+月\d+日/ })).toEqual([]);
  });
});
