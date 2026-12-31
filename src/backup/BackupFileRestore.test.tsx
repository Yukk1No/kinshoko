// 从备份文件恢复的对话框（ADR 0019、0021）：按图库、参考组与偏好设置勾选，恢复成独立副本。
import { emit } from "@tauri-apps/api/event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import type { RestoreReport } from "../bindings/RestoreReport";
import { formatMoment } from "../i18n/format";
import { fakeBackend, shellSettings } from "../test/backend";
import { useRestoreReceipt } from "./RestoreSession";
import { BackupFileRestore } from "./BackupFileRestore";
import { planNames, view } from "./BackupFileRestore.fixtures";
import { closeAllPackages, registerLibraryOpener } from "./kinshokoFile";

import { SettingsPanel } from "../settings/SettingsPanel";
import { empty } from "../settings/Backup.fixtures";
import { backend as settingsBackend, resetSettingsTest, tab } from "../settings/SettingsPanel.fixtures";

afterEach(() => {
  delete window.__KINSHOKO_TEST_PICKS__;
  act(() => closeAllPackages());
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
  unregistered: null,
};
const restored = { settings: shellSettings(), safeMode: true, problems: [] };
/** 偏好设置直接从备份文件里的那一段读，不另存文件。 */
const fromBackupFile = { kind: "backupFile", path: "E:/备份.ksk", packageId: "p1" } as const;
const settingsPreview = { fingerprint: "f1", safeMode: true };

async function chooseLocation() {
  window.__KINSHOKO_TEST_PICKS__ = ["D:/图库"];
  fireEvent.click(screen.getByRole("button", { name: "选择存放位置" }));
  await screen.findByText("D:/图库");
  expect(screen.getByRole("button", { name: "更换存放位置" }).textContent).toBe("更换…");
}

/** 名字由后端异步算好后「恢复」才可点。 */
async function restoreWhenReady() {
  const restore = screen.getByRole<HTMLButtonElement>("button", { name: "恢复" });
  await waitFor(() => expect(restore.disabled).toBe(false));
  fireEvent.click(restore);
}

describe("从备份文件恢复", () => {
  const createdAt = Date.UTC(2024, 3, 23, 12);
  const unnamed = { id: "g1", name: "" };
  const unnamedDetails = { group: unnamed.id, libraries: [], createdAt };
  const unnamedView = view({
    preview: {
      ...view().preview,
      settings: false,
      snapshot: { ...view().preview.snapshot, libraries: [], groups: [unnamed] },
      groupLibraries: [unnamedDetails],
    },
  });

  it("存放位置在勾选列表前，进入后先聚焦选择按钮，单独恢复偏好设置不需要位置", async () => {
    fakeBackend.typed({ plan_restore_names: planNames() });
    render(<BackupFileRestore view={view({ settingsDefault: true })} onClose={vi.fn()} />);
    const choose = screen.getByRole("button", { name: "选择存放位置" });
    const boxes = screen.getAllByRole("checkbox");
    expect(choose.compareDocumentPosition(boxes[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(choose));
    for (const box of boxes) {
      if (box !== screen.getByRole("checkbox", { name: "随这份备份恢复" })) fireEvent.click(box);
    }
    expect(screen.queryByRole("group", { name: "存放位置" })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "恢复" }).disabled).toBe(false);
  });

  it("没有名称的参考组写“未命名”加新建时间", async () => {
    fakeBackend.typed({ plan_restore_names: planNames() });
    render(<BackupFileRestore view={unnamedView} onClose={vi.fn()} />);
    expect(await screen.findByRole("checkbox", { name: `未命名 ${formatMoment(createdAt)}` })).toBeTruthy();
  });

  it("恢复结果写出没有名称的参考组，而不是无", async () => {
    const restoredGroup = { oldId: unnamed.id, id: "g2", name: "", createdAt };
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: {
        ...report,
        libraries: [],
        groups: [restoredGroup],
        check: { ...report.check, groups: { checked: 1, problems: [] } },
      },
    });
    render(<BackupFileRestore view={unnamedView} onClose={vi.fn()} />);
    await chooseLocation();
    await restoreWhenReady();
    expect(fake.calls("restore_backup_file")[0]?.args.selection).toEqual({
      libraries: [],
      groups: [unnamed.id],
      names: {},
    });
    expect(await screen.findByText(`未命名 ${formatMoment(createdAt)}`)).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "恢复参考组" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("已恢复 1 个参考组已核对一致");
  });

  it.each([
    { groups: { checked: 0, problems: [] }, status: "status", label: "完整", summary: "原图 3 张，已核对一致" },
    {
      groups: {
        checked: 0,
        problems: [
          {
            code: "checkLibraryUnreadable" as const,
            name: "场景参考（恢复）",
            cause: { code: "system" as const, detail: "打不开" },
          },
        ],
      },
      status: "alert",
      label: "有问题",
      summary: "原图 3 张已核对，1 处有问题",
    },
  ])("没有参考组时不列参考组（$label）", async ({ groups, status, summary }) => {
    fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: { ...report, check: { ...report.check, groups } },
    });
    render(
      <BackupFileRestore
        view={view({
          preview: {
            ...view().preview,
            settings: false,
            snapshot: { ...view().preview.snapshot, groups: [] },
            groupLibraries: [],
          },
        })}
        onClose={vi.fn()}
      />,
    );
    await chooseLocation();
    await restoreWhenReady();
    const result = within(await screen.findByLabelText("恢复结果"));
    expect(result.getByRole(status).textContent).toBe(`已恢复 1 个图库${summary}`);
    expect(result.queryByText("参考组")).toBeNull();
    if (status === "alert") expect(result.getByText(/无法读取恢复出的图库/)).toBeTruthy();
  });

  it("Esc 取消第一次改名后仍使用后端默认名，不提交自动生成的名称", async () => {
    const fake = fakeBackend.typed({ plan_restore_names: planNames(), restore_backup_file: report });
    render(<BackupFileRestore view={view({ preview: { ...view().preview, settings: false } })} onClose={vi.fn()} />);
    await chooseLocation();
    const name = "重命名：场景参考";
    await screen.findByText("将新建「场景参考（恢复）」");
    fireEvent.click(screen.getByRole("button", { name }));
    const input = screen.getByRole("textbox", { name });
    fireEvent.change(input, { target: { value: "临时名" } });
    fireEvent.keyDown(input, { key: "Escape" });
    await restoreWhenReady();
    await screen.findByLabelText("恢复结果");
    expect(fake.calls("restore_backup_file")[0]?.args.selection).toMatchObject({ names: {} });
  });

  it("改名 Enter 确认，Esc 还原上次确认的名字，两次都回到铅笔按钮", async () => {
    fakeBackend.typed({ plan_restore_names: planNames() });
    const onClose = vi.fn();
    render(<BackupFileRestore view={view()} onClose={onClose} />);
    await chooseLocation();
    const name = "重命名：场景参考";
    const pencil = () => screen.getByRole("button", { name });
    for (const key of ["Enter", "Escape"]) {
      fireEvent.click(pencil());
      const input = screen.getByRole("textbox", { name });
      fireEvent.change(input, { target: { value: key === "Enter" ? "新场景" : "临时名" } });
      expect(fireEvent.keyDown(input, { key, isComposing: true })).toBe(true);
      expect(input.isConnected).toBe(true);
      fireEvent.keyDown(input, { key });
      expect(onClose).not.toHaveBeenCalled();
      expect(input.isConnected).toBe(false);
      expect(document.activeElement === pencil()).toBe(true);
      expect(await screen.findByText("将新建「新场景」")).toBeTruthy();
    }
  });

  it("参考组缺它引用的图库时不能恢复，跳过此组后只恢复勾选的图库并带上改的名字", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: report,
      preview_application_settings: settingsPreview,
      restore_application_settings: restored,
    });
    render(<BackupFileRestore view={view({ preview: { ...view().preview, settings: false } })} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("checkbox", { name: "练习" }));
    await screen.findByText("还需图库「练习」");
    for (const name of ["带上图库", "跳过此组", "重命名：场景参考"]) {
      const action = screen.getByRole("button", { name });
      expect(action.classList.contains("is-reveal")).toBe(false);
      expect(action.querySelector("svg")).not.toBeNull();
      expect(action.closest("label")).toBeNull();
    }
    // 改名紧跟着它要改的那个名字，不飘到行的另一头。
    expect(screen.getByRole("button", { name: "重命名：场景参考" }).previousElementSibling?.textContent).toBe(
      "将新建「场景参考（恢复）」",
    );
    await chooseLocation();
    const restore = screen.getByRole<HTMLButtonElement>("button", { name: "恢复" });
    expect(restore.disabled).toBe(true);
    fireEvent.click(within(screen.getByRole("group", { name: "参考组" })).getByRole("button", { name: "跳过此组" }));
    expect(screen.queryByText("还需图库「练习」")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重命名：场景参考" }));
    fireEvent.change(screen.getByRole("textbox", { name: "重命名：场景参考" }), { target: { value: "旧电脑的场景" } });
    await restoreWhenReady();
    expect(await screen.findByLabelText("恢复结果")).toBeTruthy();
    expect(fake.calls("restore_backup_file")[0]?.args).toEqual({
      path: "E:/备份.ksk",
      packageId: "p1",
      selection: { libraries: ["A"], groups: [], names: { A: "旧电脑的场景" } },
      into: "D:/图库",
    });
    expect(fake.calls("preview_application_settings")).toHaveLength(0);
    expect(fake.calls("restore_application_settings")).toHaveLength(0);
  });

  it("带上图库后可以恢复；没改的名字不传，由核心按默认名", async () => {
    const fake = fakeBackend.typed({ plan_restore_names: planNames(), restore_backup_file: report });
    render(<BackupFileRestore view={view({ preview: { ...view().preview, settings: false } })} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "练习" }));
    fireEvent.click(await screen.findByRole("button", { name: "带上图库" }));
    expect(screen.getByRole("checkbox", { name: "练习" }).getAttribute("aria-checked")).toBe("true");
    expect(await screen.findByText("将新建「练习（恢复）」")).toBeTruthy();
    await chooseLocation();
    await restoreWhenReady();
    await screen.findByLabelText("恢复结果");
    expect(fake.calls("restore_backup_file")[0]?.args.selection).toEqual({
      libraries: ["A", "B"],
      groups: ["g1"],
      names: {},
    });
  });

  it("预览直接写最终的名字：重名时序号在括号里，同一次恢复的图库之间也不撞名", async () => {
    const twins = view({
      preview: {
        ...view().preview,
        snapshot: {
          ...view().preview.snapshot,
          libraries: [
            { id: "A", name: "练习" },
            { id: "B", name: "练习" },
          ],
          groups: [],
        },
        groupLibraries: [],
        settings: false,
      },
    });
    const fake = fakeBackend.typed({ plan_restore_names: planNames(["练习（恢复）"]), restore_backup_file: report });
    render(<BackupFileRestore view={twins} onClose={vi.fn()} />);
    expect(await screen.findByText("将新建「练习（恢复 2）」")).toBeTruthy();
    expect(screen.getByText("将新建「练习（恢复 3）」")).toBeTruthy();
    await chooseLocation();
    // 选好位置后按那里已有的文件夹重新算；没改的名字不传，恢复按同一套规则起名。
    await waitFor(() =>
      expect(fake.calls("plan_restore_names").at(-1)?.args).toEqual({
        into: "D:/图库",
        libraries: [
          { id: "A", name: "练习", chosen: null },
          { id: "B", name: "练习", chosen: null },
        ],
      }),
    );
    await restoreWhenReady();
    await screen.findByLabelText("恢复结果");
    expect(fake.calls("restore_backup_file")[0]?.args.selection).toMatchObject({ names: {} });
  });

  it("改回原名也要重新核对，旧请求迟到的错误不影响当前结果", async () => {
    const slow = Promise.withResolvers<never>();
    const fake = fakeBackend.typed({
      plan_restore_names: (args) => (args.libraries[0]?.chosen === "临时" ? slow.promise : planNames()(args)),
    });
    render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
    await chooseLocation();
    const restore = screen.getByRole<HTMLButtonElement>("button", { name: "恢复" });
    await waitFor(() => expect(restore.disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "重命名：场景参考" }));
    const input = screen.getByRole("textbox", { name: "重命名：场景参考" });
    fireEvent.change(input, { target: { value: "临时" } });
    await waitFor(() =>
      expect(fake.calls("plan_restore_names").at(-1)?.args).toMatchObject({ libraries: [{ chosen: "临时" }, {}] }),
    );
    fireEvent.change(input, { target: { value: "" } });
    expect(restore.disabled).toBe(true);
    await waitFor(() => expect(restore.disabled).toBe(false));
    await act(async () => slow.reject({ code: "restoreCancelled" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(restore.disabled).toBe(false);
  });

  it("核对失败只重试当前名称，成功后清除错误并允许恢复", async () => {
    let failed = false;
    const fake = fakeBackend.typed({
      plan_restore_names: (args) => {
        if (!failed && args.libraries[0]?.chosen === "新图库") {
          failed = true;
          return Promise.reject({ code: "restoreCancelled" });
        }
        return planNames()(args);
      },
    });
    render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
    await chooseLocation();
    const restore = screen.getByRole<HTMLButtonElement>("button", { name: "恢复" });
    await waitFor(() => expect(restore.disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "重命名：场景参考" }));
    fireEvent.change(screen.getByRole("textbox", { name: "重命名：场景参考" }), { target: { value: "新图库" } });
    const alert = await screen.findByRole("alert");
    expect(restore.disabled).toBe(true);
    const request = fake.calls("plan_restore_names").at(-1)?.args;
    fireEvent.click(within(alert).getByRole("button", { name: "重试核对" }));
    await waitFor(() => expect(restore.disabled).toBe(false));
    expect(fake.calls("plan_restore_names").at(-1)?.args).toEqual(request);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fake.calls("restore_backup_file")).toHaveLength(0);
  });

  it("改的名字与已有图库或这次的其他图库重名时就地提示，改好以前不能恢复", async () => {
    const fake = fakeBackend.typed({ plan_restore_names: planNames(["旧电脑"]) });
    render(<BackupFileRestore view={view({ preview: { ...view().preview, settings: false } })} onClose={vi.fn()} />);
    await chooseLocation();
    const restore = screen.getByRole<HTMLButtonElement>("button", { name: "恢复" });
    await waitFor(() => expect(restore.disabled).toBe(false));

    fireEvent.click(screen.getByRole("button", { name: "重命名：场景参考" }));
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "重命名：场景参考" });
    expect(input.value).toBe("场景参考（恢复）");
    fireEvent.change(input, { target: { value: "旧电脑" } });
    const hint = await screen.findByText("已有同名图库");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe(hint.closest("[role=status]")!.id);
    expect(restore.disabled).toBe(true);

    const before = fake.calls("plan_restore_names").length;
    fireEvent.change(input, { target: { value: "新" } });
    fireEvent.change(input, { target: { value: "新电脑" } });
    expect(screen.queryByText("已有同名图库")).toBeNull();
    expect(input.hasAttribute("aria-invalid")).toBe(false);
    expect(input.hasAttribute("aria-describedby")).toBe(false);
    expect(screen.getByText("正在核对图库名称…")).toBeTruthy();
    expect(restore.disabled).toBe(true);
    await waitFor(() => expect(restore.disabled).toBe(false));
    expect(fake.calls("plan_restore_names")).toHaveLength(before + 1);

    // 与这次的另一个图库撞名：排在后面的那个提示。
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole("button", { name: "重命名：练习" }));
    fireEvent.change(screen.getByRole("textbox", { name: "重命名：练习" }), { target: { value: "新电脑" } });
    expect(await screen.findByText("已有同名图库")).toBeTruthy();
    expect(restore.disabled).toBe(true);
  });

  it("恢复完成后焦点落到“完成”上，不丢到对话框外", async () => {
    fakeBackend.typed({ plan_restore_names: planNames(), restore_backup_file: report });
    render(<BackupFileRestore view={view({ preview: { ...view().preview, settings: false } })} onClose={vi.fn()} />);
    await chooseLocation();
    const restore = screen.getByRole<HTMLButtonElement>("button", { name: "恢复" });
    await waitFor(() => expect(restore.disabled).toBe(false));
    restore.focus();
    fireEvent.click(restore);
    await screen.findByLabelText("恢复结果");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "完成" }));
  });

  it("图库没加入列表时照样算恢复好，“加入列表”只补这一步，不再恢复一次", async () => {
    const unregistered = {
      restoreId: "r1",
      libraries: [
        {
          id: "A2",
          name: "场景参考（恢复）",
          root: "D:/图库/场景参考（恢复）",
          reason: { code: "message", message: "磁盘已满" },
        },
      ],
    } as const;
    let attempts = 0;
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: { ...report, unregistered: { ...unregistered, libraries: [...unregistered.libraries] } },
      preview_application_settings: settingsPreview,
      restore_application_settings: restored,
      registered_libraries: [],
      retry_restore_registration: () =>
        ++attempts === 1 ? { restoreId: "r1", libraries: [...unregistered.libraries] } : null,
    });
    render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
    await chooseLocation();
    await restoreWhenReady();
    expect(await screen.findByText("未加入列表")).toBeTruthy();
    expect(screen.getByText(/磁盘已满/)).toBeTruthy();
    // 偏好设置是另一项，照常替换；“恢复”已不在，不会再点一次。
    expect(await screen.findByText("已恢复")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "恢复" })).toBeNull();

    const retry = screen.getByRole<HTMLButtonElement>("button", { name: "加入列表" });
    expect(document.activeElement).toBe(retry);
    expect(screen.getByRole("button", { name: "稍后" })).toBeTruthy();
    fireEvent.click(retry);
    await waitFor(() => expect(attempts).toBe(1));
    // 原因没变也看得出刚才点上了。
    expect(await screen.findByText(/^仍未加入：.*磁盘已满/)).toBeTruthy();
    await waitFor(() => expect(retry.disabled).toBe(false));
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole("button", { name: "加入列表" })).toBeNull());
    expect(await screen.findByText("已加入图库列表")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "完成" }));
    expect(screen.getByText("已加入列表")).toBeTruthy();
    expect(fake.calls("retry_restore_registration").map((c) => c.args)).toEqual([
      { restoreId: "r1", libraryIds: ["A2"] },
      { restoreId: "r1", libraryIds: ["A2"] },
    ]);
    expect(fake.calls("restore_backup_file")).toHaveLength(1);
  });

  it("副本已恢复后移走备份文件，加入列表只用原批次，偏好仍未恢复", async () => {
    const pending = {
      restoreId: "r1",
      libraries: [{ ...report.libraries[0].library, reason: { code: "restoreRegistrationPending" as const } }],
    };
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: { ...report, unregistered: pending },
      preview_application_settings: () => Promise.reject({ code: "io", detail: "文件已移走" }),
      registered_libraries: [],
      retry_restore_registration: null,
    });
    render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
    await chooseLocation();
    await restoreWhenReady();
    expect(await screen.findByText(/副本已恢复到本地，尚未加入图库列表/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "恢复" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "加入列表" }));
    expect(await screen.findByText("已加入列表")).toBeTruthy();
    expect(screen.getByText("未恢复")).toBeTruthy();
    expect(screen.queryByText("已恢复")).toBeNull();
    expect(fake.calls("retry_restore_registration")[0].args).toEqual({ restoreId: "r1", libraryIds: ["A2"] });
    expect(fake.calls("restore_backup_file")).toHaveLength(1);
    expect(fake.calls("preview_application_settings")).toHaveLength(1);
    expect(fake.calls("restore_application_settings")).toHaveLength(0);
  });

  it("只恢复参考组时，偏好设置失败不说图库已恢复，重试只恢复设置", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: {
        ...report,
        libraries: [],
        groups: [{ oldId: unnamed.id, id: "g2", name: "", createdAt }],
        check: { ...report.check, groups: { checked: 1, problems: [] } },
      },
      preview_application_settings: settingsPreview,
      restore_application_settings: vi
        .fn()
        .mockRejectedValueOnce({ code: "settingsBackupChanged" })
        .mockResolvedValue(restored),
    });
    const groupOnly = view({ preview: { ...unnamedView.preview, settings: true } });
    render(<BackupFileRestore view={groupOnly} onClose={vi.fn()} />);
    await chooseLocation();
    await restoreWhenReady();
    expect(await screen.findByText("未恢复")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "图库" })).toBeNull();
    expect(screen.queryByText(/已恢复.*个图库/)).toBeNull();
    expect(screen.getByText("已恢复 1 个参考组")).toBeTruthy();
    const group = `未命名 ${formatMoment(createdAt)}`;
    expect(screen.getByText(group)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试设置" }));
    await waitFor(() => expect(screen.queryByText("未恢复")).toBeNull());
    expect(screen.getByText(group)).toBeTruthy();
    expect(fake.calls("restore_backup_file")).toHaveLength(1);
    expect(fake.calls("restore_application_settings")).toHaveLength(2);
  });

  it("图库恢复了但偏好设置没恢复时说清楚，“重试设置”只重做设置", async () => {
    let attempts = 0;
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: report,
      preview_application_settings: settingsPreview,
      restore_application_settings: () => {
        attempts += 1;
        if (attempts === 1) return Promise.reject({ code: "io", detail: "设置文件被占用" });
        return restored;
      },
    });
    render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "随这份备份恢复" }).getAttribute("aria-checked")).toBe("true");
    await chooseLocation();
    await restoreWhenReady();
    expect(await screen.findByText("未恢复")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试设置" }));
    expect(await screen.findByText("已恢复")).toBeTruthy();
    expect(fake.calls("restore_backup_file")).toHaveLength(1);
    // 重试沿用第一次读到的那一份，不重新读取。
    expect(fake.calls("preview_application_settings").map((c) => c.args)).toEqual([{ source: fromBackupFile }]);
    expect(fake.calls("restore_application_settings").map((c) => c.args)).toEqual([
      { source: fromBackupFile, fingerprint: "f1" },
      { source: fromBackupFile, fingerprint: "f1" },
    ]);
  });

  it("图库没加入列表、偏好设置也没恢复时，两步各自重试", async () => {
    let attempts = 0;
    const library = {
      id: "A2",
      name: "场景参考（恢复）",
      root: "D:/图库/场景参考（恢复）",
      reason: { code: "message" as const, message: "磁盘已满" },
    };
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      registered_libraries: [],
      restore_backup_file: { ...report, unregistered: { restoreId: "r1", libraries: [library] } },
      preview_application_settings: settingsPreview,
      restore_application_settings: () =>
        ++attempts === 1 ? Promise.reject({ code: "io", detail: "设置文件被占用" }) : restored,
    });
    render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
    await chooseLocation();
    await restoreWhenReady();
    fireEvent.click(await screen.findByRole("button", { name: "重试设置" }));
    expect(await screen.findByText("已恢复")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重试设置" })).toBeNull();
    // 图库那一步还在等，焦点交给它。
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "加入列表" }));
    expect(screen.getByText("未加入列表")).toBeTruthy();
    expect(fake.calls("retry_restore_registration")).toHaveLength(0);
  });

  it("偏好设置已替换但有没生效的部分时列出来", async () => {
    fakeBackend.typed({
      plan_restore_names: planNames(),
      preview_application_settings: settingsPreview,
      restore_application_settings: {
        ...restored,
        problems: [{ code: "libraryNamesNotRefreshed", cause: { code: "io", detail: "名称文件被占用" } }],
      },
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
    expect(await screen.findByText("已恢复")).toBeTruthy();
    expect(screen.getByLabelText("恢复结果").textContent).toMatch(/图库名称未刷新：读写文件失败/);
  });

  it("本机改过偏好时默认不勾；勾上后替换前再确认，“保留本机”只恢复图库", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: report,
      preview_application_settings: settingsPreview,
    });
    render(<BackupFileRestore view={view({ settingsDefault: false })} onClose={vi.fn()} />);
    const settings = screen.getByRole("checkbox", { name: "随这份备份恢复" });
    expect(settings.getAttribute("aria-checked")).toBe("false");
    const restore = screen.getByRole("button", { name: "恢复" });
    expect(restore.className).toBe("k-btn is-primary");
    fireEvent.click(settings);
    expect(restore.className).toBe("k-btn");
    await chooseLocation();
    await restoreWhenReady();
    const confirm = await screen.findByRole("alertdialog", { name: "将替换偏好设置" });
    // 先停在“保留本机”上；风险色只给会替换什么那一句。
    await waitFor(() => expect(document.activeElement).toBe(within(confirm).getByRole("button", { name: "保留本机" })));
    expect([...confirm.querySelectorAll(".k-risk-note")].map((note) => note.textContent)).toEqual([
      expect.stringContaining("会替换："),
    ]);
    expect(
      within(confirm)
        .getByText(/备份里没有的名称偏好和相近规则会删除/)
        .closest(".k-risk-note"),
    ).toBeNull();
    expect(within(confirm).getByText("恢复后的安全模式：", { exact: false }).textContent).toBe(
      "恢复后的安全模式：开启。",
    );
    expect(fake.calls("restore_backup_file")).toHaveLength(0);
    expect(fake.calls("preview_application_settings").map((c) => c.args)).toEqual([{ source: fromBackupFile }]);
    fireEvent.click(within(confirm).getByRole("button", { name: "保留本机" }));
    await screen.findByLabelText("恢复结果");
    expect(fake.calls("restore_backup_file")).toHaveLength(1);
    expect(fake.calls("restore_application_settings")).toHaveLength(0);
  });

  it("确认替换后恢复的是确认时读到的那一份偏好设置", async () => {
    const fake = fakeBackend.typed({
      plan_restore_names: planNames(),
      restore_backup_file: report,
      preview_application_settings: settingsPreview,
      restore_application_settings: restored,
    });
    render(<BackupFileRestore view={view({ settingsDefault: false })} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "随这份备份恢复" }));
    await chooseLocation();
    await restoreWhenReady();
    const confirm = await screen.findByRole("alertdialog", { name: "将替换偏好设置" });
    fireEvent.click(within(confirm).getByRole("button", { name: "替换设置" }));
    expect(await screen.findByText("已恢复")).toBeTruthy();
    expect(fake.calls("preview_application_settings")).toHaveLength(1);
    expect(fake.calls("restore_application_settings").map((c) => c.args)).toEqual([
      { source: fromBackupFile, fingerprint: "f1" },
    ]);
  });

  it("有多个图库副本时，打开按钮标出实际打开的图库", () => {
    fakeBackend.typed({ plan_restore_names: planNames() });
    const copies = {
      libraries: [
        { id: "A2", name: "场景参考" },
        { id: "B2", name: "练习" },
      ],
      waiting: [],
      groups: [],
    };
    render(<BackupFileRestore view={view({ copies })} onClose={vi.fn()} />);
    const opened: string[] = [];
    const stop = registerLibraryOpener((id) => opened.push(id));
    try {
      fireEvent.click(screen.getByRole("button", { name: "打开「场景参考」" }));
      expect(opened).toEqual(["A2"]);
    } finally {
      stop();
    }
  });

  it("这份备份恢复过时先问：打开已有的副本，或另建一份", async () => {
    fakeBackend.typed({ plan_restore_names: planNames() });
    const opened: string[] = [];
    const stop = registerLibraryOpener((id: string) => opened.push(id));
    const onClose = vi.fn();
    const copies = { libraries: [{ id: "A2", name: "场景参考（恢复）" }], groups: [], waiting: [] };
    const first = render(<BackupFileRestore view={view({ copies })} onClose={onClose} />);
    expect(screen.getByText("这份备份已经恢复过：场景参考（恢复）")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "打开图库" }));
    expect(opened).toEqual(["A2"]);
    expect(onClose).toHaveBeenCalledTimes(1);
    first.unmount();
    stop();

    render(<BackupFileRestore view={view({ copies })} onClose={vi.fn()} />);
    const another = screen.getByRole("button", { name: "另建一份" });
    expect(another.closest('[role="dialog"]')?.querySelectorAll(".k-btn.is-primary")).toHaveLength(0);
    expect(another.className).toBe("k-btn");
    another.focus();
    fireEvent.click(another);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "选择存放位置" }));
  });
});

