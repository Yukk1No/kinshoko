import { CheckItem, CheckList } from "../ui/Checkbox";
import { useEffect, useRef, useState } from "react";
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
    <DeletePreviewBoundary targetView={props.emptyTrash?.view ?? String(props.safeMode)} onDismiss={props.onCancel}>
      <BatchPreview {...props} />
    </DeletePreviewBoundary>
  );
}

function BatchPreview({
  emptyTrash,
  targets,
  libraryName,
  selectionIsCurrent,
  removeFromWall,
  onDone,
  onCancel,
  onError,
}: Props) {
  const { t } = useTranslation("wall", { keyPrefix: "purge" });
  const [pending, setPending] = useState(targets);
  const [emptyIds, setEmptyIds] = useState(() => emptyTrash?.libraries.map((l) => l.id));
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
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** 已有图库删完（例如其他图库预览过期、正在重新列出）：之后取消也要让界面刷新、取消选择。 */
  const completed = useRef(new Set<string>());
  const cancel = () => (completed.current.size ? onDone(completed.current) : onCancel());

  // biome-ignore lint/correctness/useExhaustiveDependencies: cancel and onError change each render without changing the preview request.
  useEffect(() => {
    // The write result identifies which libraries still need a preview after a partial deletion.
    if (busy) return;
    let current = true;
    const request = emptyIds
      ? previewEmptyTrashBatch(emptyIds)
      : previewPermanentDeleteBatch(pending.map(({ libraryId, imageId }) => ({ libraryId, imageId })));
    request.then(
      (value) => {
        if (current) setLoaded({ targets: pending, revision, previews: value });
      },
      (e) => {
        if (!current) return;
        onError(errorText(e));
        cancel();
      },
    );
    return () => {
      current = false;
    };
  }, [pending, revision, busy, emptyIds]);

  const available = previews?.filter((p) => p.preview) ?? [];
  const ready = available.filter((p) => !excluded.has(p.libraryId));
  const unavailable = previews?.filter((p) => p.error !== null) ?? [];
  const total = ready.reduce((sum, p) => sum + p.preview!.imageIds.length, 0);
  // 同一个参考组可能同时用到几个图库里的图：合成一行。
  const groups = ready
    .flatMap((p) => p.preview!.groups)
    .reduce<{ groupId: string; name: string; count: number }[]>((all, group) => {
      const found = all.find((g) => g.groupId === group.groupId);
      if (found) found.count += group.imageIds.length;
      else all.push({ groupId: group.groupId, name: group.name, count: group.imageIds.length });
      return all;
    }, []);
  const count = (libraryId: string) => pending.filter((target) => target.libraryId === libraryId).length;

  const confirm = () => {
    if (!selectionIsCurrent(completed.current)) {
      cancel();
      return;
    }
    if (busy || !previews || total === 0 || (!emptyTrash && !canActOnSelection())) return;
    setBusy(true);
    const deleting = new Map(ready.map((p) => [p.libraryId, new Set(p.preview!.imageIds)]));
    const settle = removeFromWall?.((s) => deleting.get(s.libraryId)?.has(s.imageId) ?? false);
    permanentDeleteBatch(
      ready.map((p) => ({ libraryId: p.libraryId, imageIds: p.preview!.imageIds, token: p.preview!.token })),
    ).then(
      (failed) => {
        const failedLibraries = new Set(failed.map((failure) => failure.libraryId));
        settle?.((s) => failedLibraries.has(s.libraryId));
        if (!alive.current) return;
        setBusy(false);
        const deletedIds = new Map(
          ready
            .filter((p) => !failedLibraries.has(p.libraryId))
            .map((p) => [p.libraryId, new Set(p.preview!.imageIds)]),
        );
        for (const target of pending) {
          if (deletedIds.get(target.libraryId)?.has(target.imageId)) completed.current.add(target.contentId);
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
        onDone(completed.current);
      },
      (e) => {
        settle?.(() => true);
        if (!alive.current) return;
        setBusy(false);
        onError(errorText(e));
      },
    );
  };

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
        previews
          ? emptyTrash && available.length
            ? t("confirmLibraries", { count: total })
            : total > 0
              ? t("confirmCount", { count: total })
              : t("nothing")
          : undefined
      }
      className="permanent-delete"
      cancelRef={cancelButton}
      footer={
        <>
          <span className="k-grow" />
          <button ref={cancelButton} type="button" className="k-btn" disabled={busy} onClick={cancel}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button
            type="button"
            className="k-btn is-danger"
            disabled={busy || !previews || total === 0}
            onClick={confirm}
          >
            <span className="k-label">{t(emptyTrash ? "emptyTrash" : "confirm")}</span>
          </button>
        </>
      }
    >
      {!previews ? (
        <p className="k-dialog-desc" role="status">
          {t("checking")}
        </p>
      ) : (
        <>
          {emptyTrash && available.length > 0 && (
            <CheckList className="trash-options" disabled={busy} label={t("chooseLibraries")}>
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
                    count: preview!.imageIds.length,
                  })}
                </CheckItem>
              ))}
            </CheckList>
          )}
          {changed && (
            <p className="k-description is-spaced" role="status">
              {t("changed")}
            </p>
          )}
          {unavailable.map((p) => (
            <p key={p.libraryId} className="k-description is-spaced" role="status">
              {t("libraryUnavailable", {
                library: libraryName(p.libraryId),
                count: count(p.libraryId),
                reason: p.error ? describeCommandError(p.error) : "",
              })}
            </p>
          ))}
          {groups.length > 0 && (
            <>
              <p className="k-dialog-desc">{t("groupsIntro")}</p>
              <ul className="permanent-delete-groups" aria-label={t("groupsLabel")}>
                {groups.map((g) => (
                  <li key={g.groupId}>{t("groupCount", { name: g.name, count: g.count })}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </AlertDialog>
  );
}
