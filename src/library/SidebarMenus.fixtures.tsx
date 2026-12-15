// 侧栏菜单测试的共用夹具：图库森林、动作命令应答表与渲染帮手。
import { beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { WorkspacePane } from "./WorkspacePane";
import { ToastProvider } from "../ui/Toast";
import { fakeBackend } from "../test/backend";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { BrowseScope } from "../bindings/BrowseScope";
import { SmartFolderContext, type SmartFolderActions } from "../workspace/useSmartFolders";

// 侧栏右键菜单（#102 表“侧栏”三行，#114）：文件夹、图库标题与回收站。
export const names: Record<string, string> = { A: "人物参考", B: "风景参考" };
export const registrations = ["A", "B"].map((id) => ({
  library: { id, name: names[id], root: `D:\\${id}\\参考` },
  unavailable: null as import("../bindings/CommandError").CommandError | null,
}));
export const forest = (): WorkspaceDirectories => ({
  status: { revision: "r", libraries: registrations },
  registrationOrder: ["A", "B"],
  providers: registrations.map((registration) => ({
    registration: { ...registration, library: { ...registration.library } },
    unassigned: 1,
    descendants: {},
    sidebar: {
      all: 3,
      trash: registration.library.id === "A" ? 2 : 0,
      folders: [
        {
          id: registration.library.id + "-root",
          name: "人物",
          count: 1,
          children: [{ id: registration.library.id + "-child", name: "动作", count: 1, children: [] }],
        },
      ],
    },
  })),
});
export const inA = (local: BrowseScope): WorkspaceScope => ({ kind: "library", libraryId: "A", scope: local });
export const section = (id: string) => document.querySelector<HTMLElement>(`[data-library-id="${id}"]`)!;
export const settle = () =>
  act(async () => {
    await Promise.resolve();
  });
export const rows = (menu: HTMLElement) =>
  [...menu.querySelectorAll("[role^='menuitem']")].map((row) => row.textContent);
export const enabled = (menu: HTMLElement, name: string) =>
  within(menu).getByRole("menuitem", { name }).getAttribute("aria-disabled") !== "true";

export const calls: { command: string; args: Record<string, unknown> }[] = [];
export const answers: Record<string, unknown> = {};
export const onScope = vi.fn();
export const onError = vi.fn();
export const onMessage = vi.fn();
beforeEach(() => {
  calls.length = 0;
  for (const key of Object.keys(answers)) delete answers[key];
  onScope.mockClear();
  onError.mockClear();
});
/** 侧栏菜单发出的动作命令：默认答 void（`null`）；`answers` 给某条换成别的回答，`Error` 让它失败。 */
export const ACTIONS = [
  "reveal_library",
  "unregister_library",
  "rename_library",
  "create_folder",
  "rename_folder",
  "move_folder",
  "delete_folder",
  "restore_folder",
  "preview_empty_trash_batch",
  "permanent_delete_batch",
  "preview_empty_trash",
  "permanent_delete",
  "share_export_preview",
  "pick_share_export_path",
  "export_share_package",
];
export const actions = () =>
  Object.fromEntries(
    ACTIONS.map((command) => [
      command,
      (args: Record<string, unknown>) => {
        calls.push({ command, args });
        const answer = answers[command];
        if (answer instanceof Error) throw { code: "message", message: answer.message };
        return answer ?? null;
      },
    ]),
  );

export async function show(
  scope: WorkspaceScope,
  value = forest(),
  extra: Partial<Parameters<typeof WorkspacePane>[0]> = {},
  /** 智能文件夹的动作：给了才有智能文件夹的菜单项（挡板打开时 App 给的就是它）。 */
  smart: SmartFolderActions | null = null,
) {
  const backend = fakeBackend.typed({ workspace_directories: value, ...actions() });
  const pane = (props: Partial<Parameters<typeof WorkspacePane>[0]>) => (
    <ToastProvider>
      <SmartFolderContext value={smart}>
        <WorkspacePane
          status={{ revision: "r", libraries: registrations }}
          scope={scope}
          safeMode
          reloadKey={0}
          onScope={onScope}
          onError={onError}
          onMessage={onMessage}
          {...extra}
          {...props}
        />
      </SmartFolderContext>
    </ToastProvider>
  );
  const view = render(pane({}));
  await settle();
  await settle();
  return {
    ...view,
    backend,
    update: (props: Partial<Parameters<typeof WorkspacePane>[0]>) => view.rerender(pane(props)),
  };
}
export const openOn = async (node: HTMLElement, label: string) => {
  fireEvent.contextMenu(node, { clientX: 20, clientY: 20 });
  return screen.findByRole("menu", { name: label });
};
