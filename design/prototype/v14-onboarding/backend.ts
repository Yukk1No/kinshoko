// 教程之外的正式界面用的假后端：沿用 main-window-material 的样本后端，换成一座“我的参考”图库，或还没有图库的样子。
import { emit } from "@tauri-apps/api/event";
import type { Settings } from "./state";

type Reply = (args: Record<string, unknown>) => unknown;
let sampleBrowse: Reply | undefined;
export const CLOSE = "prototype:close";

export async function installGuideBackend({ library, imported, name, settings }: { library: boolean; imported: boolean; name: string; settings: Settings }) {
  // 样本后端在加载时读地址栏的 catalog；借用一下再还原。
  const here = location.href;
  const catalog = new URL("./art/catalog.json?url", import.meta.url).pathname;
  history.replaceState(null, "", `${location.pathname}?catalog=${encodeURIComponent(catalog)}`);
  const { installBackend, loadCatalog, replies } = await import("../main-window-material/backend");
  await import("../main-window-material/colors");
  await loadCatalog();
  history.replaceState(null, "", here);

  const all = replies as Record<string, Reply>;
  const browse = (sampleBrowse ??= all.workspace_browse);
  const info = { id: "L1", name, root: `D:\\${name}` };
  const registrations = library ? [{ library: info, unavailable: null }] : [];
  const status = { revision: "guide", libraries: registrations };
  const sidebar = { all: imported ? 41 : 0, trash: 0, folders: [] };
  let shell = {
    ...(all.shell_settings({}) as object),
    autostart: settings.boot,
    shortcuts: [],
  };
  Object.assign(all, {
    registered_libraries: () => registrations,
    open_last_library: () => (library ? info : null),
    current_library: () => (library ? info : null),
    workspace_status: () => status,
    workspace_directories: () => ({
      status,
      registrationOrder: registrations.map((one) => one.library.id),
      providers: registrations.map((registration) => ({ registration, unassigned: sidebar.all, descendants: {}, sidebar })),
    }),
    workspace_sidebar: () => sidebar,
    workspace_browse: (args: Record<string, unknown>) =>
      imported ? { ...(browse(args) as object), status } : { cards: [], nextCursor: null, total: 0, status },
    desk_reference_groups: () => ({ onDesk: null, favorites: [], recent: [], older: [] }),
    shell_settings: () => shell,
    change_setting: (args: Record<string, unknown>) => {
      const change = args.change as { kind: string; on?: boolean } | undefined;
      if (change?.kind && change.on !== undefined) shell = { ...shell, [change.kind]: change.on };
      return shell;
    },
    subscription_status: () => ({ enabled: false, login: { state: "loggedOut" }, signingIn: false, checking: false, newCount: 0, backoffUntil: null }),
    close: () => void dispatchEvent(new Event(CLOSE)),
  } satisfies Record<string, Reply>);
  installBackend();
  return { refresh: () => emit("workspace-changed", status) };
}
