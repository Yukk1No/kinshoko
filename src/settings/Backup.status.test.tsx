import { emit } from "@tauri-apps/api/event";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { CommandError } from "../bindings/CommandError";
import { errorText } from "../ipc";
import { BACKUP_STATUS_KEY, backupStatusMirror } from "../state/settings";
import { BackupReminder, BackupSettings } from "./Backup";
import { backend, empty, narrowed, withTarget } from "./Backup.fixtures";
import { BackupFileSettings } from "./BackupFileSettings";

const problem: CommandError = { code: "system", detail: "offline" };
const rejectStatus = () => Promise.reject(problem);

function mountBackup() {
  render(
    <>
      <BackupReminder />
      <BackupFileSettings />
      <BackupSettings />
    </>,
  );
}

it("三处共用一次首读，失败只在自动备份区提示，仍可存为文件并原地重试", async () => {
  const fake = backend({
    backup_status: rejectStatus,
    backup_preview: narrowed,
    registered_libraries: [],
    pick_backup_file: "E:/backup.ksk",
    export_backup_file: () => Promise.reject({ code: "fileExportCancelled" }),
  });
  mountBackup();
  const automatic = within(await screen.findByRole("region", { name: "自动备份" }));
  expect((await automatic.findByRole("alert")).textContent).toContain(errorText(problem));
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(document.querySelector(".k-toast")).toBeNull();
  expect(fake.calls("backup_status")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "存为文件" }));
  await waitFor(() => expect(fake.calls("export_backup_file")).toHaveLength(1));

  const next = Promise.withResolvers<typeof empty>();
  fake.on("backup_status", () => next.promise);
  const retry = automatic.getByRole("button", { name: "重试" });
  fireEvent.click(retry);
  expect(retry.hasAttribute("disabled")).toBe(true);
  await act(async () => next.resolve(empty));
  await screen.findByRole("button", { name: "开启" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fake.calls("backup_status")).toHaveLength(2);
});

it("首读失败后，状态推送直接恢复自动备份，晚到的重试失败不覆盖推送", async () => {
  const fake = backend({ backup_status: rejectStatus, backup_preview: narrowed });
  mountBackup();
  const retry = await screen.findByRole("button", { name: "重试" });
  const pending = Promise.withResolvers<typeof empty>();
  fake.on("backup_status", () => pending.promise);
  fireEvent.click(retry);
  await waitFor(() => expect(fake.calls("backup_status")).toHaveLength(2));
  await act(() => emit("backup-status", withTarget));
  await screen.findByText("已备份");
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => pending.reject(problem));
  expect(screen.getByText("已备份")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fake.calls("backup_status")).toHaveLength(2);
});

it("重读失败时保留原计划，推送后清除读取错误", async () => {
  const fake = backend({ backup_status: withTarget, backup_preview: narrowed });
  mountBackup();
  await screen.findByText("已备份");
  fake.on("backup_status", rejectStatus);
  act(() => backupStatusMirror.invalidate(BACKUP_STATUS_KEY));
  await screen.findByText(errorText(problem));
  expect(screen.getByText("已备份")).toBeTruthy();
  await act(() => emit("backup-status", empty));
  await screen.findByRole("button", { name: "开启" });
  expect(screen.queryByRole("alert")).toBeNull();
});