it("另一窗口已补登记时，重开的备份直接显示打开图库，不再重试旧批次", async () => {
  const library = report.libraries[0].library;
  const waiting = { ...library, reason: { code: "restoreRegistrationPending" as const } };
  const copies = { libraries: [], groups: [], waiting: [{ restoreId: "r1", libraries: [waiting] }] };
  const fake = fakeBackend.typed({ plan_restore_names: planNames(), registered_libraries: [] });
  render(<BackupFileRestore view={view({ copies })} onClose={vi.fn()} />);
  expect(await screen.findByRole("button", { name: "加入列表" })).toBeTruthy();
  const registration = { library, unavailable: null };
  await act(() => emit("workspace-changed", { revision: "r2", libraries: [registration] }));
  expect(await screen.findByRole("button", { name: "打开图库" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "另建一份" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "加入列表" })).toBeNull();
  expect(fake.calls("retry_restore_registration")).toHaveLength(0);
  expect(fake.calls("restore_backup_file")).toHaveLength(0);
});

it("已有的副本还没加入列表时先给“加入列表”，加入后才能打开", async () => {
  const reason = { code: "restoreRegistrationPending" as const };
  const waiting = { id: "A2", name: "场景参考（恢复）", root: "D:/图库/场景参考（恢复）", reason };
  const copies = { libraries: [], groups: [], waiting: [{ restoreId: "r1", libraries: [waiting] }] };
  const fake = fakeBackend.typed({
    plan_restore_names: planNames(),
    registered_libraries: [],
    retry_restore_registration: null,
  });
  render(<BackupFileRestore view={view({ copies })} onClose={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "打开图库" })).toBeNull();
  expect(screen.queryByRole("button", { name: "另建一份" })).toBeNull();
  const join = await screen.findByRole("button", { name: "加入列表" });
  await act(async () => {
    fireEvent.click(join);
    fireEvent.click(join);
  });
  expect(fake.calls("retry_restore_registration")).toHaveLength(1);
  await waitFor(() =>
    expect(fake.calls("retry_restore_registration")[0]?.args).toEqual({ restoreId: "r1", libraryIds: ["A2"] }),
  );
  expect(await screen.findByRole("button", { name: "打开图库" })).toBeTruthy();
  expect(screen.queryByText(/尚未加入图库列表/)).toBeNull();
  expect(fake.calls("restore_backup_file")).toHaveLength(0);
});

