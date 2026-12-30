import { backend } from "../App.folder-directory.fixtures";
import { workspaceDirectoriesKey, workspaceDirectoriesMirror } from "../state/library";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { NavigationContext, useNavigationHistory, useWorkspaceHistory } from "../shell/useNavigationHistory";
import * as smartFolders from "../state/smartFolders";
import { DialogShell } from "../ui/DialogShell";
import { PointerMenu } from "../ui/Menu";
import { NameInput } from "../ui/NameInput";
import { useToast } from "../ui/Toast";
import { Wall } from "../wall/Wall";
import { fakeBackend } from "./backend";
import { workspacePage } from "./workspacePage";

afterEach(() => {
  vi.restoreAllMocks();
});

it.each(["Enter", "Escape"])("keeps %s with the Chinese IME until composition ends", (key) => {
  const done = vi.fn();
  const outer = vi.fn();
  render(
    <div onKeyDown={outer}>
      <NameInput label="Name" initial="" onDone={done} />
    </div>,
  );
  const input = screen.getByRole("textbox");
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: "hua" } });
  fireEvent.keyDown(input, { key, isComposing: true });
  fireEvent.keyDown(input, { key, keyCode: 229 });
  expect(done).not.toHaveBeenCalled();
  if (key === "Escape") expect(outer).not.toHaveBeenCalled();
  fireEvent.compositionEnd(input, { data: "画" });
  fireEvent.change(input, { target: { value: "画" } });
  fireEvent.keyDown(input, { key });
  expect(done).toHaveBeenCalledExactlyOnceWith(key === "Enter" ? "画" : null);
});

function Layers() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOuter(true)}>
        Start
      </button>
      <DialogShell purpose="form" title="Outer" open={outer} onOpenChange={setOuter}>
        <button type="button" onClick={() => setInner(true)}>
          Next
        </button>
        <DialogShell purpose="form" title="Inner" open={inner} onOpenChange={setInner}>
          <button type="button">Finish</button>
        </DialogShell>
      </DialogShell>
    </>
  );
}

