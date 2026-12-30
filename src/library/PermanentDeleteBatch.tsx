import type { SingleDelete } from "./PermanentDeleteConfirm";
import { DeleteActions, DeletePreview } from "./DeletePreview";
import { CheckItem, CheckList } from "../ui/Checkbox";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n";
import { AlertDialog } from "../ui/DialogShell";
import type { LibraryDeletePreview } from "../bindings/LibraryDeletePreview";
import type { WorkspaceSourceTarget } from "../bindings/WorkspaceSourceTarget";
import { useCanActOnSelection, useDeletePreviewRevision } from "../wall/SelectionActionGate";
import { DeletePreviewBoundary } from "./DeletePreviewBoundary";
import type { RemoveFromWall } from "../wall/removal";
import {
  describeCommandError,
  errorText,
  isDeletePreviewStale,
  permanentDelete,
  previewEmptyTrash,
  previewPermanentDelete,
  permanentDeleteBatch,
  previewPermanentDeleteBatch,
  previewEmptyTrashBatch,
} from "../ipc";

/** 按图库报告没完成的部分：“「图库」：原因；「图库」：原因”。原因是后端的错误代码或抛出的错误。 */
export function libraryFailures(
  failures: { libraryId: string; error: unknown }[],
  libraryName: (id: string) => string,
): string {
  return failures
    .map((failure) =>
      i18n.t("common:libraryFailure", { name: libraryName(failure.libraryId), error: errorText(failure.error) }),
    )
    .join(i18n.t("common:libraryFailureSeparator"));
}

/**
 * 跨图库的多张永久删除（ADR-0008，#112）：后端按图库分组，逐组切换可写句柄预览与删除。
 * 断连等核对不了的图库就地说明、不删；确认后其他图库照常删除，没删完的按图库报告。
 * 某组的预览在确认前过期时只重新预览那些图库，让画师看过新的影响再确认。
 */
type Props = {
  safeMode: boolean;
  emptyTrash?: { libraries: { id: string }[]; view: string; revision: string };
  targets: WorkspaceSourceTarget[];
  libraryName: (libraryId: string) => string;
  selectionIsCurrent: (completed: ReadonlySet<string>) => boolean;
  /** 确认后先把要删的图从图片墙上移走，没删成的放回（#181）。 */
  removeFromWall?: RemoveFromWall;
  onDone: (completed: ReadonlySet<string>) => void;
  onCancel: () => void;
  onError: (message: string) => void;
};

export function PermanentDeleteBatchConfirm(props: Props) {
  return (
    <DeletePreviewBoundary
      targetView={JSON.stringify([props.safeMode, props.emptyTrash?.view])}
      onDismiss={props.onCancel}
    >
      <DeleteConfirmation {...props} />
    </DeletePreviewBoundary>
  );
}

