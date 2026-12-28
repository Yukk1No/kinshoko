// 设置 › 备份 顶部：存为备份文件、从文件或文件夹恢复（ADR 0019）。
import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { PackageExportReport } from "../bindings/PackageExportReport";
import { ToastProvider } from "../ui/Toast";
import { closeAllPackages, packagePath, usePackageRequest } from "../backup/kinshokoFile";
import { BackupFileSettings } from "./BackupFileSettings";
import { at, backend, empty, listed } from "./Backup.fixtures";

afterEach(() => {
  delete window.__KINSHOKO_TEST_PICKS__;
  act(() => closeAllPackages());
});

const exported: PackageExportReport = {
  path: "E:/Kinshoko 备份.ksk",
  packageId: "p1",
  snapshotId: "s1",
  bytes: 3 * 1024 * 1024,
  originals: 2,
  libraries: [{ id: "A", name: "主库" }],
  groups: [],
  settings: true,
  uncovered: [],
};

function Requested() {
  const opened = usePackageRequest("settings");
  return <output aria-label="恢复请求">{opened ? packagePath(opened) : ""}</output>;
}

describe("从备份文件夹恢复", () => {
  const snapshot = (id: string, daysAgo: number) => ({
    id,
    createdAt: { ...at, unixMs: at.unixMs - daysAgo * 86_400_000 },
    libraries: [{ id, name: id }],
    groups: [],
    skipped: [],
  });
  const dates = listed([snapshot("B1", 0), snapshot("B2", 1)]);
  function openSettings() {
    const { unmount } = render(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    return { unmount, choose: () => fireEvent.click(screen.getByRole("button", { name: "选文件夹" })) };
  }

  it("先选 A 后选 B，A 的日期最后才回来也只能从 B 恢复所选那天", async () => {
    const first = Promise.withResolvers<typeof dates>();
    const fake = backend({
      backup_status: empty,
      backup_source_snapshots: ({ source }) => (source === "E:/A" ? first.promise : dates),
      restore_backup_source: () => Promise.reject({ code: "restoreCancelled" }),
    });
    window.__KINSHOKO_TEST_PICKS__ = ["E:/A", "E:/B", "F:/恢复"];
    const { choose } = openSettings();
    choose();
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));
    choose();
    await screen.findByText(/图库 B2/);
    await act(async () => first.resolve(listed([snapshot("A1", 0), snapshot("A2", 1)])));

    fireEvent.click(screen.getByRole("button", { name: /恢复 .*10月4日 08:00 的备份/ }));
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    expect(fake.calls("restore_backup_source")[0].args).toEqual({ source: "E:/B", snapshotId: "B2", into: "F:/恢复" });
    expect(screen.queryByText(/图库 A2/)).toBeNull();
  });

  it("关掉设置后才选好存放位置，不再开始恢复", async () => {
    const into = Promise.withResolvers<string>();
    const fake = backend({
      backup_status: empty,
      backup_source_snapshots: listed([snapshot("A1", 0)]),
      pick_folder: () => into.promise,
      restore_backup_source: () => Promise.reject({ code: "restoreCancelled" }),
    });
    window.__KINSHOKO_TEST_PICKS__ = ["E:/A"];
    const { choose, unmount } = openSettings();
    choose();
    await waitFor(() => expect(fake.calls("pick_folder")).toHaveLength(1));
    unmount();
    await act(async () => into.resolve("F:/恢复"));
    expect(fake.calls("restore_backup_source")).toEqual([]);
  });

  it("第一次选的来源迟到，不再读它，取消存放位置后还可以选原来的日期", async () => {
    const first = Promise.withResolvers<string>();
    const fake = backend({
      backup_status: empty,
      pick_folder: () => first.promise,
      backup_source_snapshots: dates,
      restore_backup_source: () => Promise.reject({ code: "restoreCancelled" }),
    });
    const { choose } = openSettings();
    choose();
    await waitFor(() => expect(fake.calls("pick_folder")).toHaveLength(1));
    window.__KINSHOKO_TEST_PICKS__ = ["E:/B", null, "F:/恢复"];
    choose();
    const day = await screen.findByRole("button", { name: /恢复 .*10月4日 08:00 的备份/ });
    await act(async () => first.resolve("E:/A"));
    expect(fake.calls("backup_source_snapshots").map((c) => c.args)).toEqual([{ source: "E:/B" }]);

    await act(async () => {
      fireEvent.click(day);
    });
    expect(fake.calls("restore_backup_source")).toEqual([]);
    fireEvent.click(day);
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    expect(fake.calls("restore_backup_source")[0].args).toEqual({ source: "E:/B", snapshotId: "B2", into: "F:/恢复" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("备份文件", () => {
  it("几个图库时先选存哪些，写入时显示进度并可取消", async () => {
    let finish = (_: PackageExportReport) => {};
    const fake = backend({
      backup_status: empty,
      pick_backup_file: "E:/Kinshoko 备份.ksk",
      export_backup_file: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      cancel_backup_file_export: null,
    });
    render(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "存为文件" }));
    const chooser = await screen.findByRole("dialog", { name: "要备份的图库" });
    fireEvent.click(within(chooser).getByRole("checkbox", { name: "旧库" }));
    expect(within(chooser).getByRole("button", { name: "取消" }).className).toBe("k-btn is-quiet");
    const next = within(chooser).getByRole("button", { name: "下一步" });
    expect(next.className).toBe("k-btn");
    fireEvent.click(next);
    await waitFor(() => expect(fake.calls("export_backup_file")).toHaveLength(1));
    expect(fake.calls("export_backup_file")[0]?.args).toEqual({ path: "E:/Kinshoko 备份.ksk", libraries: ["A"] });
    expect(fake.calls("pick_backup_file")[0]?.args.fileName).toMatch(/^Kinshoko 备份 \d{4}-\d{2}-\d{2}$/);

    // 总量算出来之前一直是“正在准备…”，不闪“0 B / 0 B”。
    expect(await screen.findByText("正在准备…")).toBeTruthy();
    await act(() => emit("backup-status", { ...empty, packageExport: { doneBytes: 0, totalBytes: 0 } }));
    expect(screen.getByText("正在准备…")).toBeTruthy();
    expect(screen.queryByText(/正在写入/)).toBeNull();
    await act(() =>
      emit("backup-status", { ...empty, packageExport: { doneBytes: 1024 * 1024, totalBytes: 3 * 1024 * 1024 } }),
    );
    expect(screen.getByText("正在写入 1 MB / 3 MB")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(fake.calls("cancel_backup_file_export")).toHaveLength(1));

    await act(async () => {
      finish(exported);
      await emit("backup-status", empty);
    });
    expect(await screen.findByText("备份文件已保存（3 MB）")).toBeTruthy();
    expect(screen.getByRole("button", { name: "存为文件" })).toBeTruthy();
  });

  it("备份与恢复图库两行的说明常显在名称下方，不放进悬停提示", async () => {
    backend({ backup_status: empty });
    render(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    for (const [row, text] of [
      ["存为文件", "图库、参考组和偏好设置存成一个文件"],
      ["选文件", "恢复为新图库，不覆盖现有"],
    ]) {
      const button = await screen.findByRole("button", { name: row });
      const note = within(button.closest("li") as HTMLElement).getByText(text);
      expect(note.className).toBe("k-list-desc");
      expect(button.getAttribute("aria-describedby")).toContain(note.id);
    }
  });

  it("全选时按“全部”存，连同只有截图的参考组；有图库读不了时按名单存", async () => {
    const fake = backend({
      backup_status: empty,
      pick_backup_file: "E:/全部.ksk",
      export_backup_file: exported,
    });
    render(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "存为文件" }));
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "要备份的图库" })).getByRole("button", { name: "下一步" }),
    );
    await waitFor(() => expect(fake.calls("export_backup_file")).toHaveLength(1));
    expect(fake.calls("export_backup_file")[0]?.args.libraries).toBeNull();

    fake.on("registered_libraries", [
      { library: { id: "A", name: "主库", root: "D:\主库" }, unavailable: null },
      { library: { id: "B", name: "旧库", root: "D:\旧库" }, unavailable: null },
      { library: { id: "C", name: "移动盘", root: "F:\图" }, unavailable: { code: "io", detail: "盘不在" } },
    ]);
    await screen.findByText(/备份文件已保存/);
    fireEvent.click(screen.getByRole("button", { name: "存为文件" }));
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "要备份的图库" })).getByRole("button", { name: "下一步" }),
    );
    await waitFor(() => expect(fake.calls("export_backup_file")).toHaveLength(2));
    expect(fake.calls("export_backup_file")[1]?.args.libraries).toEqual(["A", "B"]);
  });

  it("只有一个图库能读时也先列出读不了的，全都读不了时不能继续", async () => {
    const offline = {
      library: { id: "C", name: "移动盘", root: "F:\图" },
      unavailable: { code: "io" as const, detail: "盘不在" },
    };
    const fake = backend({
      registered_libraries: [{ library: { id: "A", name: "主库", root: "D:\主库" }, unavailable: null }, offline],
      backup_status: empty,
      pick_backup_file: "E:/备份.ksk",
      export_backup_file: exported,
    });
    render(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "存为文件" }));
    const chooser = await screen.findByRole("dialog", { name: "要备份的图库" });
    const skipped = within(chooser).getByRole("checkbox", { name: /移动盘（无法读取：/ });
    expect(skipped.getAttribute("aria-disabled")).toBe("true");
    expect(skipped.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(chooser).getByRole("button", { name: "下一步" }));
    await waitFor(() => expect(fake.calls("export_backup_file")).toHaveLength(1));
    expect(fake.calls("export_backup_file")[0]?.args.libraries).toEqual(["A"]);

    fake.on("registered_libraries", [offline]);
    await screen.findByText(/备份文件已保存/);
    fireEvent.click(screen.getByRole("button", { name: "存为文件" }));
    const none = await screen.findByRole("dialog", { name: "要备份的图库" });
    expect(within(none).getByRole<HTMLButtonElement>("button", { name: "下一步" }).disabled).toBe(true);
  });

  it("离开备份页后仍能看到遗漏警告，返回后完整保存会清除旧警告", async () => {
    const pending = Promise.withResolvers<PackageExportReport>();
    let first = true;
    const fake = backend({
      registered_libraries: [],
      backup_status: empty,
      pick_backup_file: "E:/全部.ksk",
      export_backup_file: () => {
        if (!first) return exported;
        first = false;
        return pending.promise;
      },
    });
    const { rerender } = render(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "存为文件" }));
    await waitFor(() => expect(fake.calls("export_backup_file")).toHaveLength(1));
    rerender(<ToastProvider>{null}</ToastProvider>);
    await act(async () =>
      pending.resolve({
        ...exported,
        uncovered: [{ kind: "library", group: { id: "g1", name: "人体" }, libraryId: "B", libraryName: null }],
      }),
    );
    expect(screen.getByText("备份已保存，部分内容没存进去").getAttribute("data-type")).toBe("alert");
    rerender(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "存为文件" }));
    await screen.findByText("备份文件已保存（3 MB）");
    await waitFor(() => expect(screen.queryByText("备份已保存，部分内容没存进去")).toBeNull());
  });

  it("没存进文件的参考组在保存后列出来", async () => {
    backend({
      registered_libraries: [{ library: { id: "A", name: "主库", root: "D:\主库" }, unavailable: null }],
      backup_status: empty,
      pick_backup_file: "E:/全部.ksk",
      export_backup_file: {
        ...exported,
        uncovered: [{ kind: "library", group: { id: "g1", name: "人体" }, libraryId: "B", libraryName: null }],
      },
    });
    render(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "存为文件" }));
    const list = await screen.findByRole("list", { name: "没存进文件的内容" });
    expect(screen.queryByText(/备份文件已保存/)).toBeNull();
    expect(screen.getByText("备份已保存，部分内容没存进去").getAttribute("data-type")).toBe("alert");
    expect(list.textContent).toContain("参考组「人体」引用的图库没在本机打开");
  });

  it("“选文件”读取备份文件后在设置里恢复，不交给应用最外层的对话框", async () => {
    const fake = backend({
      backup_status: empty,
      pick_backup_file: "E:/备份.ksk",
      open_package: ({ path }) => ({
        kind: "backup",
        view: {
          path,
          preview: {
            packageId: "p1",
            snapshot: { id: "s1", createdAt: { unixMs: 0, offsetMinutes: 0 }, libraries: [], groups: [], skipped: [] },
            groupLibraries: [],
            settings: true,
            skippedSections: [],
          },
          copies: { libraries: [], groups: [], waiting: [] },
          settingsDefault: true,
        },
      }),
    });
    render(
      <ToastProvider>
        <BackupFileSettings />
        <Requested />
      </ToastProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "选文件" }));
    await waitFor(() => expect(screen.getByRole("status", { name: "恢复请求" }).textContent).toBe("E:/备份.ksk"));
    expect(fake.calls("pick_backup_file")[0]?.args).toEqual({ save: false, fileName: null });
  });
});
