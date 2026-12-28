import { ArrowDownToLine, FolderInput, Heart, Plus, RotateCw, UserMinus, XSmall } from "kubai-icons-react/line";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Dock, type DockItem } from "../../ui/Dock";
import { LibraryPicker } from "./libraries";
import type { CompassSelection } from "./types";

const ICON = { size: 18, strokeWidth: 1.75, trigger: "parent" } as const;

/**
 * 多选时罗盘 Dock 换成的批量动作，统一承接三处多选：作品（收藏、收进图库、收到别处…）、托盘里的页（收进图库或
 * 再收一次、收到别处…）、画师目录（订阅到图库、改收进的库、取消订阅）。最后一项退出选择。读数是选了几件、几页或几位。
 */
export function SelectionDock({ selection, compact }: { selection: CompassSelection; compact: boolean }) {
  const { t } = useTranslation("subscriptions");
  const busy = selection.kind === "artists" && !!selection.busy;
  const { count } = selection;
  /** 开着图库名单的那一格：“订阅到图库”或“改收进的库”。 */
  const [picking, setPicking] = useState<"subscribe" | "library" | null>(null);
  const dock = useRef<HTMLElement | null>(null);
  const cell = (id: string) =>
    dock.current?.querySelector<HTMLElement>(`[data-dock-id="${id}"] > .k-dock-item`) ?? null;
  const toggle = (id: "subscribe" | "library") => () => setPicking((now) => (now === id ? null : id));
  const clear: DockItem = {
    id: "clear",
    label: t("browse.stopSelecting"),
    tone: "danger",
    icon: <XSmall {...ICON} />,
  };
  let label: string;
  let short: string;
  let items: DockItem[];
  const actions: Record<string, () => void> = { clear: selection.onClear };
  switch (selection.kind) {
    case "works": {
      const disabled = !!selection.disabled;
      label = t("browse.selectedWorks", { count });
      short = t("compass.worksShort", { count });
      items = [
        { id: "favorite", label: t("browse.bothShort"), tone: "primary", icon: <Heart {...ICON} />, disabled },
        { id: "collect", label: t("browse.collect"), icon: <ArrowDownToLine {...ICON} />, disabled },
        { id: "elsewhere", label: t("browse.collectElsewhere"), icon: <FolderInput {...ICON} />, disabled },
      ];
      Object.assign(actions, {
        favorite: selection.onFavorite,
        collect: selection.onCollect,
        elsewhere: selection.onCollectElsewhere,
      });
      break;
    }
    case "pages": {
      const disabled = !!selection.disabled;
      label = t("browse.selectedPages", { count });
      short = t("compass.pagesShort", { count });
      items = [
        {
          id: "collect",
          label: selection.allCollected ? t("browse.collectAgain") : t("browse.collect"),
          tone: "primary",
          icon: selection.allCollected ? <RotateCw {...ICON} /> : <ArrowDownToLine {...ICON} />,
          disabled,
        },
        { id: "elsewhere", label: t("browse.collectElsewhere"), icon: <FolderInput {...ICON} />, disabled },
      ];
      Object.assign(actions, { collect: selection.onCollect, elsewhere: selection.onCollectElsewhere });
      break;
    }
    case "artists":
      label = t("browse.selectedCount", { count });
      short = t("compass.artistsShort", { count });
      items = [
        ...(selection.subscribable > 0
          ? [
              {
                id: "subscribe",
                label: t("browse.subscribeToLibrary"),
                tone: "primary" as const,
                icon: <Plus {...ICON} />,
                disabled: busy,
                popup: "dialog" as const,
                expanded: picking === "subscribe",
              },
            ]
          : []),
        ...(selection.unsubscribable > 0
          ? [
              {
                id: "library",
                label: t("browse.changeLibrary"),
                tone: selection.subscribable > 0 ? undefined : ("primary" as const),
                icon: <FolderInput {...ICON} />,
                disabled: busy,
                popup: "dialog" as const,
                expanded: picking === "library",
              },
              { id: "unsubscribe", label: t("browse.unsubscribe"), icon: <UserMinus {...ICON} />, disabled: busy },
            ]
          : []),
      ];
      Object.assign(actions, {
        subscribe: toggle("subscribe"),
        library: toggle("library"),
        unsubscribe: selection.onUnsubscribe,
      });
      break;
  }
  // 写入开始、或选择变了让那一格没了，名单跟着收起。
  const offered = !busy && items.some((item) => item !== "sep" && item.id === picking);
  if (picking && !offered) setPicking(null);
  const subscribing = picking === "subscribe";
  return (
    <>
      <Dock
        label={label}
        items={[...items, "sep", clear]}
        onSelect={(id) => actions[id]?.()}
        readout={<b>{compact ? short : label}</b>}
        buttonRef={(button) => {
          if (button) dock.current = button.closest<HTMLElement>("[role='toolbar']");
        }}
      />
      {selection.kind === "artists" && picking && offered && (
        <LibraryPicker
          key={picking}
          open
          anchor={cell(picking)}
          side="top"
          align="center"
          // 多选浮条内边距 8 + 浮层常规间距 6。
          offset={14}
          current={subscribing ? null : selection.libraryId}
          onPick={subscribing ? selection.onSubscribe : selection.onPickLibrary}
          onCreate={
            subscribing
              ? (selection.onCreateSubscriptionLibrary ?? selection.onCreateLibrary)
              : selection.onCreateLibrary
          }
          onClose={(restore) => {
            setPicking(null);
            if (restore) cell(picking)?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
