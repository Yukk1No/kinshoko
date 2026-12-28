import { fireEvent, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { EmptyWorkspace } from "../shell/EmptyWorkspace";
import { fakeBackend } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

vi.mock("../library/WorkspacePane", () => ({ WorkspacePane: () => null }));
vi.mock("../desktop/CaptureHistoryPanel", () => ({ CaptureHistoryPanel: () => null }));

it.each(["browse", "captures", "groups", "empty"] as const)(
  "侧栏标题和空白都能拖窗，收起按钮仍可点（%s）",
  (section) => {
    fakeBackend.typed({ desk_reference_groups: { onDesk: null, favorites: [], recent: [], older: [] } });
    const collapse = vi.fn();
    const { container } = render(
      <ToastProvider>
        {section === "empty" ? (
          <EmptyWorkspace
            hasProviders={false}
            section="captures"
            setPaneOpen={collapse}
            captureRequest={null}
            collectionHandled={vi.fn()}
            opened={false}
            createPage={false}
            changed={vi.fn()}
            setCreating={vi.fn()}
            setShowCreate={vi.fn()}
            creating={false}
          />
        ) : (
          <WorkspaceSidebar
            section={section}
            onPaneOpen={collapse}
            libraryControls={<h2 className="k-title">图库</h2>}
            status={null}
            workspaceScope={{ kind: "all" }}
            safe
            reloadKey={0}
            onError={vi.fn()}
            recheck={vi.fn()}
            onScope={vi.fn()}
          />
        )}
      </ToastProvider>,
    );
    const head = container.querySelector(".pane-head")!;
    expect(head.getAttribute("data-tauri-drag-region")).toBe("deep");
    expect(head.querySelector(".k-title")).toBeTruthy();
    const button = head.querySelector("button")!;
    expect(button.hasAttribute("data-tauri-drag-region")).toBe(false);
    fireEvent.click(button);
    expect(collapse).toHaveBeenCalledWith(false);
  },
);
