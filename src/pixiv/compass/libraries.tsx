import { memo, useMemo, useRef, useState, type ComponentProps } from "react";
import { FolderPlus, Library } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { WorkspaceDirectory } from "../../bindings/WorkspaceDirectory";
import { useSaveDestination } from "../../library/SaveDestination";
import { libraryPathHint } from "../../library/library-path";
import { PickerPopover, type PickerItem } from "../../ui/PickerPopover";

/**
 * 名单里的一个图库：`hint` 是同名图库的路径提示。`offline`（登记着但未连接）与 `missing`（已移除）的只显示不能选。
 */
export type LibraryRow = { id: string; name: string; hint: string | null; offline: boolean; missing: boolean };

// SaveDestinationProvider 在目录不变时复用 providers；所有卡片共享这一次索引，不缓存译文。
const indexes = new WeakMap<readonly WorkspaceDirectory[], ReturnType<typeof buildIndex>>();

function buildIndex(providers: readonly WorkspaceDirectory[]) {
  const byId = new Map<string, WorkspaceDirectory>();
  const roots = new Map<string, string[]>();
  const usable: WorkspaceDirectory[] = [];
  const offline: WorkspaceDirectory[] = [];
  for (const provider of providers) {
    const { id, name, root } = provider.registration.library;
    byId.set(id, provider);
    if (!available(provider)) {
      offline.push(provider);
      continue;
    }
    usable.push(provider);
    const key = name.toLowerCase();
    const group = roots.get(key);
    if (group) group.push(root);
    else roots.set(key, [root]);
  }

  // 只有目录筛选或打开名单才需要同名路径提示，每份目录只算一次。
  let rows: LibraryRow[] | undefined;
  return {
    byId,
    offline,
    rows: () =>
      (rows ??= usable.map(
        ({
          registration: {
            library: { id, name, root },
          },
        }) => {
          const twins = roots.get(name.toLowerCase())!;
          const hint = twins.length > 1 ? libraryPathHint(root, twins) : null;
          return { id, name, hint, offline: false, missing: false };
        },
      )),
  };
}

function available(provider: WorkspaceDirectory) {
  return !provider.registration.unavailable && !!provider.sidebar;
}

function libraryIndex(providers: readonly WorkspaceDirectory[]) {
  let index = indexes.get(providers);
  if (!index) {
    index = buildIndex(providers);
    indexes.set(providers, index);
  }
  return index;
}

/** 目录筛选与换库共用可用图库；当前库不可用时也显示在开头。 */
export function libraryRows(providers: readonly WorkspaceDirectory[], current: string | null): LibraryRow[] {
  const index = libraryIndex(providers);
  const rows = index.rows();
  if (!current) return rows;
  const provider = index.byId.get(current);
  if (provider && available(provider)) return rows;
  const name = provider?.registration.library.name ?? "";
  return [{ id: current, name, hint: null, offline: !!provider, missing: !provider }, ...rows];
}

export function useLibraryRows(current: string | null) {
  const { providers, ready } = useSaveDestination();
  return { rows: ready ? libraryRows(providers, current) : [] };
}

export type LibraryState = "ok" | "offline" | "missing" | "loading";

/** 卡片和顶部只查当前库，名单还没读到时不误报已移除。 */
export function useCurrentLibrary(current: string | null): { name: string; state: LibraryState } {
  const { providers, ready } = useSaveDestination();
  if (!ready) return { name: "", state: "loading" };
  if (!current) return { name: "", state: "ok" };
  const provider = libraryIndex(providers).byId.get(current);
  if (!provider) return { name: "", state: "missing" };
  return { name: provider.registration.library.name, state: available(provider) ? "ok" : "offline" };
}

/** 名单末尾“新建图库…”一行的值；不会是图库 ID。 */
const NEW_LIBRARY = "\u0000new-library";

/**
 * 订阅收进哪个图库的名单（设计系统「选择浮层」）：订阅页各处改库、批量订阅都用这一份。只选图库，不选文件夹。
 * 能用的图库在前，同名的在名称下写最短能分开的路径；没连接的都留在单子里，写“未连接”，不能选；末尾是“新建图库…”。
 *
 * 开合由调用方管。菜单里只放“改收进的库”一行，由 `useLibraryHandoff` 接到这里。
 */
