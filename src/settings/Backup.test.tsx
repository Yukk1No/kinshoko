import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, isInaccessible, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { BackupPreview } from "../bindings/BackupPreview";
import type { CommandError } from "../bindings/CommandError";
import type { BackupStatus } from "../bindings/BackupStatus";
import type { RestoreReport } from "../bindings/RestoreReport";
import type { SnapshotSummary } from "../bindings/SnapshotSummary";
import type { UnreadableSnapshot } from "../bindings/UnreadableSnapshot";
import { BackupReminder, BackupSettings } from "./Backup";
import { BackupCards } from "../library/ImportCards";
import { RestoreProgress } from "../backup/RestoreProgress";
import { BackupFileSettings } from "./BackupFileSettings";
import { at, backend, empty, listed, narrowed, withTarget } from "./Backup.fixtures";
import { errorText } from "../ipc";
import { invalidateRegisteredLibraries } from "../library/workspaceDirectoriesMirror";
import { ToastProvider } from "../ui/Toast";
import { chooseOption } from "../test/select";
import { cssRule } from "../ui/cssRule";
import settingsCss from "./settings.css?raw";

afterEach(() => {
  delete window.__KINSHOKO_TEST_PICKS__;
});

describe("设置：备份", () => {
  it("reports an unreadable plan at startup and rebuilds only on request", async () => {
    const problem: CommandError = { code: "backupIo", detail: "backup.json" };
    const fake = backend({
      backup_status: {
        ...empty,
        plan: { ...empty.plan, lastFailure: { at, reason: problem, targetUnavailable: false } },
        restoring: { doneBytes: 4096, totalBytes: 8192 },
      },
      cancel_restore: null,
      set_backup_target: empty,
      backup_preview: narrowed,
    });
    render(
      <>
        <RestoreProgress busyText="busy" onError={vi.fn()} />
        <BackupReminder />
        <BackupSettings />
      </>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(fake.calls("cancel_restore")).toHaveLength(1));
    await screen.findByText(errorText(problem), { selector: "p" });
    const message = errorText(problem);
    await screen.findByText(message, { selector: ".k-toast *", exact: false });
    expect(fake.calls("set_backup_target")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "重建计划" }));
    await screen.findByRole("button", { name: "开启" });
    expect(fake.calls("set_backup_target")[0].args).toEqual({ target: null });
    await waitFor(() => expect(screen.queryByText(message, { exact: false })).toBeNull());
  });

  it("旧页请求重建时计划已修好，显示回执里的备份位置", async () => {
    const reason: CommandError = { code: "backupIo", detail: "backup.json" };
    const fake = backend({
      backup_status: { ...empty, plan: { ...empty.plan, lastFailure: { at, reason, targetUnavailable: false } } },
      set_backup_target: withTarget,
      backup_preview: narrowed,
    });
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "重建计划" }));
    const location = await screen.findByRole("listitem", { name: "备份位置" });
    expect(location.textContent).toContain(withTarget.plan.target);
    expect(screen.queryByRole("button", { name: "开启" })).toBeNull();
    expect(fake.calls("set_backup_target")).toHaveLength(1);
  });

  it("keeps unrelated status errors local to settings", async () => {
    const problem: CommandError = { code: "system", detail: "offline" };
    backend({
      backup_status: () => {
        throw problem;
      },
    });
    render(
      <>
        <BackupReminder />
        <BackupSettings />
      </>,
    );
    await screen.findByText(errorText(problem), { selector: "p" });
    expect(screen.queryByRole("button", { name: "新建" })).toBeNull();
    expect(document.querySelector(".k-toast")).toBeNull();
  });

  it("shows a receipt write failure without claiming success", async () => {
    const reason: CommandError = { code: "backupIo", detail: "backup.json" };
    backend({
      backup_status: {
        ...withTarget,
        plan: { ...withTarget.plan, lastFailure: { at, reason, targetUnavailable: false } },
      },
      backup_preview: narrowed,
    });
    render(<BackupSettings />);
    expect((await screen.findByRole("alert")).textContent).toContain(errorText(reason));
    expect(screen.queryByText("已备份")).toBeNull();
  });

  it.each([false, true])(
    "coalesces rapid selections before starting a manual backup (start requested: %s)",
    async (startRequested) => {
      const initial: BackupStatus = {
        ...withTarget,
        plan: { ...withTarget.plan, selection: { kind: "libraries", ids: [], includeLinked: true } },
      };
      const saves: Array<() => void> = [];
      const fake = backend({
        backup_status: initial,
        backup_preview: narrowed,
        start_backup: null,
        set_backup_selection: (args) =>
          new Promise<BackupStatus>((resolve) => {
            saves.push(() =>
              resolve({
                ...initial,
                plan: { ...initial.plan, selection: args.selection },
              }),
            );
          }),
      });
      render(<BackupSettings />);
      const a = await screen.findByRole("checkbox", { name: "主库" });
      const b = screen.getByRole("checkbox", { name: "旧库" });
      fireEvent.click(a);
      await waitFor(() => expect(saves).toHaveLength(1));
      fireEvent.click(b);
      expect(a.getAttribute("aria-checked")).toBe("true");
      expect(b.getAttribute("aria-checked")).toBe("true");
      if (startRequested) fireEvent.click(screen.getByRole("button", { name: "备份" }));
      await act(() => emit("backup-status", initial));
      expect(saves).toHaveLength(1);
      expect(fake.calls("start_backup")).toHaveLength(0);
      expect(a.getAttribute("aria-checked")).toBe("true");
      expect(b.getAttribute("aria-checked")).toBe("true");
      await act(async () => saves[0]());
      await waitFor(() => expect(saves).toHaveLength(2));
      expect(fake.calls("start_backup")).toHaveLength(0);
      expect(a.getAttribute("aria-checked")).toBe("true");
      expect(b.getAttribute("aria-checked")).toBe("true");
      await act(async () => saves[1]());
      if (startRequested) await waitFor(() => expect(fake.calls("start_backup")).toHaveLength(1));
      expect(fake.calls("set_backup_selection").at(-1)?.args).toEqual({
        selection: { kind: "libraries", ids: ["A", "B"], includeLinked: true },
      });
      expect(a.getAttribute("aria-checked")).toBe("true");
      expect(b.getAttribute("aria-checked")).toBe("true");
    },
  );

  it("rolls back a failed selection save and allows retrying an empty selection", async () => {
    const initial: BackupStatus = {
      ...withTarget,
      plan: { ...withTarget.plan, selection: { kind: "libraries", ids: [], includeLinked: true } },
    };
    const fake = backend({
      backup_status: initial,
      backup_preview: narrowed,
      set_backup_selection: () => {
        throw new Error("save unavailable");
      },
    });
    render(<BackupSettings />);
    const a = await screen.findByRole("checkbox", { name: "主库" });
    fireEvent.click(a);
    await screen.findByRole("alert");
    expect(a.getAttribute("aria-checked")).toBe("false");
    fake.on("set_backup_selection", (args) => ({ ...initial, plan: { ...initial.plan, selection: args.selection } }));
    fireEvent.click(a);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(a.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(a);
    await waitFor(() =>
      expect(fake.calls("set_backup_selection").at(-1)?.args).toEqual({
        selection: { kind: "libraries", ids: [], includeLinked: true },
      }),
    );
    expect(a.getAttribute("aria-checked")).toBe("false");
  });

  it.each([
    [false, "会跳过"],
    [true, "备份无法完成"],
  ])("预览区分部分图库和全部图库无法读取（全部：%s）", async (allUnavailable, expected) => {
    const library = { id: "A", name: "主库" };
    backend({
      backup_status: withTarget,
      backup_preview: {
        ...narrowed,
        scope: {
          ...narrowed.scope,
          libraries: allUnavailable ? [library] : [library, { id: "B", name: "旧库" }],
        },
        estimate: { ...narrowed.estimate, unavailable: [{ library, reason: "暂时离线" }] },
      },
    });
    render(<BackupSettings />);
    expect(await screen.findByText(`「主库」暂时无法读取，${expected}：暂时离线`)).toBeTruthy();
  });

  it("备份结束后重新估计容量，进度事件不重复估计", async () => {
    const fake = backend({ backup_status: withTarget, backup_preview: narrowed });
    render(<BackupSettings />);
    await screen.findByText(/新原图 1 张/);
    for (const done of [0, 3, 10]) {
      await act(() => emit("backup-status", { ...withTarget, running: { done, total: 12 } }));
    }
    expect(fake.calls("backup_preview")).toHaveLength(1);
    let resolve!: (preview: BackupPreview) => void;
    fake.on(
      "backup_preview",
      () =>
        new Promise<BackupPreview>((r) => {
          resolve = r;
        }),
    );
    await act(() => emit("backup-status", withTarget));
    await waitFor(() => expect(fake.calls("backup_preview")).toHaveLength(2));
    expect(screen.queryByText(/新原图 1 张/)).toBeNull();
    await act(async () =>
      resolve({ ...narrowed, estimate: { ...narrowed.estimate, newBytes: 524288, newOriginals: 0 } }),
    );
    expect(await screen.findByText(/这次新写入 512 KB（新原图 0 张）/)).toBeTruthy();
  });

  it("备份失败后估计出错时不保留旧容量", async () => {
    const fake = backend({ backup_status: withTarget, backup_preview: narrowed });
    render(<BackupSettings />);
    await screen.findByText(/新原图 1 张/);
    await act(() => emit("backup-status", { ...withTarget, running: { done: 1, total: 12 } }));
    fake.on("backup_preview", () => {
      throw new Error("preview unavailable");
    });
    await act(() =>
      emit("backup-status", {
        ...withTarget,
        plan: { ...withTarget.plan, lastFailure: { at, reason: "interrupted", targetUnavailable: false } },
      }),
    );
    await waitFor(() => expect(fake.calls("backup_preview")).toHaveLength(2));
    expect(screen.queryByText(/新原图 1 张/)).toBeNull();
    expect(await screen.findAllByRole("alert")).toHaveLength(2);
  });

  it("备份前尚未返回的估计不能覆盖结束后的估计", async () => {
    let resolve!: (preview: BackupPreview) => void;
    const fake = backend({
      backup_status: withTarget,
      backup_preview: () =>
        new Promise<BackupPreview>((r) => {
          resolve = r;
        }),
    });
    render(<BackupSettings />);
    await waitFor(() => expect(fake.calls("backup_preview")).toHaveLength(1));
    await act(() => emit("backup-status", { ...withTarget, running: { done: 1, total: 12 } }));
    fake.on("backup_preview", { ...narrowed, estimate: { ...narrowed.estimate, newBytes: 524288, newOriginals: 0 } });
    await act(() => emit("backup-status", withTarget));
    await screen.findByText(/新原图 0 张/);
    await act(async () => resolve(narrowed));
    expect(screen.queryByText(/新原图 1 张/)).toBeNull();
    expect(screen.getByText(/新原图 0 张/)).toBeTruthy();
  });

  it("还没有备份目标时只有一行“开启”，选好的目录交给核心保存后展开", async () => {
    const fake = backend({
      backup_status: empty,
      set_backup_target: withTarget,
      backup_preview: { ...narrowed, scope: { ...narrowed.scope, uncovered: [] } },
    });
    window.__KINSHOKO_TEST_PICKS__ = ["E:\\备份"];
    render(<BackupSettings />);

    const off = await screen.findByRole("listitem", { name: "自动备份" });
    expect(off.textContent).toMatch(/未开启/);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "备份" })).toBeNull();
    expect(fake.calls("backup_preview")).toHaveLength(0);
    fireEvent.click(within(off).getByRole("button", { name: "开启" }));
    await waitFor(() => expect(screen.getByRole("listitem", { name: "备份位置" }).textContent).toContain("E:\\备份"));
    await waitFor(() => expect(fake.calls("backup_preview")).toHaveLength(1));
    expect(fake.calls("set_backup_target")[0]?.args).toEqual({ target: "E:\\备份" });
    expect(screen.getByText(/10月5日 08:00$/)).toBeTruthy();
    expect(screen.getByText("已备份")).toBeTruthy();
  });

  it("已设置的备份位置离线时仍估算容量，关闭后不再扫描", async () => {
    const fake = backend({ backup_status: withTarget, backup_preview: { ...narrowed, targetAvailable: false } });
    render(<BackupSettings />);
    await screen.findByText(/备份位置现在不在，按全部需要复制估计/);
    expect(fake.calls("backup_preview")).toHaveLength(1);

    await act(() => emit("backup-status", empty));
    await screen.findByRole("button", { name: "开启" });
    expect(fake.calls("backup_preview")).toHaveLength(1);
  });

  it("按库缩小范围时列出带上的参考组、没覆盖的内容与容量", async () => {
    const fake = backend({
      backup_status: withTarget,
      set_backup_selection: (args) => ({ ...withTarget, plan: { ...withTarget.plan, selection: args.selection } }),
      backup_preview: narrowed,
    });
    render(<BackupSettings />);

    await chooseOption(await screen.findByRole("combobox", { name: "备份范围" }), "所选图库");
    const main = await screen.findByRole("checkbox", { name: "主库" });
    fireEvent.click(main);
    await waitFor(() => expect(main.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(screen.getByRole("checkbox", { name: "带上参考组引用的图库" }));
    await waitFor(() =>
      expect(fake.calls("set_backup_selection").at(-1)?.args).toEqual({
        selection: { kind: "libraries", ids: ["A"], includeLinked: false },
      }),
    );
    expect(await screen.findByText(/参考组「眼睛参考」引用的「旧库」不在这次备份里/)).toBeTruthy();
    expect(screen.getByText(/约 30 MB，这次新写入 2 MB（新原图 1 张）/)).toBeTruthy();
  });

  it("重新估算时保留旧预览并降低文字强调度，直到新结果返回", async () => {
    const selected: BackupStatus = {
      ...withTarget,
      plan: { ...withTarget.plan, selection: { kind: "libraries", ids: ["A"], includeLinked: true } },
    };
    const fake = backend({
      backup_status: selected,
      set_backup_selection: (args) => ({ ...selected, plan: { ...selected.plan, selection: args.selection } }),
      backup_preview: { ...narrowed, targetFreeBytes: 1 },
    });
    render(
      <div className="k-settings">
        <BackupSettings />
      </div>,
    );
    const oldEstimate = await screen.findByText(/新原图 1 张/);
    const oldWarning = screen.getByText(/备份位置空间不足/);
    const preview = screen.getByRole("group", { name: "备份内容" });
    const mutedSelector = '.k-settings .backup-preview[aria-hidden="true"]';
    let resolve!: (preview: BackupPreview) => void;
    fake.on(
      "backup_preview",
      () =>
        new Promise<BackupPreview>((r) => {
          resolve = r;
        }),
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "旧库" }));
    const estimating = await screen.findByText("正在估算…");
    expect(fake.calls("backup_preview").at(-1)?.args).toEqual({
      selection: { kind: "libraries", ids: ["A", "B"], includeLinked: true },
    });
    expect(oldEstimate.isConnected).toBe(true);
    expect(getComputedStyle(preview).visibility).toBe("visible");
    expect(screen.queryByRole("group", { name: "备份内容" })).toBeNull();
    expect(isInaccessible(oldEstimate)).toBe(true);
    expect(isInaccessible(oldWarning)).toBe(true);
    expect(isInaccessible(estimating)).toBe(false);
    expect(preview.getAttribute("aria-hidden")).toBe("true");
    expect(preview.matches(mutedSelector)).toBe(true);
    expect(cssRule(settingsCss, mutedSelector).color).toBe("color-mix(in srgb, var(--ink-2) 90%, var(--bg))");
    expect(cssRule(settingsCss, `${mutedSelector} .is-warn`).color).toBe("inherit");
    expect(settingsCss).not.toMatch(/\.backup-preview\s*\{[^}]*\bcolor\s*:/);

    await act(async () => resolve({ ...narrowed, estimate: { ...narrowed.estimate, newOriginals: 2 } }));
    const newEstimate = await screen.findByText(/新原图 2 张/);
    expect(newEstimate.parentElement).toBe(preview);
    expect(screen.getByRole("group", { name: "备份内容" })).toBe(preview);
    expect(isInaccessible(newEstimate)).toBe(false);
    expect(screen.queryByText(/备份位置空间不足/)).toBeNull();
    expect(preview.getAttribute("aria-hidden")).toBeNull();
    expect(preview.matches(mutedSelector)).toBe(false);
  });

  it("可以马上备份；备份进行中显示进度", async () => {
    const fake = backend({ backup_status: withTarget, backup_preview: narrowed, start_backup: null });
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "备份" }));
    await waitFor(() => expect(fake.calls("start_backup").length > 0).toBe(true));
    cleanup();

    backend({ backup_status: { ...withTarget, running: { done: 3, total: 10 } }, backup_preview: narrowed });
    render(<BackupSettings />);
    expect(await screen.findByText("正在备份：原图 3 / 10")).toBeTruthy();
    expect((screen.getByRole("button", { name: "备份" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("从备份位置的历史里挑日期恢复，之后显示往返检查结果", async () => {
    const snapshot: SnapshotSummary = {
      id: "20261005-080000-abcdef",
      createdAt: at,
      libraries: [{ id: "A", name: "主库" }],
      groups: [{ id: "g1", name: "眼睛参考" }],
      skipped: [],
    };
    const earlier = { ...at, unixMs: at.unixMs - 4 * 86_400_000 };
    const report: RestoreReport = {
      snapshotId: snapshot.id,
      libraries: [
        { oldId: "A", library: { id: "A2", name: "主库（恢复）", root: "F:\\恢复\\主库（恢复 2026-10-06）" } },
      ],
      groups: [{ oldId: "g1", id: "g2", name: "眼睛参考", createdAt: 0 }],
      check: {
        originals: { checked: 12, problems: [] },
        curation: { checked: 20, problems: [] },
        groups: { checked: 1, problems: [] },
      },
      unregistered: null,
    };
    const fake = backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      backup_snapshots: listed([snapshot, { ...snapshot, id: "20261001-080000-abcdef", createdAt: earlier }]),
      restore_backup: report,
    });
    window.__KINSHOKO_TEST_PICKS__ = ["F:\\恢复"];
    render(<BackupSettings />);

    fireEvent.click(await screen.findByRole("button", { name: "历史" }));
    fireEvent.click(await screen.findByRole("button", { name: /^恢复 .*10月5日 08:00 的备份$/ }));
    expect(await screen.findByText("已恢复 1 个图库")).toBeTruthy();
    expect(screen.getByText("原图 12 张，已核对一致")).toBeTruthy();
    expect(screen.getByText(/主库（恢复）/)).toBeTruthy();
    expect(fake.calls("restore_backup")[0]?.args).toEqual({
      snapshotId: snapshot.id,
      into: "F:\\恢复",
    });
  });

  it("页面保持挂载时推送 workspace-changed，实时更新新增和改名后的图库名单", async () => {
    const initial: BackupStatus = {
      ...withTarget,
      plan: { ...withTarget.plan, selection: { kind: "libraries", ids: ["A"], includeLinked: true } },
    };
    const fake = backend({ backup_status: initial, backup_preview: narrowed });
    render(<BackupSettings />);

    const main = await screen.findByRole("checkbox", { name: "主库" });
    expect(main.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "旧库" }).getAttribute("aria-checked")).toBe("false");
    const readsBefore = fake.calls("registered_libraries").length;

    await act(async () => {
      await emit("workspace-changed", {
        revision: "r2",
        libraries: [
          { library: { id: "A", name: "主力库", root: "D:\\主库" }, unavailable: null },
          { library: { id: "B", name: "旧库", root: "D:\\旧库" }, unavailable: null },
          { library: { id: "C", name: "新库", root: "D:\\新库" }, unavailable: null },
        ],
      });
    });

    expect(screen.queryByRole("checkbox", { name: "主库" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "主力库" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "旧库" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("checkbox", { name: "新库" }).getAttribute("aria-checked")).toBe("false");
    expect(fake.calls("registered_libraries")).toHaveLength(readsBefore);
  });

  it("初读图库名单失败时只通过 errorText 报一次错、不覆写现有范围，重读成功后恢复", async () => {
    const failure: CommandError = { code: "io", detail: "注册表被占用" };
    const fake = backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      set_backup_selection: (args) => ({ ...withTarget, plan: { ...withTarget.plan, selection: args.selection } }),
      registered_libraries: () => Promise.reject(failure),
    });
    render(
      <ToastProvider>
        <BackupReminder />
        <BackupFileSettings />
        <BackupSettings />
      </ToastProvider>,
    );

    const expected = errorText(failure);
    expect(await screen.findByText(expected)).toBeTruthy();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(document.querySelectorAll(".k-toast")).toHaveLength(0);

    // 同一份失败在状态刷新重渲染时不重复刷屏，也不覆写现有范围。
    await act(() => emit("backup-status", withTarget));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(fake.calls("set_backup_selection")).toEqual([]);

    // 名单失败时点选“所选图库”不能把现有范围覆写为空 ids。
    await chooseOption(screen.getByRole("combobox", { name: "备份范围" }), "所选图库");
    expect(screen.getByRole("option", { name: "所选图库" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await act(async () => {});
    expect(fake.calls("set_backup_selection")).toEqual([]);
    expect(screen.getByRole("combobox", { name: "备份范围" }).getAttribute("data-value")).toBe("all");

    // 恢复后端并触发重读：报错消失，名单恢复可选。
    fake.on("registered_libraries", [
      { library: { id: "A", name: "主库", root: "D:\\主库" }, unavailable: null },
      { library: { id: "B", name: "旧库", root: "D:\\旧库" }, unavailable: null },
    ]);
    await act(async () => {
      invalidateRegisteredLibraries();
    });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    await chooseOption(screen.getByRole("combobox", { name: "备份范围" }), "所选图库");
    expect(await screen.findByRole("checkbox", { name: "主库" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "旧库" })).toBeTruthy();
  });

  it("已有指定图库范围时初读名单失败不覆写为空 ids，重读成功后保留原勾选", async () => {
    const failure: CommandError = { code: "io", detail: "读取登记失败" };
    const initial: BackupStatus = {
      ...withTarget,
      plan: { ...withTarget.plan, selection: { kind: "libraries", ids: ["A"], includeLinked: true } },
    };
    const fake = backend({
      backup_status: initial,
      backup_preview: narrowed,
      registered_libraries: () => Promise.reject(failure),
    });
    render(<BackupSettings />);

    expect(await screen.findByText(errorText(failure))).toBeTruthy();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(fake.calls("set_backup_selection")).toEqual([]);

    fake.on("registered_libraries", [
      { library: { id: "A", name: "主库", root: "D:\\主库" }, unavailable: null },
      { library: { id: "B", name: "旧库", root: "D:\\旧库" }, unavailable: null },
    ]);
    await act(async () => {
      invalidateRegisteredLibraries();
    });
    const main = await screen.findByRole("checkbox", { name: "主库" });
    expect(main.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "旧库" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fake.calls("set_backup_selection")).toEqual([]);
  });

  it("名单恢复时不误清文案相同的后续操作错误，仅清除名单自身错误", async () => {
    const librariesFailure = new Error("registry failed");
    const backupFailure = new Error("backup failed");
    const expectedText = errorText(backupFailure);
    expect(errorText(librariesFailure)).toBe(expectedText);

    const fake = backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      registered_libraries: () => Promise.reject(librariesFailure),
      start_backup: () => Promise.reject(backupFailure),
    });
    render(<BackupSettings />);

    expect(await screen.findByText(expectedText)).toBeTruthy();

    // 随后启动备份失败且产出相同的 errorText() 文案。
    fireEvent.click(screen.getByRole("button", { name: "备份" }));
    await waitFor(() => expect(fake.calls("start_backup")).toHaveLength(1));
    expect(screen.getByRole("alert").textContent).toBe(expectedText);

    // 名单镜像恢复成功：当前错误属于后续备份操作，不能被误清。
    fake.on("registered_libraries", [
      { library: { id: "A", name: "主库", root: "D:\\主库" }, unavailable: null },
      { library: { id: "B", name: "旧库", root: "D:\\旧库" }, unavailable: null },
    ]);
    await act(async () => {
      invalidateRegisteredLibraries();
    });
    await waitFor(() => expect(fake.calls("registered_libraries")).toHaveLength(2));
    expect(screen.getByRole("alert").textContent).toBe(expectedText);

    // 若随后当前错误确属名单读取，则名单恢复时正常清除。
    fake.on("registered_libraries", () => Promise.reject(new Error("registry failed again")));
    await act(async () => {
      invalidateRegisteredLibraries();
    });
    await waitFor(() => expect(fake.calls("registered_libraries")).toHaveLength(3));
    expect(screen.getByRole("alert").textContent).toBe(expectedText);

    fake.on("registered_libraries", [
      { library: { id: "A", name: "主库", root: "D:\\主库" }, unavailable: null },
      { library: { id: "B", name: "旧库", root: "D:\\旧库" }, unavailable: null },
    ]);
    await act(async () => {
      invalidateRegisteredLibraries();
    });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("图库所在的硬盘没插时", () => {
  // 备份日期跨年后会带上年份：日期固定在最近一次备份的第二天正午。
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 6, 12) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const day = 86_400_000;
  // 硬盘没接上时备份写进清单的原因：数据库文件不在（core `Library::inspect`）。
  const unplugged: { reason: CommandError } = { reason: { code: "notALibrary", path: "F:\\旧库" } };
  const old = { id: "B", name: "旧库" };
  const main = { id: "A", name: "主库" };
  const snapshot = (
    id: string,
    daysAgo: number,
    libraries: { id: string; name: string }[],
    skipped: (typeof old)[] = [],
  ) =>
    ({
      id,
      createdAt: { ...at, unixMs: at.unixMs - daysAgo * day },
      libraries,
      groups: [],
      skipped: skipped.map((library) => ({ library, ...unplugged })),
    }) satisfies SnapshotSummary;
  const history = [snapshot("s0", 0, [main], [old]), snapshot("s1", 1, [main], [old]), snapshot("s2", 2, [main, old])];

  it("换了备份位置就收起原来的历史，迟到的存放位置也不能用来恢复", async () => {
    const into = Promise.withResolvers<string>();
    const fake = backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      backup_snapshots: listed(history),
      pick_folder: () => into.promise,
      restore_backup: () => Promise.reject({ code: "restoreCancelled" }),
    });
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "历史" }));
    fireEvent.click(await screen.findByRole("button", { name: "恢复 10月3日 08:00 的备份" }));
    await waitFor(() => expect(fake.calls("pick_folder")).toHaveLength(1));

    await act(() => emit("backup-status", { ...empty, plan: { ...empty.plan, target: "G:/新位置" } }));
    expect(screen.getByRole("listitem", { name: "备份位置" }).textContent).toContain("G:/新位置");
    expect.soft(screen.queryByRole("button", { name: "恢复 10月3日 08:00 的备份" })).toBeNull();
    await act(async () => into.resolve("F:/恢复"));
    expect(fake.calls("restore_backup")).toEqual([]);
  });

  it("换走又换回后，早先读取的唯一日期不再弹出存放位置", async () => {
    const pending = Promise.withResolvers<ReturnType<typeof listed>>();
    const initial = { ...empty, plan: { ...empty.plan, target: "E:/旧位置" } };
    const fake = backend({
      backup_status: initial,
      backup_preview: narrowed,
      backup_snapshots: () => pending.promise,
      pick_folder: null,
    });
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "历史" }));
    await waitFor(() => expect(fake.calls("backup_snapshots")).toHaveLength(1));
    await act(() => emit("backup-status", { ...empty, plan: { ...empty.plan, target: "G:/新位置" } }));
    await act(() => emit("backup-status", initial));
    await act(async () => pending.resolve(listed([history[0]])));
    expect(fake.calls("pick_folder")).toEqual([]);
    expect(fake.calls("restore_backup")).toEqual([]);
  });

  it("上次备份跳过的图库写出它还能恢复到哪天", async () => {
    backend({ backup_status: withTarget, backup_preview: narrowed, backup_snapshots: listed(history) });
    render(<BackupSettings />);
    expect(
      await screen.findByText("「旧库」没备份上（找不到它，硬盘可能没接上），能恢复到 10月3日 08:00"),
    ).toBeTruthy();
    expect(screen.queryByText(/「主库」没备份上/)).toBeNull();
    expect(screen.queryByText("已备份")).toBeNull();
  });

  it("从没备份上的图库写还没有能恢复的备份", async () => {
    backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      backup_snapshots: listed([snapshot("s0", 0, [main], [old])]),
    });
    render(<BackupSettings />);
    expect(await screen.findByText("「旧库」没备份上（找不到它，硬盘可能没接上），还没有能恢复的备份")).toBeTruthy();
  });

  it("都备份上时不多显示", async () => {
    const fake = backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      backup_snapshots: listed([history[2]]),
    });
    render(<BackupSettings />);
    await waitFor(() => expect(fake.calls("backup_snapshots").length).toBe(1));
    expect(screen.queryByText(/没备份上/)).toBeNull();
  });

  it("读不到备份位置时说出来，不显示已备份", async () => {
    const fake = backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      backup_snapshots: () => {
        throw { code: "backupTargetUnavailable", path: "E:\\备份" } satisfies CommandError;
      },
    });
    render(<BackupSettings />);
    expect(await screen.findByText(/备份位置不在：E:\\备份/)).toBeTruthy();
    expect(fake.calls("backup_snapshots").length).toBeGreaterThan(0);
    expect(screen.queryByText("已备份")).toBeNull();
  });

  it("历史里列出每个图库能恢复到哪天，每个日期写出跳过的图库", async () => {
    backend({ backup_status: withTarget, backup_preview: narrowed, backup_snapshots: listed(history) });
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "历史" }));
    const points = await screen.findByRole("list", { name: "各图库能恢复到" });
    expect(within(points).getByText("主库").closest("li")?.textContent).toContain("10月5日 08:00");
    expect(within(points).getByText("旧库").closest("li")?.textContent).toContain("10月3日 08:00");
    const dates = screen.getByRole("list", { name: "备份日期" });
    const newest = within(dates).getByRole("button", { name: "恢复 10月5日 08:00 的备份" }).closest("li");
    expect(newest?.textContent).toContain("跳过「旧库」");
    const full = within(dates).getByRole("button", { name: "恢复 10月3日 08:00 的备份" }).closest("li");
    expect(full?.textContent).not.toContain("跳过");
  });

  const broken: UnreadableSnapshot = {
    id: "20261005-080000-abcdef",
    createdAt: at,
    reason: { code: "manifestDamaged", detail: "EOF" },
  };

  it("只剩一个能恢复的日期时，读不了的日期照样列出来，不直接恢复剩下的那天", async () => {
    const fake = backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      backup_snapshots: {
        snapshots: [snapshot("s1", 1, [main])],
        unreadable: [
          broken,
          { id: "20261005-080000-abcdef - 副本", createdAt: null, reason: { code: "snapshotManifestMismatch" } },
        ],
      },
    });
    window.__KINSHOKO_TEST_PICKS__ = ["F:\\恢复"];
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "历史" }));
    const dates = await screen.findByRole("list", { name: "备份日期" });
    expect(within(dates).getByText("10月5日 08:00 的备份无法恢复：这份记录已损坏")).toBeTruthy();
    expect(
      within(dates).getByText("20261005-080000-abcdef - 副本 的备份无法恢复：备份记录与所选日期不符"),
    ).toBeTruthy();
    expect(within(dates).getAllByRole("button")).toHaveLength(1);
    expect(fake.calls("restore_backup")).toEqual([]);
    expect(window.__KINSHOKO_TEST_PICKS__).toHaveLength(1);
  });

  it("全部日期都读不了时说出原因，不说还没有备份", async () => {
    backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      backup_snapshots: { snapshots: [], unreadable: [broken] },
    });
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "历史" }));
    expect(await screen.findByText(/10月5日 08:00 的备份无法恢复/)).toBeTruthy();
    expect(screen.queryByText("备份位置里还没有完整的备份。")).toBeNull();
  });

  it("上次备份的那份读不了时不显示已备份，也不把更早那份跳过的图库算进来", async () => {
    const fake = backend({
      backup_status: withTarget,
      backup_preview: narrowed,
      backup_snapshots: { snapshots: [snapshot("s1", 1, [main], [old])], unreadable: [broken] },
    });
    render(<BackupSettings />);
    await waitFor(() => expect(fake.calls("backup_snapshots").length).toBe(1));
    await waitFor(() => expect(screen.queryByText("已备份")).toBeNull());
    expect(screen.queryByText(/没备份上/)).toBeNull();
  });
});

