import { createContext, useContext } from "react";
import type { DragEvent } from "react";
import { editTags, workspaceEditSources } from "../ipc";
import type { TagEdit } from "../bindings/TagEdit";
import { consumeSelection } from "./consumeSelection";
import type { FrozenSelection } from "./frozenSelection";

export const FrozenContext = createContext<FrozenSelection | null>(null);
export const useFrozenOwner = () => useContext(FrozenContext);
const MIME = "application/x-kinshoko-frozen-selection";

export function dragFrozen(e: DragEvent, owner: FrozenSelection) {
  const view = owner.snapshot();
  if (!view) return;
  e.dataTransfer.setData(MIME, view.summary.revision);
  e.dataTransfer.effectAllowed = "copyMove";
}
export const acceptsFrozen = (e: DragEvent) => e.dataTransfer.types.includes(MIME);

/** 整次拖放处理完后，`onSkipped` 收到各分块合计跳过的张数（没有跳过时不调用）；写入失败仍交给 `owner.onError`。 */
export function dropFrozen(
  e: DragEvent,
  owner: FrozenSelection | null,
  libraryId: string,
  folderId: string,
  onSkipped: (count: number) => void,
) {
  if (!acceptsFrozen(e)) return false;
  const revision = e.dataTransfer.getData(MIME);
  if (owner?.snapshot()?.summary.revision === revision && !owner.busy()) {
    const choice = owner.choice;
    void owner.serialize(async (view, current) => {
      if (revision !== view.summary.revision) return;
      const skipped = await consumeSelection(
        view.summary.handle,
        view.safe,
        () => current() && owner.choice === choice,
        async (targets) => {
          const failed = await workspaceEditSources(targets, view.safe, [{ kind: "addToFolder", folderId }]);
          if (failed.length) throw failed[0].error;
        },
        libraryId,
      );
      if (skipped) onSkipped(skipped);
    });
  }
  return true;
}

export function tagFrozen(owner: FrozenSelection, libraryId: string, edits: TagEdit[]) {
  const choice = owner.choice;
  return owner.serialize(async (view, current) => {
    await consumeSelection(
      view.summary.handle,
      view.safe,
      () => current() && choice === owner.choice,
      async (targets) => {
        await editTags(
          libraryId,
          targets.map((t) => t.imageId),
          edits,
        );
      },
      libraryId,
    );
  });
}
