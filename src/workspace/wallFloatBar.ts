import type { ComponentProps } from "react";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { SelectionSummary } from "../bindings/SelectionSummary";
import { selectionPin } from "../wall/selectionPin";
import type { WallFloats } from "../wall/WallFloats";
import type { WallMenuActions } from "../wall/WallMenu";
import { removeLeaving, type RemoveCards } from "../wall/removal";
import type { useWorkspaceInspector } from "./useWorkspaceInspector";

// 图片墙右下角多选悬浮栏的入参，原样从 LibraryWorkspace.tsx 移出。

type Inspector = ReturnType<typeof useWorkspaceInspector>;

export function wallFloatBar({
  frozen,
  pinTarget,
  inspected,
  hidden,
  viewerOpen,
  selectionLibrary,
  panelIds,
  scope,
  selectionIsCurrent,
  onClear,
  reloadKey,
  onError,
  safe,
  selectedCards,
  wallActions,
  removeCards,
  onUndo,
}: {
  frozen?: SelectionSummary;
  pinTarget: Parameters<typeof selectionPin>[0];
  inspected: Inspector["inspected"];
  hidden: boolean;
  viewerOpen: boolean;
  selectionLibrary: Inspector["selectionLibrary"];
  panelIds: Inspector["panelIds"];
  scope: BrowseScope;
  selectionIsCurrent: () => boolean;
  onClear: () => void;
  reloadKey: number;
  onError: (error: unknown) => void;
  safe: boolean;
  selectedCards: Inspector["selectedCards"];
  /** 先把卡片从墙上移走（#290、#181）。 */
  removeCards: RemoveCards;
  onUndo?: () => void;
  wallActions: WallMenuActions;
}): ComponentProps<typeof WallFloats>["bar"] {
  if (inspected !== null || hidden || viewerOpen || (frozen?.count ?? selectedCards.length) < 2) return null;
  const common = {
    scope,
    pin: selectionPin(pinTarget, frozen?.count, wallActions),
    selectionIsCurrent,
    onClear,
    reloadKey,
    onError,
    safeMode: safe,
  };
  if (frozen) {
    return {
      ...common,
      libraryId: selectionLibrary,
      ids: [],
      count: frozen.count,
      frozenActions: {
        folderLibrary: frozen.libraries.length === 1 ? frozen.libraries[0].libraryId : null,
        edit: (edits, clear) => wallActions.edit([], edits, clear),
        purge: () => wallActions.purge([]),
      },
    };
  }
  if (selectionLibrary !== null) {
    if (panelIds.length < 2) return null;
    return {
      ...common,
      libraryId: selectionLibrary,
      ids: panelIds,
      removeSelected: (intent) => (gone) => removeLeaving(selectedCards, gone, intent, removeCards),
      onUndo,
    };
  }
  return {
    ...common,
    libraryId: null,
    ids: selectedCards.map((card) => card.id),
    acrossLibraries: {
      purge: () => wallActions.purge(selectedCards),
      folderLibrary:
        new Set(selectedCards.map((card) => card.libraryId)).size === 1 ? (selectedCards[0].libraryId ?? null) : null,
      edit: (edits, clear) => wallActions.edit(selectedCards, edits, clear),
    },
  };
}
