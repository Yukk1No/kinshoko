import { ArrowDownToLine, FolderInput, Heart, Plus, RotateCw, UserMinus, X } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Dock, type DockItem } from "../../ui/Dock";
import { LibraryChoiceItems } from "./libraries";
import type { CompassSelection } from "./types";

const ICON = { size: 18, strokeWidth: 1.75, trigger: "parent" } as const;

/**
 * 多选时罗盘 Dock 换成的批量动作，统一承接三处多选：作品（收藏、收进图库、收到别处…）、托盘里的页（收进图库或
 * 再收一次、收到别处…）、画师目录（订阅到图库、改收进的库、取消订阅）。最后一项退出选择。读数是选了几件、几页或几位。
 */
export function SelectionDock({ selection, compact }: { selection: CompassSelection; compact: boolean }) {
  const { t } = useTranslation("subscriptions");
  const busy = !!selection.busy;
  const { count } = selection;
  const clear: DockItem = {
    id: "clear",
    label: t("browse.stopSelecting"),
    tone: "danger",
    icon: <X {...ICON} />,
  };
  let label: string;
  let short: string;
  let items: DockItem[];
  const actions: Record<string, () => void> = { clear: selection.onClear };
  switch (selection.kind) {
    case "works":
      label = t("browse.selectedWorks", { count });
      short = t("compass.worksShort", { count });
      items = [
        { id: "favorite", label: t("browse.bothShort"), tone: "primary", icon: <Heart {...ICON} />, disabled: busy },
        { id: "collect", label: t("browse.collect"), icon: <ArrowDownToLine {...ICON} />, disabled: busy },
        { id: "elsewhere", label: t("browse.collectElsewhere"), icon: <FolderInput {...ICON} />, disabled: busy },
      ];
      Object.assign(actions, {
        favorite: selection.onFavorite,
        collect: selection.onCollect,
        elsewhere: selection.onCollectElsewhere,
      });
      break;
    case "pages":
      label = t("browse.selectedPages", { count });
      short = t("compass.pagesShort", { count });
      items = [
        {
          id: "collect",
          label: selection.allCollected ? t("browse.collectAgain") : t("browse.collect"),
          tone: "primary",
          icon: selection.allCollected ? <RotateCw {...ICON} /> : <ArrowDownToLine {...ICON} />,
          disabled: busy,
        },
        { id: "elsewhere", label: t("browse.collectElsewhere"), icon: <FolderInput {...ICON} />, disabled: busy },
      ];
      Object.assign(actions, { collect: selection.onCollect, elsewhere: selection.onCollectElsewhere });
      break;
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
                menu: (
                  <LibraryChoiceItems
                    current={null}
                    disabled={busy}
                    onPick={selection.onSubscribe}
                    onCreate={selection.onCreateSubscriptionLibrary ?? selection.onCreateLibrary}
                  />
                ),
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
                menu: (
                  <LibraryChoiceItems
                    current={selection.libraryId}
                    disabled={busy}
                    onPick={selection.onPickLibrary}
                    onCreate={selection.onCreateLibrary}
                  />
                ),
              },
              { id: "unsubscribe", label: t("browse.unsubscribe"), icon: <UserMinus {...ICON} />, disabled: busy },
            ]
          : []),
      ];
      actions.unsubscribe = selection.onUnsubscribe;
      break;
  }
  return (
    <Dock
      label={label}
      items={[...items, "sep", clear]}
      onSelect={(id) => actions[id]?.()}
      readout={<b>{compact ? short : label}</b>}
    />
  );
}
