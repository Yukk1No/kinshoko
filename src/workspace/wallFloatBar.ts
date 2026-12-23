import type { ComponentProps } from "react";
import type { BrowseScope } from "../bindings/BrowseScope";
import { selectionPin } from "../wall/selectionPin";
import type { WallFloats } from "../wall/WallFloats";
import type { WallMenuActions } from "../wall/WallMenu";
import type { FolderPut } from "../wall/putInFolder";
import { pagesOf } from "../wall/imageSets";
import { removeLeaving, type RemoveCards } from "../wall/removal";
import type { WorkspaceInspectorState } from "./useWorkspaceInspector";

// 图片墙右下角多选悬浮栏的入参，原样从 LibraryWorkspace.tsx 移出。

export function wallFloatBar({
  inspector,
  pinTarget,
  hidden,
  viewerOpen,
  scope,
  selectionIsCurrent,
  onClear,
  reloadKey,
  onError,
  safe,
  wallActions,
  removeCards,
  onUndo,
}: {
  inspector: WorkspaceInspectorState;
  pinTarget: Parameters<typeof selectionPin>[0];
  hidden: boolean;
  viewerOpen: boolean;
  scope: BrowseScope;
  selectionIsCurrent: () => boolean;
  onClear: () => void;
  reloadKey: number;
  onError: (error: unknown) => void;
  safe: boolean;
  /** 先把卡片从墙上移走（#290、#181）。 */
  removeCards: RemoveCards;
  onUndo?: () => void;
  wallActions: WallMenuActions;
}): ComponentProps<typeof WallFloats>["bar"] {
  const { frozen, inspected, selectionLibrary, panelIds, selectedCards } = inspector;
  if (inspected !== null || hidden || viewerOpen || (frozen?.count ?? selectedCards.length) < 2) return null;
  const common = {
    scope,
    pin: selectionPin(pinTarget, frozen?.count, wallActions),
    selectionIsCurrent,
    onClear,
    reloadKey,
    onError,
    safeMode: safe,
    putInFolder: (put: FolderPut) => wallActions.putInFolder(frozen ? [] : selectedCards, put),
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
        new Set(pagesOf(selectedCards).map((card) => card.libraryId)).size === 1
          ? (selectedCards[0].libraryId ?? null)
          : null,
      edit: (edits, clear) => wallActions.edit(selectedCards, edits, clear),
    },
  };
}