it("unwinds one dialog and restores its launcher per Escape", async () => {
  render(<Layers />);
  const start = screen.getByText("Start");
  start.focus();
  fireEvent.click(start);
  const next = await screen.findByText("Next");
  next.focus();
  fireEvent.click(next);
  const inner = await screen.findByRole("dialog", { name: "Inner" });
  await waitFor(() => expect(inner.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(next));
  expect(screen.queryByRole("dialog", { name: "Inner" })).toBeNull();
  expect(screen.getByRole("dialog", { name: "Outer" })).toBeTruthy();
  fireEvent.keyDown(next, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(start));
  expect(screen.queryByRole("dialog")).toBeNull();
});

function sizeViewport() {
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
}

it("discards both stale library and stale filter responses after a rapid switch", async () => {
  sizeViewport();
  mockConvertFileSrc("windows");
  const replies: ((page: WorkspacePage) => void)[] = [];
  const browse = vi.fn(() => new Promise<WorkspacePage>((resolve) => replies.push(resolve)));
  fakeBackend.typed({ workspace_browse: browse });
  const wall = (libraryId: string, reloadKey: number, filtered = false) => (
    <Wall
      workspaceScope={{ kind: "library", libraryId, scope: { kind: "all" } }}
      scope={{ kind: "all" }}
      conditions={{ conditions: filtered ? [{ any: [{ kind: "taggingUnfinished" }], negate: false }] : [] }}
      selected={new Set()}
      onSelectionChange={vi.fn()}
      onOpenImage={vi.fn()}
      viewerOpen={false}
      safeMode={false}
      reloadKey={reloadKey}
    />
  );
  const view = render(wall("L2", 0));
  await waitFor(() => expect(browse).toHaveBeenCalledTimes(1));
  view.rerender(wall("L1", 1));
  await waitFor(() => expect(browse).toHaveBeenCalledTimes(2));
  view.rerender(wall("L1", 2, true));
  await waitFor(() => expect(browse).toHaveBeenCalledTimes(3));
  for (const index of [2, 1, 0]) {
    await act(async () => replies[index](workspacePage([{ id: String(index), width: 100, height: 100 }], 3 - index)));
    expect(Array.from(document.querySelectorAll<HTMLElement>(".card"), (card) => card.dataset.id)).toEqual(["2"]);
    expect(document.querySelector<HTMLElement>(".wall")?.dataset.total).toBe("1");
  }
});

function Locations() {
  const [scope, select] = useState<WorkspaceScope>({ kind: "all" });
  useWorkspaceHistory(scope, false, select);
  return (
    <>
      <output>{scope.kind}</output>
      <button type="button" onClick={() => select({ kind: "trash" })}>
        Trash
      </button>
      <button type="button" onClick={() => select({ kind: "library", libraryId: "L1", scope: { kind: "all" } })}>
        Library
      </button>
    </>
  );
}
function History() {
  const nav = useNavigationHistory("browse", vi.fn(), false, 0, "explicit", null, false, smartFolders, vi.fn());
  return (
    <NavigationContext value={nav}>
      <Locations />
    </NavigationContext>
  );
}
it("moves once per side click, stops at both ends and drops forward history on branching", async () => {
  backend();
  const key = workspaceDirectoriesKey(false);
  const stop = workspaceDirectoriesMirror.subscribe(key, () => {});
  try {
    await waitFor(() => expect(workspaceDirectoriesMirror.snapshot(key).value).toBeTruthy());
    render(<History />);
    const side = (button: number, expected: string) => {
      for (const type of ["mousedown", "pointerup", "mouseup", "auxclick"])
        fireEvent(window, new MouseEvent(type, { button, cancelable: true }));
      expect(screen.getByRole("status").textContent).toBe(expected);
    };
    side(3, "all");
    fireEvent.click(screen.getByText("Library"));
    fireEvent.click(screen.getByText("Trash"));
    side(4, "trash");
    side(3, "library");
    side(3, "all");
    side(3, "all");
    side(4, "library");
    side(3, "all");
    fireEvent.click(screen.getByText("Trash"));
    side(4, "trash");
  } finally {
    stop();
  }
});

it("removes a cancelled waiting toast and promotes the updated priority item", async () => {
  function Trigger() {
    const toast = useToast();
    return (
      <button
        type="button"
        onClick={() => {
          const active = toast.error("Active", { queue: 1 });
          const cancelled = toast.error("Cancelled", { queue: 2 });
          const pending = toast.error("Pending", { queue: 1 });
          toast.update(pending, { title: "Updated", tone: "error" });
          toast.close(cancelled);
          toast.close(active);
        }}
      >
        Run
      </button>
    );
  }
  render(<Trigger />);
  fireEvent.click(screen.getByText("Run"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Updated"));
  expect(screen.queryByText("Cancelled")).toBeNull();
  expect(screen.queryByText("Pending")).toBeNull();
});

it("keeps the pointer menu within the bottom-right viewport edges", async () => {
  sizeViewport();
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(160);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);
  render(
    <PointerMenu point={{ x: 799, y: 599 }} label="Actions" onClose={vi.fn()}>
      Copy
    </PointerMenu>,
  );
  const positioner = (await screen.findByRole("menu")).closest<HTMLElement>(".k-positioner")!;
  await waitFor(() => expect(positioner.style.transform).toContain("translate"));
  const [x, y] = Array.from(positioner.style.transform.matchAll(/(-?[\d.]+)px/g), (m) => Number(m[1]));
  expect(x).toBeGreaterThanOrEqual(4);
  expect(y).toBeGreaterThanOrEqual(4);
  expect(x + 160).toBeLessThanOrEqual(796);
  expect(y + 120).toBeLessThanOrEqual(596);
});
