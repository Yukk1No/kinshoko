// 从备份文件恢复的对话框（ADR 0019、0021）：按图库、参考组与偏好设置勾选，恢复成独立副本。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { BackupPackageView } from "../bindings/BackupPackageView";
import type { RestoreReport } from "../bindings/RestoreReport";
import { fakeBackend, shellSettings } from "../test/backend";
import { BackupFileRestore, BackupFileRestoreHost } from "./BackupFileRestore";
import { closeAllBackupFiles, openBackupFiles, registerLibraryOpener, useBackupFileRequest } from "./backupFile";

afterEach(() => {
  delete window.__KINSHOKO_TEST_PICKS__;
  act(() => closeAllBackupFiles());
});

const at = { unixMs: 1_796_795_262_698, offsetMinutes: 480 };
const view = (change: Partial<BackupPackageView> = {}): BackupPackageView => ({
  path: "E:/备份.ksk",
  preview: {
    packageId: "p1",
    snapshot: {
      id: "s1",
      createdAt: at,
      libraries: [
        { id: "A", name: "场景参考" },
        { id: "B", name: "练习" },
      ],
      groups: [{ id: "g1", name: "雨景" }],
      skipped: [],
    },
    groupLibraries: [{ group: "g1", libraries: ["B"] }],
    settings: true,
    skippedSections: [],
  },
  copies: { libraries: [], groups: [] },
  settingsDefault: true,
  ...change,
});
const report: RestoreReport = {
  snapshotId: "s1",
  libraries: [{ oldId: "A", library: { id: "A2", name: "场景参考（恢复）", root: "D:/图库/场景参考（恢复）" } }],
  groups: [],
  check: {
    originals: { checked: 3, problems: [] },
    curation: { checked: 3, problems: [] },
    groups: { checked: 0, problems: [] },
  },
};
const restored = { settings: shellSettings(), safeMode: true, problems: [] };

async function chooseLocation() {
  window.__KINSHOKO_TEST_PICKS__ = ["D:/图库"];
  fireEvent.click(screen.getByRole("button", { name: "选择…" }));
  await screen.findByText("D:/图库");
}

