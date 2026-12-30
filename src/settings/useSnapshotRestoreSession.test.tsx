import { afterEach, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { view } from "../backup/BackupFileRestore.fixtures";
import { BackupSettings } from "./Backup";
import { backend, listed, narrowed, withTarget } from "./Backup.fixtures";

afterEach(() => {
  delete window.__KINSHOKO_TEST_PICKS__;
});

it("日期回执选稍后时退出当前会话，不补登记也不重新恢复", async () => {
  const snapshot = view().preview.snapshot;
  const library = { id: "A2", name: "副本", root: "D:/副本" };
  const checked = { checked: 1, problems: [] };
  const fake = backend({
    backup_status: withTarget,
    backup_preview: narrowed,
    backup_snapshots: listed([snapshot]),
    restore_backup: {
      snapshotId: snapshot.id,
      libraries: [{ oldId: "A", library }],
      groups: [],
      check: { originals: checked, curation: checked, groups: checked },
      unregistered: {
        restoreId: "r1",
        libraries: [{ ...library, reason: { code: "restoreRegistrationPending" } }],
      },
    },
  });
  window.__KINSHOKO_TEST_PICKS__ = ["D:/图库"];
  render(<BackupSettings />);
  const history = await screen.findByRole<HTMLButtonElement>("button", { name: "历史" });
  fireEvent.click(history);
  const later = await screen.findByRole("button", { name: "稍后" });
  expect(history.disabled).toBe(true);
  fireEvent.click(later);
  expect(history.disabled).toBe(false);
  expect(screen.queryByRole("region", { name: "恢复结果" })).toBeNull();
  expect(fake.calls("retry_restore_registration")).toHaveLength(0);
  expect(fake.calls("restore_backup")).toHaveLength(1);
});
