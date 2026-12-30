import * as smartFolders from "../state/smartFolders";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { status } from "../subscriptions/subscriptions.fixtures";
import type { Section } from "./Rail";
import { NavigationContext, useNavigationHistory, useWorkspaceHistory } from "./useNavigationHistory";

afterEach(cleanup);
const folder: WorkspaceScope = { kind: "library", libraryId: "offline", scope: { kind: "folderTree", id: "1" } };
function Wall() {
  const [scope, select] = useState<WorkspaceScope>({ kind: "all" });
  useWorkspaceHistory(scope, false, select);
  return (
    <>
      <output>{scope.kind}</output>
      <button type="button" onClick={() => select(folder)}>
        folder
      </button>
      <button type="button" onClick={() => select({ kind: "trash" })}>
        trash
      </button>
    </>
  );
}
function Shell({ safe = false }: { safe?: boolean }) {
  const [section, setSection] = useState<Section>("browse");
  const nav = useNavigationHistory(section, setSection, safe, 0, "explicit", status(), false, smartFolders);
  return (
    <NavigationContext value={nav}>
      <Wall />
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
