import type { ComponentProps } from "react";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { SelectionSummary } from "../bindings/SelectionSummary";
import type { WallFloats } from "../wall/WallFloats";
import type { WallMenuActions } from "../wall/WallMenu";
import { removeLeaving, type RemoveCards } from "../wall/removal";
import type { useWorkspaceInspector } from "./useWorkspaceInspector";

// 图片墙右下角多选悬浮栏的入参，原样从 LibraryWorkspace.tsx 移出。

type Inspector = ReturnType<typeof useWorkspaceInspector>;

export function wallFloatBar({
  frozen,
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
  if (frozen && !hidden && !viewerOpen && !inspected && frozen.count > 1) {
    return {
      libraryId: selectionLibrary,
      scope,
      ids: [],
      count: frozen.count,
      selectionIsCurrent,
      onClear,
      reloadKey,
      onError,
      safeMode: safe,
      frozenActions: {
        folderLibrary: frozen.libraries.length === 1 ? frozen.libraries[0].libraryId : null,
        edit: (edits, clear) => wallActions.edit([], edits, clear),
        purge: () => wallActions.purge([]),
      },
    };
  }
  return inspected !== null || hidden || viewerOpen
    ? null
    : selectionLibrary !== null
      ? panelIds.length > 1
        ? {
            libraryId: selectionLibrary,
            scope,
            ids: panelIds,
            removeSelected: (intent) => (gone) => removeLeaving(selectedCards, gone, intent, removeCards),
            onUndo,
            selectionIsCurrent,
            onClear,
            reloadKey,
            onError,
            safeMode: safe,
          }
        : null
      : selectedCards.length > 1
        ? {
            libraryId: null,
            scope,
            ids: selectedCards.map((card) => card.id),
            selectionIsCurrent,
            onClear,
            reloadKey,
            onError,
            safeMode: safe,
            acrossLibraries: {
              purge: () => wallActions.purge(selectedCards),
              folderLibrary:
                new Set(selectedCards.map((card) => card.libraryId)).size === 1
                  ? (selectedCards[0].libraryId ?? null)
                  : null,
              edit: (edits, clear) => wallActions.edit(selectedCards, edits, clear),
            },
          }
        : null;
}
