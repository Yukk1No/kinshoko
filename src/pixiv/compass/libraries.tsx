import { useEffect, useRef, useState } from "react";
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

/**
 * 订阅收进哪个图库的选项（#739）：只选图库，不选文件夹。列出能收进去的图库；同名的带上最短能分开的路径；
 * 正在用的图库不可用（离线或没打开）时也列出来，但不能选。
 */
export function libraryRows(providers: readonly WorkspaceDirectory[], current: string | null): LibraryRow[] {
  const usable = providers.filter((p) => !p.registration.unavailable && p.sidebar);
  const shown = usable.map((p) => p.registration.library);
  const sameName = (name: string) => shown.filter((l) => l.name.toLowerCase() === name.toLowerCase());
  const rows: LibraryRow[] = shown.map((library) => {
    const twins = sameName(library.name);
    return {
      id: library.id,
      name: library.name,
      hint:
        twins.length > 1
          ? libraryPathHint(
              library.root,
              twins.map((l) => l.root),
            )
          : null,
      offline: false,
      missing: false,
    };
  });
  if (current && !rows.some((row) => row.id === current)) {
    const known = providers.find((p) => p.registration.library.id === current)?.registration.library;
    rows.unshift({ id: current, name: known?.name ?? "", hint: null, offline: !!known, missing: !known });
  }
  return rows;
}

/** 收进的图库现在怎样：能用、未连接、已移除；图库名单还没读到时是 `loading`，不当成出了问题。 */
export type LibraryState = "ok" | "offline" | "missing" | "loading";

/** 当前图库的名字与状态；没有设图库时 `name` 为空。 */
export function useLibraryRows(current: string | null) {
  const { providers, ready } = useSaveDestination();
  const rows = ready ? libraryRows(providers, current) : [];
  const row = current ? rows.find((r) => r.id === current) : undefined;
  const state: LibraryState = !ready ? "loading" : row?.missing ? "missing" : row?.offline ? "offline" : "ok";
  return { rows, name: row?.name ?? "", state };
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
  // 开着时按下的正是触发按钮：焦点移过去不算离开，收起交给随后的那一下点击，不然先收起、点击又打开。
  const pressingAnchor = useRef(false);
  useEffect(() => {
    if (!open) return;
    pressingAnchor.current = false;
    const press = (e: PointerEvent) => {
      pressingAnchor.current = e.target instanceof Node && !!anchor?.contains(e.target);
    };
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [open, anchor]);
  const rows = ready ? libraryRows(providers, current) : [];
  const registered = providers.map((p) => p.registration.library);
  const rootOf = (id: string) => registered.find((l) => l.id === id)?.root;
  const offline: LibraryRow[] = (ready ? registered : [])
    .filter((l) => !rows.some((row) => row.id === l.id))
    .map((l) => ({ id: l.id, name: l.name, hint: null, offline: true, missing: false }));
  const libraries = [...rows, ...offline].map((row): PickerItem => {
    const root = rootOf(row.id);
    const hints = [row.hint, row.offline && td("libraryOffline")].filter(Boolean);
    return {
      id: row.id,
      label: row.missing ? t("browse.savesIntoMissing") : row.name,
      icon: <Library size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
      detail: hints.length ? hints.join(td("detailJoin")) : undefined,
      tip: root,
      reason: root,
      disabled: disabled || row.offline || row.missing,
    };
  });
  if (!ready) libraries.push({ id: "", label: td("loading"), disabled: true });
  const items: PickerItem[] = [
    ...libraries.map((item, i) => (i === libraries.length - 1 ? { ...item, divider: true } : item)),
    {
      id: NEW_LIBRARY,
      label: t("browse.newLibrary"),
      icon: <FolderPlus size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />,
      disabled,
    },
  ];
  return (
    <PickerPopover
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
      onClose={(restore) => {
        if (restore || !pressingAnchor.current) onClose(restore);
      }}
    />
  );
}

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