describe("备份提醒", () => {
  it("启动时上次备份和轻提示都只显示磁盘写满的原图合计", async () => {
    backend({
      backup_preview: narrowed,
      backup_status: {
        ...withTarget,
        plan: {
          ...withTarget.plan,
          lastFailure: {
            at,
            reason: {
              code: "backupProblems",
              problems: ["hash-1", "hash-2"].map(
                (file): CommandError => ({
                  code: "backupOriginalProblem",
                  name: "主库",
                  file,
                  cause: { code: "backupTargetDiskFull" },
                }),
              ),
            },
            targetUnavailable: false,
          },
        },
      },
    });
    render(
      <>
        <BackupReminder />
        <BackupSettings />
      </>,
    );
    const row = (await screen.findByText("上次备份")).closest("li")!;
    const title = "备份没有完成：2 张原图未备份：备份磁盘空间不足";
    await screen.findByText(title, { selector: ".k-toast *" });
    expect(within(row).getByRole("alert").textContent).toContain("2 张原图未备份：备份磁盘空间不足");
  });

  it("备份目标不在时提醒，下次再试", async () => {
    backend({
      backup_status: {
        ...withTarget,
        plan: {
          ...withTarget.plan,
          lastFailure: { at, reason: "备份位置不在：E:\\备份。请接上移动盘", targetUnavailable: true },
        },
      },
    });
    render(<BackupReminder />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/备份没有完成.*下次退出或空闲时再试/);
    expect(alert.textContent).toMatch(/请接上移动盘/);
  });

  it("在窗口里是一条出错轻提示，不再是横幅（#388）", async () => {
    backend({
      backup_status: {
        ...withTarget,
        plan: { ...withTarget.plan, lastFailure: { at, reason: "备份目标不在", targetUnavailable: true } },
      },
    });
    render(
      <>
        <BackupReminder />
      </>,
    );
    const title = (await screen.findAllByText("备份没有完成：备份目标不在")).find((node) => node.closest(".k-toast"))!;
    expect(title.closest(".k-toast")?.getAttribute("data-tone")).toBe("error");
    expect(title.closest(".k-toast")?.textContent).toContain("下次退出或空闲时再试");
    expect(document.querySelectorAll(".k-toast")).toHaveLength(1);
  });

  it("提醒重新挂载时不叠出重复的出错提示", async () => {
    backend({
      backup_status: {
        ...withTarget,
        plan: { ...withTarget.plan, lastFailure: { at, reason: "备份目标不在", targetUnavailable: true } },
      },
    });
    const view = render(
      <>
        <BackupReminder key="a" />
      </>,
    );
    await waitFor(() => expect(document.querySelectorAll(".k-toast")).toHaveLength(1));
    view.rerender(
      <>
        <BackupReminder key="b" />
      </>,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    await waitFor(() => expect(document.querySelectorAll(".k-toast:not([data-ending-style])")).toHaveLength(1));
  });

  it("没有失败时不打扰", async () => {
    const fake = backend({ backup_status: withTarget });
    render(<BackupReminder />);
    await waitFor(() => expect(fake.calls("backup_status").length > 0).toBe(true));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("设置恢复回执", () => {
  const source = "E:/备份";
  const invalid = `${source}/kinshoko-backup`;
  const into = "F:/恢复";
  const point: SnapshotSummary = {
    id: "older",
    createdAt: at,
    libraries: [{ id: "A", name: "主库" }],
    groups: [],
    skipped: [],
  };
  const latest = { ...point, id: "newer", createdAt: { ...at, unixMs: at.unixMs + 86_400_000 } };
  const dates = listed([latest, point]);
  const checked = { checked: 1, problems: [] };
  const report: RestoreReport = {
    snapshotId: point.id,
    libraries: [{ oldId: "A", library: { id: "A2", name: "主库（恢复）", root: `${into}/主库（恢复）` } }],
    groups: [],
    check: { originals: checked, curation: checked, groups: { checked: 0, problems: [] } },
    unregistered: null,
  };
  const oldDate = /^恢复 .*10月5日 08:00 的备份$/;
  const restored = /^所选备份：.*10月5日 08:00$/;
  const status = {
    ...withTarget,
    plan: { ...withTarget.plan, target: source, lastSuccess: latest.createdAt, lastSnapshot: latest.id },
  };

  function chooseFolder(picks: string[]) {
    window.__KINSHOKO_TEST_PICKS__ = picks;
    const page = render(
      <ToastProvider>
        <BackupFileSettings />
      </ToastProvider>,
    );
    const choose = screen.getByRole("button", { name: "选文件夹" });
    fireEvent.click(choose);
    return { page, choose };
  }

  it("同编号回执没有时间，只标明选择时列表中的日期，跨年同月同日可区分", async () => {
    const previous = { ...point, id: "previous", createdAt: { ...at, unixMs: Date.UTC(2025, 9, 5) } };
    const fake = backend({
      backup_status: empty,
      backup_source_snapshots: listed([point, previous]),
      restore_backup_source: { ...report, check: { ...report.check, originals: { checked: 5, problems: [] } } },
    });
    chooseFolder([source, into]);
    const selected = await screen.findByRole("button", { name: /^恢复 (2026年)?10月5日 08:00 的备份$/ });
    expect(screen.getByRole("button", { name: "恢复 2025年10月5日 08:00 的备份" })).not.toBe(selected);
    // 列出后同一编号的清单时间改变。成功回执只有编号，无法核实磁盘上的新时间。
    fake.on("backup_source_snapshots", listed([{ ...point, createdAt: { ...at, unixMs: Date.UTC(2026, 9, 8) } }]));
    fireEvent.click(selected);
    await screen.findByText("已恢复 1 个图库");
    expect(screen.getByText(/^所选备份：(2026年)?10月5日 08:00$/)).toBeTruthy();
    expect(fake.calls("backup_source_snapshots")).toHaveLength(1);
    expect(screen.queryByText(/恢复自|10月8日/)).toBeNull();
    expect(fake.calls("restore_backup_source").map((c) => c.args)).toEqual([{ source, snapshotId: point.id, into }]);
  });

  it.each(["选文件夹", "历史"])("%s：同一天改选位置恢复成功后，收起上次的位置错误", async (entry) => {
    const folder = entry === "选文件夹";
    const restore = async ({ into: target }: { into: string }) => {
      if (target === invalid) throw { code: "restoreIntoBackup" };
      if (target === "G:/离线") throw { code: "backupIo", detail: "G:/离线/diagnostic" };
      return report;
    };
    const fake = backend({
      backup_status: status,
      backup_preview: narrowed,
      backup_snapshots: dates,
      backup_source_snapshots: dates,
      restore_backup: restore,
      restore_backup_source: restore,
      start_backup: () => Promise.reject({ code: "backupTargetDiskFull" }),
    });
    window.__KINSHOKO_TEST_PICKS__ = [...(folder ? [source] : []), invalid, null, "G:/离线", into];
    render(<ToastProvider>{folder ? <BackupFileSettings /> : <BackupSettings />}</ToastProvider>);
    if (!folder) {
      fireEvent.click(await screen.findByRole("button", { name: "备份" }));
      await screen.findByText("备份磁盘空间不足");
    }
    fireEvent.click(await screen.findByRole("button", { name: entry }));
    const date = await screen.findByRole("button", { name: oldDate });
    fireEvent.click(date);
    const message = errorText({ code: "restoreIntoBackup" });
    await screen.findByText(message);
    const requests = () => fake.calls(folder ? "restore_backup_source" : "restore_backup").map((c) => c.args);
    await act(async () => fireEvent.click(date));
    expect(requests()).toHaveLength(1);
    expect(screen.queryByText(message)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^恢复 .*10月6日 08:00 的备份$/ }));
    await screen.findByText("无法读写备份");
    expect(document.body.textContent).not.toContain("G:/离线");
    expect(screen.queryByText(/^所选备份：/)).toBeNull();
    fireEvent.click(date);
    await screen.findByText("已恢复 1 个图库");
    const extra = folder ? { source } : {};
    expect(requests()).toEqual([
      { ...extra, snapshotId: point.id, into: invalid },
      { ...extra, snapshotId: latest.id, into: "G:/离线" },
      { ...extra, snapshotId: point.id, into },
    ]);
    expect(screen.queryByText("无法读写备份")).toBeNull();
    expect(screen.getByText(restored)).toBeTruthy();
    if (!folder) expect(screen.getByText("备份磁盘空间不足")).toBeTruthy();
  });

  it.each([
    { reason: "回执是另一份", list: dates, id: latest.id },
    { reason: "回执未列出", list: dates, id: "unknown" },
    { reason: "编号缺失", list: listed([{ ...point, id: "" }]), id: "" },
    { reason: "时间异常", list: listed([{ ...point, createdAt: { ...at, unixMs: 1e18 } }]), id: point.id },
    { reason: "时区异常", list: listed([{ ...point, createdAt: { ...at, offsetMinutes: 9999 } }]), id: point.id },
    {
      reason: "同一编号还有损坏记录",
      list: {
        snapshots: [point],
        unreadable: [
          { id: point.id, createdAt: latest.createdAt, reason: { code: "snapshotManifestMismatch" } as const },
        ],
      },
      id: point.id,
    },
  ])("$reason 时保留恢复结果，不猜日期", async ({ list, id }) => {
    backend({
      backup_status: empty,
      backup_source_snapshots: list,
      restore_backup_source: { ...report, snapshotId: id },
    });
    chooseFolder([source, into]);
    if (list.snapshots.length + list.unreadable.length > 1)
      fireEvent.click(await screen.findByRole("button", { name: oldDate }));
    await screen.findByText("已恢复 1 个图库");
    expect(screen.getByRole("region", { name: "恢复结果" }).textContent).toContain("主库（恢复）");
    expect(screen.queryByText(/^所选备份：/)).toBeNull();
  });

  it("换来源时旧读取失败迟到，不冲掉新来源同编号的正确日期", async () => {
    const pending = Promise.withResolvers<typeof dates>();
    const fake = backend({
      backup_status: empty,
      backup_source_snapshots: ({ source: path }) => (path === source ? pending.promise : listed([point])),
      restore_backup_source: report,
    });
    const { choose } = chooseFolder([source, "H:/新来源", into]);
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));
    fireEvent.click(choose);
    await screen.findByText("已恢复 1 个图库");
    await act(async () => pending.reject({ code: "backupFolderRequired" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(restored)).toBeTruthy();
    expect(fake.calls("restore_backup_source").map((c) => c.args)).toEqual([
      { source: "H:/新来源", snapshotId: point.id, into },
    ]);
  });

  it.each(["成功", "失败"])("历史切换位置后，旧恢复的%s回执不留在新位置", async (outcome) => {
    const pending = Promise.withResolvers<RestoreReport>();
    const fake = backend({
      backup_status: status,
      backup_preview: narrowed,
      backup_snapshots: dates,
      restore_backup: () => pending.promise,
    });
    window.__KINSHOKO_TEST_PICKS__ = [into];
    render(<BackupSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "历史" }));
    fireEvent.click(await screen.findByRole("button", { name: oldDate }));
    await waitFor(() => expect(fake.calls("restore_backup")).toHaveLength(1));
    await act(() => emit("backup-status", { ...status, plan: { ...status.plan, target: "H:/新来源" } }));
    await act(async () =>
      outcome === "成功" ? pending.resolve(report) : pending.reject({ code: "restoreIntoBackup" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/^(已恢复|所选备份：)/)).toBeNull();
    expect(screen.getByRole("listitem", { name: "备份位置" }).textContent).toContain("H:/新来源");
  });

  it("退出设置再从导入卡恢复，旧设置读取失败不影响导入卡自己的通知", async () => {
    const pending = Promise.withResolvers<typeof dates>();
    const fake = backend({
      backup_status: empty,
      backup_source_snapshots: ({ source: path }) => (path === source ? pending.promise : listed([point])),
      restore_backup_source: report,
    });
    const done = vi.fn();
    const { page } = chooseFolder([source, into]);
    await waitFor(() => expect(fake.calls("backup_source_snapshots")).toHaveLength(1));
    page.rerender(
      <ToastProvider>
        <BackupCards paths={["H:/导入卡"]} onDone={done} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "恢复…" }));
    await screen.findByText(/已恢复为新图库/);
    await act(async () => pending.reject({ code: "restoreIntoBackup" }));
    expect(done).toHaveBeenCalledWith("H:/导入卡");
    expect(screen.queryByText(/所选备份：|请选择自动备份文件夹/)).toBeNull();
    expect(fake.calls("restore_backup_source").map((c) => c.args)).toEqual([
      { source: "H:/导入卡", snapshotId: point.id, into },
    ]);
  });

  it.each([
    { code: "backupTargetUnavailable", path: source },
    { code: "message", message: source + "/diagnostic" },
  ] satisfies CommandError[])("读取来源失败（$code）不外露路径，重新选择后收起错误", async (problem) => {
    const fake = backend({
      backup_status: empty,
      backup_source_snapshots: () => Promise.reject(problem),
    });
    const { choose } = chooseFolder([source, "H:/其他"]);
    const warning = await screen.findByRole("alert");
    expect(warning.textContent).not.toContain(source);
    fake.on("backup_source_snapshots", dates);
    fireEvent.click(choose);
    await screen.findByRole("button", { name: oldDate });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("目标被占用且回退未完成时保留两个原因，省略路径和诊断", async () => {
    const error: CommandError = {
      code: "snapshotIncomplete",
      cause: {
        code: "restoreRollbackIncomplete",
        cause: { code: "notEmpty", path: into },
        rollback: { code: "backupIo", detail: "synthetic diagnostic" },
      },
    };
    backend({
      backup_status: empty,
      backup_source_snapshots: listed([point]),
      restore_backup_source: () => Promise.reject(error),
    });
    chooseFolder([source, into]);
    const warning = (await screen.findByRole("alert")).textContent;
    expect(warning).toContain("所选位置不是空文件夹");
    expect(warning).toContain("未能完全撤销");
    expect(warning).toContain("无法读写备份");
    expect(warning).not.toContain(into);
    expect(warning).not.toContain("synthetic diagnostic");
  });

  it("恢复后补登记只加入列表，保留备份时间和新图库位置", async () => {
    const library = report.libraries[0].library;
    const unregistered = {
      restoreId: "r1",
      libraries: [{ ...library, reason: { code: "backupTargetDiskFull" } as const }],
    };
    const fake = backend({
      backup_status: empty,
      backup_source_snapshots: listed([point]),
      restore_backup_source: { ...report, unregistered },
      retry_restore_registration: null,
    });
    chooseFolder([source, into]);
    await screen.findByText("未加入列表");
    expect(screen.getByText(restored)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "加入列表" }));
    await screen.findByText("已加入列表");
    expect(screen.getByText(restored)).toBeTruthy();
    expect(screen.getByRole("region", { name: "恢复结果" }).textContent).toContain(library.root);
    expect(fake.calls("restore_backup_source")).toHaveLength(1);
    expect(fake.calls("retry_restore_registration")).toHaveLength(1);
  });

  it("写入可以取消，取消请求的迟到错误不覆盖已完成的回执", async () => {
    const running = Promise.withResolvers<RestoreReport>();
    const cancel = Promise.withResolvers<null>();
    const fake = backend({
      backup_status: empty,
      backup_source_snapshots: listed([point]),
      restore_backup_source: () => running.promise,
      cancel_restore: () => cancel.promise,
    });
    chooseFolder([source, into]);
    await waitFor(() => expect(fake.calls("restore_backup_source")).toHaveLength(1));
    await act(() => emit("backup-status", { ...empty, restoring: { doneBytes: 1, totalBytes: 2 } }));
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(fake.calls("cancel_restore")).toHaveLength(1));
    await act(async () => running.resolve(report));
    await screen.findByText(restored);
    await act(async () => cancel.reject({ code: "system", detail: "diagnostic" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("已恢复 1 个图库")).toBeTruthy();
  });
});
