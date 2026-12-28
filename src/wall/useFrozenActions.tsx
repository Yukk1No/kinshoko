import { useRef, useState } from "react";
import { workspaceSelectionActionChunk } from "../ipc/workspace";
import { commands } from "../bindings/commands";
import { i18n } from "../i18n";
import { errorText } from "../ipc/commandError";
import { pinReference } from "../ipc";
import { libraryFailures } from "../library/PermanentDeleteBatch";
import { useToast } from "../ui/Toast";
import { consumeSelection } from "../workspace/consumeSelection";
import type { FrozenSelection, FrozenView } from "../workspace/frozenSelection";
import type { WallMenuActions } from "./WallMenu";
import { PIN_LIMIT, staggeredPins, startNewGroup, type WallActionsOptions } from "./useWallActions";
import { editFrozen } from "./editFrozen";
import { type FolderChange, putTargets, showPut } from "./putInFolder";
import { FrozenDelete } from "./FrozenDelete";
import { loadedMembers, removeLeaving } from "./removal";

export function useFrozenActions(o: WallActionsOptions, local: WallMenuActions) {
  const toast = useToast();
  const options = useRef(o);
  options.current = o;
  const [purge, setPurge] = useState<{ owner: FrozenSelection; view: FrozenView; current: () => boolean } | null>(null);
  const owner = o.frozen;
  const allowed = () => !!owner?.snapshot() && o.canActOnSelection?.() !== false && o.selectionIsCurrent();
  const actions: WallMenuActions = {
    ...local,
    pin: (_cards, point) => {
      if (!owner || !allowed()) return;
      void owner.serialize(async (view, same) => {
        const page = await workspaceSelectionActionChunk(view.summary.handle, view.safe, null, PIN_LIMIT + 1);
        const targets = page.targets.slice(0, PIN_LIMIT);
        const rects = staggeredPins(point, targets.length, window.devicePixelRatio);
        for (const [i, t] of targets.entries()) {
          if (!same() || !o.selectionIsCurrent()) return;
          await pinReference(t.libraryId, t.imageId, null, rects[i]);
        }
        if (page.targets.length > PIN_LIMIT)
          toast.show({
            title: i18n.t("wall:notice.pinnedFirst", { count: PIN_LIMIT }),
            description: i18n.t("wall:notice.pinLimit", { count: PIN_LIMIT }),
            tone: "success",
          });
        if (page.skipped) o.onNotice(i18n.t("wall:notice.selectionSkipped", { count: page.skipped }));
      });
    },
    edit: (_cards, edits, clear) => {
      if (!owner || !allowed()) return;
      void owner.serialize((view, same) =>
        editFrozen(view, () => same() && o.selectionIsCurrent(), edits, clear, o, o.loadedCards ?? [], toast),
      );
    },
    putInFolder: (_cards, put) => {
      if (!owner || !allowed()) return;
      void owner.serialize(async (view, same) => {
        const current = () => same() && o.selectionIsCurrent();
        const { libraries } = view.summary;
        if (libraries.length !== 1 || libraries[0].libraryId !== put.libraryId || !current()) return;
        const changes: FolderChange[] = [];
        let skipped = 0;
        let done = false;
        try {
          skipped = await consumeSelection(view.summary.handle, view.safe, current, async (targets) => {
            changes.push(...(await putTargets(targets, view.safe, put)));
          });
          done = current() && !skipped;
        } catch (e) {
          o.onError(i18n.t("wall:notice.organizeFailed", { error: errorText(e) }));
        }
        // 中途失败时，已移走的那部分照样能撤销。
        if (done || changes.length) showPut(toast, put, changes, options);
        if (skipped) o.onNotice(i18n.t("wall:notice.selectionSkipped", { count: skipped }));
        if (done && changes.length && put.from !== null) o.onClearSelection();
        o.onChanged();
      });
    },
    addToGroup: (_cards, groupId, point) => {
      if (!owner || !allowed()) return;
      void owner.serialize(async (view, same) => {
        const failures = new Map<string, unknown>();
        let offset = 0;
        const skipped = await consumeSelection(
          view.summary.handle,
          view.safe,
          () => same() && o.selectionIsCurrent(),
          async (batch) => {
            const targets = batch.filter((t) => !failures.has(t.libraryId));
            if (!targets.length) return;
            const shown = point ? staggeredPins(point, targets.length, window.devicePixelRatio, offset) : [];
            offset += targets.length;
            const receipt = await commands.workspace.workspaceSourceGroupBatch({
              targets,
              safeMode: view.safe,
              shown,
              groupId,
            });
            for (const f of receipt.failures) failures.set(f.libraryId, f.error);
          },
        );
        if (failures.size)
          o.onError(
            i18n.t("wall:notice.librariesNotAddedToGroup", {
              failures: libraryFailures(
                Array.from(failures, ([libraryId, error]) => ({ libraryId, error })),
                o.libraryName ?? ((id) => id),
              ),
            }),
          );
        if (skipped) o.onNotice(i18n.t("wall:notice.selectionSkipped", { count: skipped }));
      });
    },
    newGroup: (cards, point) => {
      if (!owner || !allowed()) return;
      startNewGroup(() => actions.pin(cards, point), o.onError);
    },
    purge: () => {
      const view = owner?.snapshot();
      if (owner && view && allowed()) setPurge({ owner, view, current: o.selectionIsCurrent });
    },
  };
  const dialog = purge ? (
    <FrozenDelete
      {...purge}
      safe={o.safe}
      libraryName={o.libraryName ?? ((id) => id)}
      onError={o.onError}
      onCancel={() => setPurge(null)}
      removeFromWall={(gone) =>
        removeLeaving(loadedMembers(purge.view.members, o.loadedCards ?? []), gone, "purge", o.removeCards)
      }
      onDone={() => {
        setPurge(null);
        if (purge.current()) o.onClearSelection();
        o.onChanged();
      }}
    />
  ) : null;
  return { actions, dialog };
}
