import type { ImageEdit } from "../bindings/ImageEdit";
import type { WorkspaceSourceTarget } from "../bindings/WorkspaceSourceTarget";
import { i18n } from "../i18n";
import { errorText, isErrorCode } from "../ipc/commandError";
import {
  workspaceEditSources,
  workspaceSelectionFreeze,
  workspaceSelectionMutate,
  workspaceSelectionRelease,
  workspaceSelectionSummary,
} from "../ipc/workspace";
import { libraryFailures } from "../library/PermanentDeleteBatch";
import type { ToastApi } from "../ui/Toast";
import { consumeSelection, fromStart } from "../workspace/consumeSelection";
import type { FrozenView } from "../workspace/frozenSelection";
import type { BrowserCard } from "./Wall";
import { loadedMembers, removalIntent } from "./removal";
import type { WallActionsOptions } from "./useWallActions";

export function releaseAction(handle: string, safe: boolean, onError: (error: string) => void) {
  void workspaceSelectionRelease(handle, safe).catch((e) => {
    if (!isErrorCode(e, "cursorExpired") && !isErrorCode(e, "lensChanged")) onError(errorText(e));
  });
}

export async function editFrozen(
  view: FrozenView,
  current: () => boolean,
  edits: ImageEdit[],
  clear: boolean,
  o: WallActionsOptions,
  loaded: BrowserCard[],
  toast: ToastApi,
) {
  const { safe } = view;
  const failures = new Map<string, unknown>();
  const visible = new Map(loadedMembers(view.members, loaded).map((leaf) => [leaf.id, leaf]));
  const intent = removalIntent(edits);
  const trash = intent === "trash";
  let direct: string | undefined;
  let undo: string | undefined;
  let changed = 0;
  let undoCount = 0;
  let skipped = 0;
  const reportSkipped = (count: number) => {
    if (count) o.onNotice(i18n.t("wall:notice.selectionSkipped", { count }));
  };
  const libraryName = (id: string) => o.libraryName?.(id) ?? id;
  try {
    if (trash) undo = (await workspaceSelectionFreeze(fromStart(view), safe, { kind: "ids", ids: [] })).handle;
    const scope = view.query.scope;
    if (scope.kind === "library" && scope.scope.kind === "folderTree" && edits[0]?.kind === "removeFromFolder") {
      direct = (
        await workspaceSelectionFreeze(
          {
            ...fromStart(view),
            scope: { ...scope, scope: { kind: "folder", id: edits[0].folderId } },
          },
          safe,
        )
      ).handle;
    }
    skipped = await consumeSelection(view.summary.handle, safe, current, async (chunk) => {
      let targets = chunk.filter((t) => !failures.has(t.libraryId));
      if (direct) {
        const page = await workspaceSelectionSummary(
          direct,
          safe,
          targets.map((t) => t.contentId),
        );
        targets = targets.filter((_, i) => page.ids[i]);
      }
      if (!targets.length || !current()) return;
      const moved = intent
        ? targets.flatMap((t) => {
            const c = visible.get(t.contentId);
            return c && !c.sources?.some((s) => s.matches && (s.libraryId !== t.libraryId || s.imageId !== t.imageId))
              ? [c]
              : [];
          })
        : [];
      const putBack = intent && moved.length ? o.removeCards?.(moved, intent) : undefined;
      let succeeded: WorkspaceSourceTarget[];
      try {
        const failed = await workspaceEditSources(targets, safe, edits);
        for (const f of failed) failures.set(f.libraryId, f.error);
        succeeded = targets.filter((t) => !failures.has(t.libraryId));
        putBack?.(moved.filter((c) => failures.has(c.libraryId)));
      } catch (e) {
        putBack?.(moved);
        throw e;
      }
      changed += succeeded.length;
      if (undo && succeeded.length) {
        const saved = await workspaceSelectionMutate(
          undo,
          { kind: "sources", included: succeeded, excluded: [] },
          safe,
        );
        undoCount = saved.count;
      }
    });
    if (failures.size)
      o.onError(
        i18n.t("wall:notice.librariesNotOrganized", {
          failures: libraryFailures(
            Array.from(failures, ([libraryId, error]) => ({ libraryId, error })),
            libraryName,
          ),
        }),
      );
    reportSkipped(skipped);
    if (direct && !changed && !failures.size && !skipped)
      toast.show({ title: i18n.t("inspector:selection.notDirectlyInFolder") });
    if (changed && !failures.size && !skipped && clear && current()) o.onClearSelection();
  } finally {
    if (changed) o.onChanged();
    if (direct) releaseAction(direct, safe, o.onError);
    if (undo) {
      const handle = undo;
      const release = () => releaseAction(handle, safe, o.onError);
      if (!undoCount) release();
      else {
        let restoring = false;
        toast.show({
          title: i18n.t("wall:notice.trashed"),
          description: i18n.t("wall:notice.trashedCount", { count: undoCount }),
          tone: "success",
          onClose: () => {
            if (!restoring) release();
          },
          action: {
            kind: "undo",
            onClick: () => {
              if (restoring) return;
              restoring = true;
              o.onUndo?.();
              void consumeSelection(
                handle,
                safe,
                () => true,
                async (targets) => {
                  const failed = await workspaceEditSources(targets, safe, [{ kind: "restore" }]);
                  if (failed.length)
                    o.onError(
                      i18n.t("wall:notice.librariesNotOrganized", { failures: libraryFailures(failed, libraryName) }),
                    );
                },
              )
                .then(reportSkipped)
                .catch((e) => o.onError(errorText(e)))
                .finally(() => {
                  release();
                  o.onChanged();
                });
            },
          },
        });
      }
    }
  }
}
