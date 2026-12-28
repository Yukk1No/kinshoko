import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Copy,
  Image,
  Maximize,
  Pin,
  RotateCw,
  Trash,
  XSmall,
} from "kubai-icons-react/line";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { Dock, type DockItem } from "../ui/Dock";
import { MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import type { ThumbnailIssue } from "./CaptureTile";

const icon = (Glyph: typeof Pin) => <Glyph size={14} strokeWidth={1.75} trigger="parent" />;

export type CaptureMenuTarget =
  | { kind: "card"; entry: CaptureEntry; issue?: ThumbnailIssue; collectBlocked: string | null }
  | { kind: "selection"; ids: string[]; collectBlocked: string | null }
  | { kind: "blank"; canSelectAll: boolean; canClean: boolean };

export type CaptureMenuActions = {
  retry: (id: string) => void;
  pin: (id: string) => void;
  pinAgain: (id: string) => void;
  preview: (id: string) => void;
  copy: (id: string) => void;
  collect: (ids: string[]) => void;
  collectTo: (ids: string[]) => void;
  openInLibrary: (entry: CaptureEntry) => void;
  remove: (ids: string[]) => void;
  pinMany: (ids: string[]) => void;
  selectAll: () => void;
  clean: () => void;
};

/**
 * 截图侧栏的右键菜单：一张卡片、选中的几张，或空白处。
 * 已收藏的卡片只给“再收藏到…”与“在图库里查看”，不再给直存的“收藏”，免得同一张又存进同一个图库。
 */
export function CaptureMenu({ target, actions }: { target: CaptureMenuTarget | null; actions: CaptureMenuActions }) {
  const { t } = useTranslation("desktop", { keyPrefix: "history" });
  if (!target) return null;
  let items: ReactNode;
  if (target.kind === "blank") {
    if (!target.canSelectAll && !target.canClean) return null;
    items = (
      <>
        {target.canSelectAll && (
          <MenuItem icon={icon(Check)} kbd="Ctrl A" onClick={actions.selectAll}>
            {t("selectAll")}
          </MenuItem>
        )}
        {target.canClean && (
          <MenuItem icon={icon(Trash)} danger onClick={actions.clean}>
            {t("cleanUncollected")}
          </MenuItem>
        )}
      </>
    );
  } else if (target.kind === "selection") {
    const { ids } = target;
    const count = ids.length;
    items = (
      <>
        <MenuItem icon={icon(Pin)} onClick={() => actions.pinMany(ids)}>
          {t("pinSelected", { count })}
        </MenuItem>
        <MenuItem
          icon={icon(BookmarkPlus)}
          disabled={target.collectBlocked !== null}
          onClick={() => actions.collect(ids)}
        >
          {t("collectSelected", { count })}
        </MenuItem>
        <MenuItem
          icon={icon(BookmarkPlus)}
          disabled={target.collectBlocked !== null}
          onClick={() => actions.collectTo(ids)}
        >
          {t("collectTo")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={icon(Trash)} kbd="Delete" danger onClick={() => actions.remove(ids)}>
          {t("deleteSelected", { count })}
        </MenuItem>
      </>
    );
  } else {
    const { entry, issue, collectBlocked } = target;
    const missing = issue !== undefined;
    const { id } = entry;
    const collected = entry.collectionState === "collected" && entry.collected.length > 0;
    const blocked = missing || collectBlocked !== null;
    items = (
      <>
        {issue === "failed" && (
          <MenuItem icon={icon(RotateCw)} onClick={() => actions.retry(id)}>
            {t("retry")}
          </MenuItem>
        )}
        <MenuItem icon={icon(Pin)} kbd="Enter" disabled={missing} onClick={() => actions.pin(id)}>
          {entry.pinned ? t("bringToFront") : t("pin")}
        </MenuItem>
        {entry.pinned && (
          <MenuItem icon={icon(Pin)} disabled={missing} onClick={() => actions.pinAgain(id)}>
            {t("pinAgain")}
          </MenuItem>
        )}
        <MenuItem icon={icon(Maximize)} kbd="Space" disabled={missing} onClick={() => actions.preview(id)}>
          {t("preview")}
        </MenuItem>
        <MenuItem icon={icon(Copy)} kbd="Ctrl C" disabled={missing} onClick={() => actions.copy(id)}>
          {t("copy")}
        </MenuItem>
        {collected ? (
          <>
            <MenuItem icon={icon(BookmarkCheck)} disabled={blocked} onClick={() => actions.collectTo([id])}>
              {t("collectElsewhere")}
            </MenuItem>
            <MenuItem icon={icon(Image)} onClick={() => actions.openInLibrary(entry)}>
              {t("openInLibrary")}
            </MenuItem>
          </>
        ) : (
          <>
            <MenuItem icon={icon(BookmarkPlus)} disabled={blocked} onClick={() => actions.collect([id])}>
              {t("collect")}
            </MenuItem>
            <MenuItem icon={icon(BookmarkPlus)} disabled={blocked} onClick={() => actions.collectTo([id])}>
              {t("collectTo")}
            </MenuItem>
          </>
        )}
        <MenuSeparator />
        <MenuItem icon={icon(Trash)} kbd="Delete" danger onClick={() => actions.remove([id])}>
          {t("delete")}
        </MenuItem>
      </>
    );
  }
  return <MenuPopup label={t("menuLabel")}>{items}</MenuPopup>;
}

/** 多选时纸底的小 Dock：读数 | 钉住 · 收藏 · 删除 | 退出选择。窄栏只写数字。 */
export function CaptureDock({
  count,
  compact,
  collectBlocked,
  onSelect,
}: {
  count: number;
  compact: boolean;
  collectBlocked: string | null;
  onSelect: (id: "pin" | "collect" | "delete" | "stop") => void;
}) {
  const { t } = useTranslation("desktop", { keyPrefix: "history" });
  const size = compact ? 14 : 16;
  const items: DockItem[] = [
    { id: "pin", label: t("pin"), icon: <Pin size={size} strokeWidth={1.75} trigger="parent" /> },
    {
      id: "collect",
      label: t("collect"),
      icon: <BookmarkPlus size={size} strokeWidth={1.75} trigger="parent" />,
      disabled: collectBlocked !== null,
      note: collectBlocked ?? undefined,
    },
    {
      id: "delete",
      label: t("delete"),
      icon: <Trash size={size} strokeWidth={1.75} trigger="parent" />,
      tone: "danger",
      shortcut: "Delete",
    },
    "sep",
    {
      id: "stop",
      label: t("stopSelecting"),
      icon: <XSmall size={size} strokeWidth={1.75} trigger="parent" />,
      shortcut: "Esc",
    },
  ];
  return (
    <div className="capture-dock">
      <Dock
        label={t("dockLabel")}
        readout={compact ? String(count) : t("selectedCount", { count })}
        items={items}
        onSelect={(id) => onSelect(id as "pin" | "collect" | "delete" | "stop")}
      />
    </div>
  );
}
