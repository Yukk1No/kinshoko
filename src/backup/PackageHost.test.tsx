// 打开 Kinshoko 文件：按根清单分到备份恢复或图库文件导入，几份文件依次打开（ADR 0019）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { RestoreReport } from "../bindings/RestoreReport";
import { fakeBackend } from "../test/backend";
import { registeredLibrariesMirror } from "../state/library";
import { useSnapshotRestoreSession } from "../settings/SnapshotRestore";
import { ToastProvider } from "../ui/Toast";
import { planNames, view } from "./BackupFileRestore.fixtures";
import {
  closeAllPackages,
  closeSettingsPackage,
  openPackageDialog,
  openPackages,
  packagePath,
  showPackage,
  usePackageRequest,
} from "./kinshokoFile";
import { PackageHost } from "./PackageHost";

afterEach(() => {
  act(() => closeAllPackages());
});

describe("打开 Kinshoko 文件", () => {
  it("图库文件打开导入确认，备份文件排在它后面", async () => {
    fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: ({ path }) =>
        path === "E:/分享.ksk" ? { kind: "library", path } : { kind: "backup", view: view({ path }) },
      inspect_share_package: () => new Promise(() => {}),
    });
    render(
      <ToastProvider>
        <PackageHost restoreSettings={vi.fn()} />
      </ToastProvider>,
    );
    const onError = vi.fn();
    await act(async () => {
      await openPackages(["E:/分享.ksk", "E:/备份.ksk"], onError);
    });
    expect(onError).not.toHaveBeenCalled();
    expect(await screen.findByRole("dialog", { name: "导入图库文件" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(await screen.findByRole("dialog", { name: "恢复图库" })).toBeTruthy();
  });

  it.each([false, true])("分享包只建立一次图库并刷新列表，标签发布失败时保留提示（失败=%s）", async (partial) => {
    const invalidate = vi.spyOn(registeredLibrariesMirror, "invalidate");
    const fake = fakeBackend.typed({
      open_package: ({ path }) => ({ kind: "library", path }),
      inspect_share_package: {
        packageId: "preview-A",
        libraryName: "参考",
        imageCount: 1,
        totalBytes: 1024,
        skippedSections: [],
        smartFolderNeeds: [],
      },
      suggest_share_library_name: "参考 2",
      pictures_folder: "D:/图库",
      import_share_package: () =>
        partial
          ? Promise.reject({ code: "savedDefinitionsNotSaved", cause: { code: "fileWriteFailed", detail: "D:" } })
          : { id: "new", name: "参考 2", root: "D:/图库/参考 2" },
    });
    render(
      <ToastProvider>
        <PackageHost restoreSettings={vi.fn()} />
      </ToastProvider>,
    );
    await act(async () => {
      await openPackages(["E:/分享.ksk"], vi.fn());
    });
    const start = await screen.findByRole("button", { name: "导入为新图库" });
    await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByLabelText("新图库名")).toBeTruthy();
    expect(screen.getByRole("button", { name: "更换存放位置" }).textContent).toBe("更换…");
    fireEvent.click(start);
    const title = await screen.findByText("已导入为新图库：参考 2");
    expect(title.closest(".k-toast")?.getAttribute("data-tone")).toBe(partial ? "error" : "success");
    if (partial) {
      expect(screen.getByText(/重新存进图库/)).toBeTruthy();
      expect(screen.queryByText(/参考组包/)).toBeNull();
      expect(screen.getByRole("button", { name: "知道了", hidden: true })).toBeTruthy();
    }
    expect(screen.queryByRole("dialog", { name: "导入图库文件" })).toBeNull();
    expect(invalidate).toHaveBeenCalled();
    expect(fake.calls("import_share_package")).toHaveLength(1);
    invalidate.mockRestore();
  });

  it("几份备份文件依次打开，后来的不打断开着的那份；旧格式的备份留给调用方", async () => {
    // 排队时还没有自定义偏好；轮到它之前前一份恢复了偏好设置，重新读到的就不再默认勾选。
    let reads = 0;
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: ({ path }) => {
        if (!path.endsWith(".ksk")) return Promise.reject({ code: "notAKinshokoFile" });
        if (path === "E:/另一份.ksk") reads += 1;
        return { kind: "backup", view: view({ path, settingsDefault: reads < 2 }) };
      },
    });
    function Shown() {
      const opened = usePackageRequest();
      return <output aria-label="当前备份文件">{opened ? packagePath(opened) : ""}</output>;
    }
    render(
      <ToastProvider>
        <PackageHost restoreSettings={vi.fn()} />
        <Shown />
      </ToastProvider>,
    );
    const shown = () => screen.getByRole("status", { name: "当前备份文件", hidden: true }).textContent;
    const onError = vi.fn();
    let rest: string[] = [];
    await act(async () => {
      rest = await openPackages(["E:/旧备份", "E:/备份.ksk", "E:/另一份.ksk"], onError);
    });
    expect(rest).toEqual(["E:/旧备份"]);
    expect(onError).not.toHaveBeenCalled();
    expect(fake.calls("open_package")).toHaveLength(3);
    expect(shown()).toBe("E:/备份.ksk");
    await act(async () => {
      await openPackages(["E:/备份.ksk"], onError);
    });
    expect(shown()).toBe("E:/备份.ksk");
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(shown()).toBe("E:/另一份.ksk"));
    expect(fake.calls("open_package").at(-1)?.args.path).toBe("E:/另一份.ksk");
    expect(screen.getByRole("checkbox", { name: "随这份备份恢复" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(shown()).toBe(""));
  });

  it("新版本的备份文件打不开时交给调用方报错", async () => {
    fakeBackend.typed({
      plan_restore_names: planNames(),
      open_package: () => Promise.reject({ code: "fileNeedsUpdate" }),
    });
    const onError = vi.fn();
    const rest = await openPackages(["E:/新.ksk"], onError);
    expect(rest).toEqual([]);
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  });
});