// 恢复页的返回不经过 SettingsPanel 的二级页状态：回焦由这一页自己做，按 `data-subpage-entry` 找进来的按钮。
describe("离开设置里的恢复页", () => {
  afterEach(() => resetSettingsTest());

  async function openRestore() {
    settingsBackend({
      plan_restore_names: planNames(),
      pick_backup_file: "E:/备份.ksk",
      open_package: ({ path }: { path: string }) => ({ kind: "backup" as const, view: view({ path }) }),
      backup_status: empty,
    });
    render(<SettingsPanel initialTab="backup" />);
    fireEvent.click(await screen.findByRole("button", { name: "选文件" }));
    return within(await screen.findByRole("region", { name: "恢复图库" }));
  }

  it.each(["返回备份", "取消"])("“%s”后焦点回到“选文件”", async (name) => {
    const page = await openRestore();
    fireEvent.click(page.getByRole("button", { name }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "选文件" }));
  });

  it("切到别的分页再回来，不抢走分页上的焦点", async () => {
    await openRestore();
    await tab("快捷键");
    await tab("备份");
    expect(await screen.findByRole("button", { name: "选文件" })).not.toBe(document.activeElement);
  });
});

it.each(["加入列表", "重试设置"])("两项都失败，先完成%s，另一项持续失败后仍能单独完成", async (first) => {
  const pending = {
    restoreId: "r1",
    libraries: [{ ...report.libraries[0].library, reason: { code: "message" as const, message: "磁盘已满" } }],
  };
  let allowSettings = false;
  let allowJoin = false;
  const fake = fakeBackend.typed({
    plan_restore_names: planNames(),
    restore_backup_file: { ...report, unregistered: pending },
    preview_application_settings: settingsPreview,
    restore_application_settings: () =>
      allowSettings ? restored : Promise.reject({ code: "io", detail: "设置文件被占用" }),
    registered_libraries: [],
    retry_restore_registration: () => (allowJoin ? null : pending),
  });
  render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
  await chooseLocation();
  await restoreWhenReady();
  const second = first === "加入列表" ? "重试设置" : "加入列表";
  const click = async (name: string) => {
    const button = await screen.findByRole<HTMLButtonElement>("button", { name });
    await waitFor(() => expect(button.disabled).toBe(false));
    await act(async () => {
      fireEvent.click(button);
    });
  };
  await click(second);
  allowSettings = first === "重试设置";
  allowJoin = !allowSettings;
  await click(first);
  await waitFor(() => expect(screen.queryByRole("button", { name: first })).toBeNull());
  await click(second);
  allowJoin = true;
  allowSettings = true;
  await click(second);
  expect(await screen.findByRole("button", { name: "完成" })).toBeTruthy();
  expect(fake.calls("restore_backup_file")).toHaveLength(1);
  expect(fake.calls("preview_application_settings")).toHaveLength(1);
  expect(fake.calls("retry_restore_registration")).toHaveLength(first === "加入列表" ? 1 : 3);
  expect(fake.calls("restore_application_settings")).toHaveLength(first === "重试设置" ? 2 : 4);
});