export function LibraryPicker({
  open,
  anchor,
  current,
  disabled = false,
  side,
  align,
  offset,
  onPick,
  onCreate,
  onClose,
}: {
  open: boolean;
  anchor: HTMLElement | null;
  /** 现在收进的图库（打勾）；几条收进不同的库，或还没有选过时为空。 */
  current: string | null;
  /** 正在写：名单照样看得到，但都不能选。 */
  disabled?: boolean;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  offset?: number;
  onPick: (libraryId: string) => void;
  onCreate: () => void;
  onClose: (restore: boolean) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const { t: td } = useTranslation("common", { keyPrefix: "saveDestination" });
  const { providers, ready } = useSaveDestination();
  const items = useMemo(() => {
    if (!open) return null;
    const items: PickerItem[] = [];
    if (ready) {
      const { byId, offline } = libraryIndex(providers);
      const add = (row: LibraryRow) => {
        const root = byId.get(row.id)?.registration.library.root;
        items.push({
          id: row.id,
          label: row.missing ? t("browse.savesIntoMissing") : row.name,
          icon: <Library size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
          detail: row.offline ? td("libraryOffline") : (row.hint ?? undefined),
          tip: root,
          reason: root,
          disabled: disabled || row.offline || row.missing,
        });
      };
      for (const row of libraryRows(providers, current)) add(row);
      for (const provider of offline) {
        const { id, name } = provider.registration.library;
        if (id !== current) add({ id, name, hint: null, offline: true, missing: false });
      }
    } else {
      items.push({ id: "", label: td("loading"), disabled: true });
    }
    const last = items.at(-1);
    if (last) last.divider = true;
    items.push({
      id: NEW_LIBRARY,
      label: t("browse.newLibrary"),
      icon: <FolderPlus size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
      disabled,
    });
    return items;
  }, [open, providers, ready, current, disabled, t, td]);
  return (
    <LibraryPopover
      open={open}
      anchor={anchor}
      side={side}
      align={align}
      offset={offset}
      label={t("browse.savesIntoMenu")}
      searchLabel={td("findLibrary")}
      empty={td("libraryNotFound")}
      items={items}
      value={current}
      onChoose={(id) => {
        // 先把焦点交回按钮，新建图库的对话框关上后才回得到这里。
        onClose(true);
        if (id === NEW_LIBRARY) onCreate();
        else if (id !== current) onPick(id);
      }}
      onClose={onClose}
    />
  );
}

// 让 Base UI 用打开时的名单退场。收起后不再让 PickerPopover 扫描整份名单。
type PopoverProps = Omit<ComponentProps<typeof PickerPopover>, "items"> & { items: PickerItem[] | null };
const LibraryPopover = memo(
  function LibraryPopover({ items, ...props }: PopoverProps) {
    const [previous, setPrevious] = useState(items);
    if (items && items !== previous) setPrevious(items);
    const shown = items ?? previous;
    return shown && <PickerPopover {...props} items={shown} />;
  },
  (before, after) => !before.open && !after.open,
);

/**
 * 菜单里的“改收进的库”接到 `LibraryPicker`：菜单先收起，下一帧名单挂到同一个按钮上，两层不叠着。
 * 菜单关上时不把焦点交回按钮（`finalFocus`），不然刚打开的名单会因为失去焦点又收起。
 */
export function useLibraryHandoff() {
  const trigger = useRef<HTMLButtonElement>(null);
  const handing = useRef(false);
  const [open, setOpen] = useState(false);
  return {
    trigger,
    open,
    show: () => {
      handing.current = true;
      requestAnimationFrame(() => setOpen(true));
    },
    close: (restore: boolean) => {
      handing.current = false;
      setOpen(false);
      if (restore) trigger.current?.focus({ preventScroll: true });
    },
    finalFocus: () => !handing.current,
    /** 接在 `Menu.Root` 上：再点按钮打开菜单时，名单让开。 */
    onMenuOpenChange: (menuOpen: boolean) => {
      if (!menuOpen) return;
      handing.current = false;
      setOpen(false);
    },
  };
}