describe("从备份文件恢复", () => {
  it("参考组缺它引用的图库时不能恢复，跳过此组后只恢复勾选的图库并带上改的名字", async () => {
    const fake = fakeBackend.typed({
      restore_backup_file: report,
      backup_file_settings: { path: "x", fingerprint: "f" },
    });
    fake.on("restore_application_settings", restored);
    render(<BackupFileRestore view={view({ preview: { ...view().preview, settings: false } })} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("checkbox", { name: "练习" }));
    const needs = await screen.findByText("还需图库「练习」");
    await chooseLocation();
    const restore = screen.getByRole<HTMLButtonElement>("button", { name: "恢复" });
    expect(restore.disabled).toBe(true);
    fireEvent.click(within(needs.closest("p")!).getByRole("button", { name: "跳过此组" }));
    expect(screen.queryByText("还需图库「练习」")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重命名：场景参考" }));
    fireEvent.change(screen.getByRole("textbox", { name: "重命名：场景参考" }), { target: { value: "旧电脑的场景" } });
    fireEvent.click(restore);
    expect(await screen.findByText("完整")).toBeTruthy();
    expect(fake.calls("restore_backup_file")[0]?.args).toEqual({
      path: "E:/备份.ksk",
      packageId: "p1",
      selection: { libraries: ["A"], groups: [], names: { A: "旧电脑的场景" } },
      into: "D:/图库",
    });
    expect(fake.calls("backup_file_settings")).toHaveLength(0);
  });

  it("带上图库后可以恢复；没改的名字不传，由核心按默认名", async () => {
    const fake = fakeBackend.typed({ restore_backup_file: report });
    render(<BackupFileRestore view={view({ preview: { ...view().preview, settings: false } })} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "练习" }));
    fireEvent.click(await screen.findByRole("button", { name: "带上图库" }));
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "练习" }).checked).toBe(true);
    expect(screen.getByText("将新建「练习（恢复）」")).toBeTruthy();
    await chooseLocation();
    fireEvent.click(screen.getByRole("button", { name: "恢复" }));
    await screen.findByText("完整");
    expect(fake.calls("restore_backup_file")[0]?.args.selection).toEqual({
      libraries: ["A", "B"],
      groups: ["g1"],
      names: {},
    });
  });

  it("图库恢复了但偏好设置没恢复时说清楚，“重试设置”只重做设置", async () => {
    let attempts = 0;
    const fake = fakeBackend.typed({
      restore_backup_file: report,
      backup_file_settings: { path: "C:/data/p1.kinshoko-settings", fingerprint: "f1" },
      restore_application_settings: () => {
        attempts += 1;
        if (attempts === 1) return Promise.reject({ code: "io", detail: "设置文件被占用" });
        return restored;
      },
    });
    render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "随这份备份恢复" }).checked).toBe(true);
    await chooseLocation();
    fireEvent.click(screen.getByRole("button", { name: "恢复" }));
    expect(await screen.findByText("图库已恢复，偏好设置未恢复")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试设置" }));
    expect(await screen.findByText("偏好设置已恢复。")).toBeTruthy();
    expect(fake.calls("restore_backup_file")).toHaveLength(1);
    expect(fake.calls("restore_application_settings").map((c) => c.args)).toEqual([
      { path: "C:/data/p1.kinshoko-settings", fingerprint: "f1" },
      { path: "C:/data/p1.kinshoko-settings", fingerprint: "f1" },
    ]);
  });

  it("偏好设置已替换但有没生效的部分时列出来", async () => {
    fakeBackend.typed({
      backup_file_settings: { path: "C:/data/p1.kinshoko-settings", fingerprint: "f1" },
      restore_application_settings: { ...restored, problems: [{ code: "io", detail: "开机启动写不进注册表" }] },
    });
    render(
      <BackupFileRestore
        view={view({
          preview: { ...view().preview, snapshot: { ...view().preview.snapshot, libraries: [], groups: [] } },
        })}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "恢复" }));
    expect(await screen.findByText("偏好设置已恢复。")).toBeTruthy();
    const problems = screen.getByRole("list", { name: "没有完全生效的偏好设置" });
    expect(problems.textContent).toMatch(/开机启动写不进注册表/);
  });

  it("本机改过偏好时默认不勾；勾上后替换前再确认，“保留本机”只恢复图库", async () => {
    const fake = fakeBackend.typed({
      restore_backup_file: report,
      backup_file_settings: { path: "C:/data/p1.kinshoko-settings", fingerprint: "f1" },
      preview_application_settings: { fingerprint: "f1", safeMode: true, forceSrgb: false },
    });
    render(<BackupFileRestore view={view({ settingsDefault: false })} onClose={vi.fn()} />);
    const settings = screen.getByRole<HTMLInputElement>("checkbox", { name: "随这份备份恢复" });
    expect(settings.checked).toBe(false);
    fireEvent.click(settings);
    await chooseLocation();
    fireEvent.click(screen.getByRole("button", { name: "恢复" }));
    const confirm = await screen.findByRole("alertdialog", { name: "将替换快捷键和名称偏好" });
    expect(within(confirm).getByText(/备份里没有的名称偏好和相近规则会删除/)).toBeTruthy();
    expect(fake.calls("restore_backup_file")).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole("button", { name: "保留本机" }));
    await screen.findByText("完整");
    expect(fake.calls("restore_backup_file")).toHaveLength(1);
    expect(fake.calls("restore_application_settings")).toHaveLength(0);
  });

  it("这份备份恢复过时先问：打开已有的副本，或另建一份", async () => {
    fakeBackend.typed({});
    const opened: string[] = [];
    const stop = registerLibraryOpener((id) => opened.push(id));
    const onClose = vi.fn();
    const copies = { libraries: [{ id: "A2", name: "场景参考（恢复）" }], groups: [] };
    const first = render(<BackupFileRestore view={view({ copies })} onClose={onClose} />);
    expect(screen.getByText("这份备份已经恢复过：场景参考（恢复）")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "打开" }));
    expect(opened).toEqual(["A2"]);
    expect(onClose).toHaveBeenCalledTimes(1);
    first.unmount();
    stop();

    render(<BackupFileRestore view={view({ copies })} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "另建一份" }));
    expect(screen.getByRole("checkbox", { name: "场景参考" })).toBeTruthy();
  });

  it("几份备份文件依次打开，后来的不打断开着的那份；旧格式的备份留给调用方", async () => {
    // 排队时还没有自定义偏好；轮到它之前前一份恢复了偏好设置，重新读到的就不再默认勾选。
    let reads = 0;
    const fake = fakeBackend.typed({
      open_backup_file: ({ path }) => {
        if (!path.endsWith(".ksk")) return Promise.reject({ code: "notAKinshokoFile" });
        if (path === "E:/另一份.ksk") reads += 1;
        return view({ path, settingsDefault: reads < 2 });
      },
    });
    function Shown() {
      return <output aria-label="当前备份文件">{useBackupFileRequest()?.path ?? ""}</output>;
    }
    render(
      <>
        <BackupFileRestoreHost restoreSettings={vi.fn()} />
        <Shown />
      </>,
    );
    const shown = () => screen.getByRole("status", { name: "当前备份文件", hidden: true }).textContent;
    const onError = vi.fn();
    let rest: string[] = [];
    await act(async () => {
      rest = await openBackupFiles(["E:/旧备份", "E:/备份.ksk", "E:/另一份.ksk"], onError);
    });
    expect(rest).toEqual(["E:/旧备份"]);
    expect(onError).not.toHaveBeenCalled();
    expect(fake.calls("open_backup_file")).toHaveLength(3);
    expect(shown()).toBe("E:/备份.ksk");
    await act(async () => {
      await openBackupFiles(["E:/备份.ksk"], onError);
    });
    expect(shown()).toBe("E:/备份.ksk");
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(shown()).toBe("E:/另一份.ksk"));
    expect(fake.calls("open_backup_file").at(-1)?.args.path).toBe("E:/另一份.ksk");
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: "随这份备份恢复" }).checked).toBe(false);
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(shown()).toBe(""));
  });

  it("新版本的备份文件打不开时交给调用方报错", async () => {
    fakeBackend.typed({ open_backup_file: () => Promise.reject({ code: "fileNeedsUpdate" }) });
    const onError = vi.fn();
    const rest = await openBackupFiles(["E:/新.ksk"], onError);
    expect(rest).toEqual([]);
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  });
});
