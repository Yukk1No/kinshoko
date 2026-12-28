import { expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { backend, empty } from "../settings/Backup.fixtures";
import { RestoreProgress } from "./RestoreProgress";

it.each([false, true])("ends capture-only cancellation at commit (late click: %s)", async (lateClick) => {
  backend({
    backup_status: { ...empty, restoring: { doneBytes: 0, totalBytes: 0 } },
    cancel_restore: null,
  });
  render(<RestoreProgress busyText="busy" onError={vi.fn()} />);
  const cancel = await screen.findByRole("button");
  if (lateClick) fireEvent.click(cancel);
  await act(() => emit("backup-status", empty));
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("busy");
});