it("同一轮渲染内连点恢复只创建一份副本", async () => {
  const fake = fakeBackend.typed({ plan_restore_names: planNames(), restore_backup_file: report });
  render(<BackupFileRestore view={view({ settingsDefault: false })} onClose={vi.fn()} />);
  await chooseLocation();
  const start = screen.getByRole<HTMLButtonElement>("button", { name: "恢复" });
  await waitFor(() => expect(start.disabled).toBe(false));
  await act(async () => {
    fireEvent.click(start);
    fireEvent.click(start);
  });
  expect(fake.calls("restore_backup_file")).toHaveLength(1);
});

it("split receipt commits focus the next action once enabled", () => {
  function Receipt({ busy }: { busy: boolean }) {
    return useRestoreReceipt({ report, settings: { ok: true, problems: [] } }, vi.fn(), vi.fn(), vi.fn(), {
      busy,
      retrySettings: vi.fn(),
    }).actions;
  }
  const { rerender } = render(<Receipt busy />);
  const button = screen.getByRole("button");
  rerender(<Receipt busy={false} />);
  expect(document.activeElement).toBe(button);
});

it("locks restore location until the picker closes", async () => {
  const pick = Promise.withResolvers<string | null>();
  const fake = fakeBackend.typed({ pick_folder: () => pick.promise });
  render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
  const choose = screen.getByRole("button", { name: "选择存放位置" });
  await act(async () => {
    fireEvent.click(choose);
    fireEvent.click(choose);
  });
  await act(async () => pick.resolve(null));
  expect(fake.calls("pick_folder")).toHaveLength(1);
  expect(choose.matches(":disabled")).toBe(false);
});
