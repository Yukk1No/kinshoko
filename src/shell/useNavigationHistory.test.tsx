import * as smartFolders from "../state/smartFolders";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { useSmartFolderListError } from "../library/useSmartFolderListError";
import { backend } from "../App.folder-directory.fixtures";
import { workspaceDirectoriesKey, workspaceDirectoriesMirror } from "../state/library";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { status } from "../subscriptions/subscriptions.fixtures";
import type { Section } from "./Rail";
import { NavigationContext, useNavigationHistory, useWorkspaceHistory } from "./useNavigationHistory";

afterEach(cleanup);
const folder: WorkspaceScope = { kind: "library", libraryId: "offline", scope: { kind: "folderTree", id: "1" } };
function Wall({ onError }: { onError: (error: unknown) => void }) {
  const [scope, select] = useState<WorkspaceScope>({ kind: "all" });
  useWorkspaceHistory(scope, false, select);
  const expanded = "libraryId" in scope && scope.libraryId === "L1";
  const list = useBackendMirror(smartFolders.smartFoldersMirror, "L1", expanded);
  useSmartFolderListError(list, onError);
  return (
    <>
      <output>{scope.kind}</output>
      <button type="button" onClick={() => select({ kind: "library", libraryId: "L1", scope: { kind: "all" } })}>
        library
      </button>
      <button type="button" onClick={() => select({ kind: "smartFolder", libraryId: "L1", id: "SF1" })}>
        smart
      </button>
      <button type="button" onClick={() => select(folder)}>
        folder
      </button>
      <button type="button" onClick={() => select({ kind: "trash" })}>
        trash
      </button>
    </>
  );
}
function Shell({ safe = false, onError = vi.fn() }: { safe?: boolean; onError?: (error: unknown) => void }) {
  const [section, setSection] = useState<Section>("browse");
  const nav = useNavigationHistory(section, setSection, safe, 0, "explicit", status(), false, smartFolders, onError);
  return (
    <NavigationContext value={nav}>
      <Wall onError={onError} />
    </NavigationContext>
  );
}
const click = (name: string) => fireEvent.click(screen.getByText(name));
const current = () => screen.getByRole("status").textContent;
it("skips a missing library in both directions and discards both stacks on a lens change", () => {
  const view = render(<Shell />);
  click("folder");
  click("trash");
  expect(current()).toBe("trash");
  fireEvent.mouseUp(window, { button: 3 });
  expect(current()).toBe("all");
  fireEvent.mouseUp(window, { button: 4 });
  expect(current()).toBe("trash");
  view.rerender(<Shell safe />);
  fireEvent.mouseUp(window, { button: 3 });
  expect(current()).toBe("trash");
  click("folder");
  fireEvent.mouseUp(window, { button: 3 });
  expect(current()).toBe("trash");
  view.rerender(<Shell />);
  fireEvent.mouseUp(window, { button: 4 });
  expect(current()).toBe("trash");
});

it("reserves Alt arrows but lets a focused folder row consume its own move shortcut first", () => {
  render(<Shell />);
  click("trash");
  const key = { key: "ArrowLeft", altKey: true };
  const row = screen.getByText("folder");
  row.addEventListener("keydown", (e) => e.preventDefault(), { once: true });
  fireEvent.keyDown(row, key);
  expect(current()).toBe("trash");
  expect(fireEvent.keyDown(row, { ...key, repeat: true })).toBe(false);
  expect(fireEvent.keyDown(row, { ...key, ctrlKey: true })).toBe(true);
  expect(current()).toBe("trash");
  expect(fireEvent.keyDown(row, key)).toBe(false);
  expect(current()).toBe("all");
});

it("reports a failed Back read once when the smart folder sidebar has collapsed", async () => {
  const fake = backend();
  const failure = new Error("smart folder read failed");
  const report = vi.fn((_: unknown) => current());
  const key = workspaceDirectoriesKey(false);
  const stop = workspaceDirectoriesMirror.subscribe(key, () => {});
  try {
    await waitFor(() => expect(workspaceDirectoriesMirror.snapshot(key).value).toBeTruthy());
    const view = render(<Shell onError={report} />);
    click("library");
    await waitFor(() => expect(smartFolders.smartFoldersMirror.snapshot("L1").value).not.toBeNull());
    click("smart");
    click("trash");
    expect(smartFolders.smartFoldersMirror.snapshot("L1").value).toBeNull();
    fake.on("smart_folders", () => Promise.reject(failure));
    fireEvent.mouseUp(window, { button: 3 });
    // Falling back to the library remounts the sidebar with the same failed snapshot.
    await waitFor(() => expect(current()).toBe("library"));
    expect(fake.calls("smart_folders")).toHaveLength(2);
    view.rerender(<Shell onError={report} />);
    expect(report).toHaveBeenCalledExactlyOnceWith(failure);
    expect(report).toHaveReturnedWith("trash");
  } finally {
    stop();
  }
});