describe("双击 .ksk 文件打开（#1143）", () => {
  function host() {
    render(
      <ToastProvider>
        <PackageHost restoreSettings={vi.fn()} />
      </ToastProvider>,
    );
  }

  it("启动时排着的文件在主窗口挂上后打开", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      take_opened_files: () => ["E:/备份.ksk"],
      open_package: ({ path }) => ({ kind: "backup", view: view({ path }) }),
    });
    host();
    expect(await screen.findByRole("dialog", { name: "恢复图库" })).toBeTruthy();
    expect(fake.calls("open_package").map((c) => c.args.path)).toEqual(["E:/备份.ksk"]);
  });

  it("已经开着时又双击一份，收到通知后取走打开", async () => {
    let queued: string[] = [];
    fakeBackend.typed({
      plan_restore_names: planNames(),
      take_opened_files: () => {
        const files = queued;
        queued = [];
        return files;
      },
      open_package: ({ path }) => ({ kind: "library", path }),
      inspect_share_package: () => new Promise(() => {}),
    });
    host();
    await act(async () => {});
    expect(screen.queryByRole("dialog")).toBeNull();
    queued = ["E:/分享.ksk"];
    await act(() => emit("open-files"));
    expect(await screen.findByRole("dialog", { name: "导入图库文件" })).toBeTruthy();
  });

  it("双击的文件打不开时提示原因", async () => {
    fakeBackend.typed({
      take_opened_files: () => ["E:/坏的.ksk"],
      open_package: () => Promise.reject({ code: "notAKinshokoFile" }),
    });
    host();
    expect(await screen.findByText("这不是 Kinshoko 文件")).toBeTruthy();
  });

  it.each(["success", "restoreCancelled", "io"])("独立快照恢复期间双击先去重排队，%s 后按序打开", async (code) => {
    const queued: string[] = [];
    const api = fakeBackend.typed({
      pick_folder: "D:/新位置",
      plan_restore_names: planNames(),
      take_opened_files: () => queued.splice(0),
      open_package: ({ path }) => ({ kind: "backup", view: view({ path }) }),
    });
    const slow = Promise.withResolvers<RestoreReport>();
    const onError = vi.fn();
    const { result } = renderHook(() => useSnapshotRestoreSession({ onError }));
    host();
    await act(async () => {
      void result.current.open({
        key: "history",
        list: async () => ({ snapshots: [view().preview.snapshot], unreadable: [] }),
        restore: () => slow.promise,
      });
    });
    expect(result.current.busy).toBe(true);
    queued.push("A.ksk", "A.ksk", "B.ksk");
    await act(() => emit("open-files"));
    const reads = () => api.calls("open_package").map((c) => c.args.path);
    expect(reads()).toEqual([]);
    await act(async () => {
      if (code !== "success") return slow.reject({ code });
      const part = { checked: 0, problems: [] };
      slow.resolve({
        snapshotId: "s1",
        libraries: [],
        groups: [],
        check: { originals: part, curation: part, groups: part },
        unregistered: null,
      });
    });
    expect(onError).toHaveBeenCalledTimes(code === "io" ? 1 : 0);
    await screen.findByRole("dialog", { name: "恢复图库" });
    expect(reads()).toEqual(["A.ksk"]);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(reads()).toEqual(["A.ksk", "B.ksk"]));
  });

  it("恢复对话框关闭后才读取后来的文件，重复路径去重，坏文件只报一次并继续", async () => {
    let queued = ["A.ksk"];
    const api = fakeBackend.typed({
      plan_restore_names: planNames(),
      take_opened_files: () => queued.splice(0),
      open_package: ({ path }) => {
        if (path === "bad.ksk") throw { code: "notAKinshokoFile" };
        return { kind: "backup", view: view({ path }) };
      },
    });
    const reads = () => api.calls("open_package").map((c) => c.args.path);
    host();
    await screen.findByRole("dialog", { name: "恢复图库" });
    queued = ["A.ksk", "bad.ksk", "B.ksk", "B.ksk"];
    await act(() => emit("open-files"));
    expect(reads()).toEqual(["A.ksk"]);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(await screen.findByText("这不是 Kinshoko 文件")).toBeTruthy();
    await screen.findByRole("dialog", { name: "恢复图库" });
    expect(reads()).toEqual(["A.ksk", "bad.ksk", "B.ksk"]);
  });

  it("设置恢复页和下一份的在途读取都挡住后面的双击，全部关闭使迟到结果作废", async () => {
    const read = Promise.withResolvers<void>();
    let queued = ["B.ksk"];
    const api = fakeBackend.typed({
      take_opened_files: () => queued.splice(0),
      open_package: async ({ path }) => {
        await read.promise;
        return { kind: "backup", view: view({ path }) };
      },
    });
    showPackage({ kind: "backup", view: view({ path: "A.ksk" }) }, "settings");
    host();
    await act(async () => {});
    expect(api.calls("open_package")).toHaveLength(0);
    act(() => closeSettingsPackage());
    await waitFor(() => expect(api.calls("open_package")).toHaveLength(1));
    queued = ["C.ksk"];
    await act(() => emit("open-files"));
    expect(api.calls("open_package")).toHaveLength(1);
    act(() => closeAllPackages());
    await act(async () => read.resolve());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.calls("open_package")).toHaveLength(1);
  });

  it("手选文件还在读时双击的文件也等候，手选失败后继续", async () => {
    const first = Promise.withResolvers<never>();
    const api = fakeBackend.typed({
      plan_restore_names: planNames(),
      take_opened_files: () => ["B.ksk"],
      open_package: ({ path }) => (path === "A.ksk" ? first.promise : { kind: "backup", view: view({ path }) }),
    });
    const opening = openPackageDialog("A.ksk").catch(() => {});
    host();
    await act(async () => {});
    expect(api.calls("open_package")).toHaveLength(1);
    await act(async () => {
      first.reject({ code: "fileNeedsUpdate" });
      await opening;
    });
    await screen.findByRole("dialog", { name: "恢复图库" });
    expect(api.calls("open_package").map((c) => c.args.path)).toEqual(["A.ksk", "B.ksk"]);
  });
});