export function DeleteConfirmation(props: Props | SingleDelete) {
  const { emptyTrash, selectionIsCurrent, removeFromWall, onDone, onCancel, onError } = props;
  const single = "libraryId" in props ? props : null;
  const libraryName = "libraryName" in props ? props.libraryName : () => single?.emptyTrash?.libraryName ?? "";
  const { t } = useTranslation("wall", { keyPrefix: "purge" });
  const [pending, setPending] = useState(() => ("targets" in props ? props.targets : []));
  const [emptyIds, setEmptyIds] = useState(() =>
    emptyTrash && "libraries" in emptyTrash ? emptyTrash.libraries.map((l) => l.id) : undefined,
  );
  const [excluded, setExcluded] = useState(new Set<string>());
  const revision = JSON.stringify([useDeletePreviewRevision(), emptyTrash?.revision]);
  const [loaded, setLoaded] = useState<{
    targets: WorkspaceSourceTarget[];
    revision: string;
    previews: LibraryDeletePreview[];
  } | null>(null);
  const previews = loaded?.targets === pending && loaded.revision === revision ? loaded.previews : null;
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const canActOnSelection = useCanActOnSelection();
  const submitted = useRef(false);
  const alive = useRef(true);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** 已有图库删完（例如其他图库预览过期、正在重新列出）：之后取消也要让界面刷新、取消选择。 */
  const completed = useRef(new Set<string>());
  const cancel = () => (completed.current.size ? onDone(completed.current) : onCancel());

  // Reads belong to one revision. A submitted write belongs to the open dialog across revisions.
  const load = useEffectEvent(async (): Promise<LibraryDeletePreview[]> => {
    if (single) {
      const { libraryId, ids } = single;
      const preview = await (emptyTrash ? previewEmptyTrash(libraryId) : previewPermanentDelete(libraryId, ids));
      return [{ libraryId, preview, error: null }];
    }
    return emptyIds
      ? previewEmptyTrashBatch(emptyIds)
      : previewPermanentDeleteBatch(pending.map(({ libraryId, imageId }) => ({ libraryId, imageId })));
  });
  const fail = useEffectEvent((error: unknown) => {
    onError(errorText(error));
    cancel();
  });
  useLayoutEffect(() => {
    // The write result identifies which libraries still need a preview after a partial deletion.
    if (busy) return;
    submitted.current = false;
    let current = true;
    load().then(
      (value) => {
        if (current) setLoaded({ targets: pending, revision, previews: value });
      },
      (e) => {
        if (current) fail(e);
      },
    );
    return () => {
      current = false;
    };
  }, [pending, revision, busy]);

  const available = previews?.flatMap(({ libraryId, preview }) => (preview ? [{ libraryId, preview }] : [])) ?? [];
  const ready = available.filter((p) => !excluded.has(p.libraryId));
  const unavailable = previews?.filter((p) => p.error !== null) ?? [];
  const total = ready.reduce((sum, p) => sum + p.preview.imageIds.length, 0);
  const count = (libraryId: string) => pending.filter((target) => target.libraryId === libraryId).length;

  const confirm = () => {
    if (submitted.current) return;
    if (selectionIsCurrent && !selectionIsCurrent(completed.current)) {
      cancel();
      return;
    }
    if (busy || !previews || total === 0 || (!emptyTrash && !canActOnSelection())) return;
    submitted.current = true;
    setBusy(true);
    const deleting = new Map(ready.map((p) => [p.libraryId, new Set(p.preview.imageIds)]));
    const settle = removeFromWall?.((s) => deleting.get(s.libraryId)?.has(s.imageId) ?? false);
    const tokens = ready.map(({ libraryId, preview }) => ({
      libraryId,
      imageIds: preview.imageIds,
      token: preview.token,
    }));
    const write = single
      ? permanentDelete(single.libraryId, tokens[0].imageIds, tokens[0].token).then(() => [])
      : permanentDeleteBatch(tokens);
    write.then(
      (failed) => {
        const failedLibraries = new Set(failed.map((failure) => failure.libraryId));
        settle?.((s) => failedLibraries.has(s.libraryId));
        if (!alive.current) return;
        setBusy(false);
        for (const target of pending) {
          if (!failedLibraries.has(target.libraryId) && deleting.get(target.libraryId)?.has(target.imageId))
            completed.current.add(target.contentId);
        }
        const stale = new Set(failed.filter((f) => isDeletePreviewStale(f.error)).map((f) => f.libraryId));
        const reported = previews.flatMap((p) => {
          if (p.error !== null) return [{ libraryId: p.libraryId, error: p.error }];
          const failure = failed.find((f) => f.libraryId === p.libraryId && !stale.has(f.libraryId));
          return failure ? [failure] : [];
        });
        if (reported.length)
          onError(i18n.t("wall:notice.librariesNotDeleted", { failures: libraryFailures(reported, libraryName) }));
        if (stale.size) {
          setChanged(true);
          if (emptyIds) setEmptyIds([...stale]);
          setPending(pending.filter((target) => stale.has(target.libraryId)));
          return;
        }
        if (single) single.onDone();
        else onDone(completed.current);
      },
      (e) => {
        settle?.(() => true);
        if (!alive.current) return;
        setBusy(false);
        setLoaded(null);
        if (isDeletePreviewStale(e)) setChanged(true);
        else onError(errorText(e));
      },
    );
  };

  // 提醒对话框挂在 body 上：详情面板收起（inert）时也能看到并操作（#98）。
  const cancelButton = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      open
      busy={busy}
      onOpenChange={(open) => {
        if (!open && !busy) cancel();
      }}
      title={t(emptyTrash ? "emptyTrash" : "title")}
      description={
        previews ? (
          single?.emptyTrash ? (
            t("confirmEmptyTrash", { library: single.emptyTrash.libraryName, count: total })
          ) : emptyTrash && available.length ? (
            t("confirmLibraries", { count: total })
          ) : single || total > 0 ? (
            t("confirmCount", { count: total })
          ) : (
            t("nothing")
          )
        ) : (
          <span role="status">{t("checking")}</span>
        )
      }
      className="permanent-delete"
      cancelRef={cancelButton}
      footer={
        <DeleteActions
          cancelRef={cancelButton}
          count={previews ? total : undefined}
          busy={busy}
          cancel={cancel}
          confirm={confirm}
        />
      }
    >
      {previews && (
        <>
          {emptyIds && available.length > 0 && (
            <CheckList disabled={busy} label={t("chooseLibraries")}>
              {available.map(({ libraryId, preview }) => (
                <CheckItem
                  key={libraryId}
                  checked={!excluded.has(libraryId)}
                  onCheckedChange={() =>
                    setExcluded((previous) => {
                      const next = new Set(previous);
                      if (!next.delete(libraryId)) next.add(libraryId);
                      return next;
                    })
                  }
                >
                  {i18n.t("library:trash.libraryCount", {
                    name: libraryName(libraryId),
                    count: preview.imageIds.length,
                  })}
                </CheckItem>
              ))}
            </CheckList>
          )}
          <DeletePreview
            libraries={ready.map(({ libraryId, preview: { imageIds, groups } }) => ({ libraryId, imageIds, groups }))}
            total={total}
          />
          {changed && (
            <p className="k-description is-spaced" role="status">
              {t("changed")}
            </p>
          )}
          {unavailable.map((p) => (
            <p key={p.libraryId} className="k-description is-spaced" role="status">
              {emptyTrash
                ? libraryFailures([p], libraryName)
                : t("libraryUnavailable", {
                    library: libraryName(p.libraryId),
                    count: count(p.libraryId),
                    reason: p.error ? describeCommandError(p.error) : "",
                  })}
            </p>
          ))}
        </>
      )}
    </AlertDialog>
  );
}
