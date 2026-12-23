import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertDialog } from "../ui/DialogShell";
import type { PermanentDeletePreview } from "../bindings/PermanentDeletePreview";
import { isDeletePreviewStale, permanentDelete, previewEmptyTrash, previewPermanentDelete } from "../ipc";
import { errorText } from "../ipc/commandError";
import { useCanActOnSelection, useDeletePreviewRevision } from "../wall/SelectionActionGate";
import type { RemoveFromWall } from "../wall/removal";
import { DeletePreviewBoundary } from "./DeletePreviewBoundary";

/**
 * 永久删除的确认（#67）：列出会受影响的参考组；没有时直接确认。执行时预览已过期（回收站、
 * 参考组或安全模式变了）就重新预览，让画师看过新的影响再确认。
 * emptyTrash：清空这个图库的回收站（#114），预览回收站里的全部图，之后走同一永久删除。
 */
type Props = {
  libraryId: string;
  ids: string[];
  emptyTrash?: { libraryName: string; view: string; revision: string };
  safeMode?: boolean;
  selectionIsCurrent?: () => boolean;
  /** 确认后先把要删的图从图片墙上移走，删除失败时放回（#181）。 */
  removeFromWall?: RemoveFromWall;
  onDone: () => void;
  onCancel: () => void;
  onError: (message: string) => void;
};

export function PermanentDeleteConfirm(props: Props) {
  const view = JSON.stringify([props.libraryId, props.safeMode, props.emptyTrash?.view]);
  return (
    <DeletePreviewBoundary targetView={view} onDismiss={props.onCancel}>
      <Preview key={JSON.stringify(props.ids)} {...props} />
    </DeletePreviewBoundary>
  );
}

function Preview({ libraryId, ids, emptyTrash, selectionIsCurrent, removeFromWall, onDone, onCancel, onError }: Props) {
  const workspaceRevision = useDeletePreviewRevision();
  const revision = JSON.stringify([workspaceRevision, emptyTrash?.revision]);
  const [loaded, setLoaded] = useState<{ revision: string; preview: PermanentDeletePreview } | null>(null);
  const preview = loaded?.revision === revision ? loaded.preview : null;
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const canActOnSelection = useCanActOnSelection();
  // Reads belong to one revision. A submitted write belongs to the open dialog across revisions.
  const active = useRef<{ revision: string } | null>(null);
  const load = useEffectEvent((request: { revision: string }) => {
    const result = emptyTrash ? previewEmptyTrash(libraryId) : previewPermanentDelete(libraryId, ids);
    result.then(
      (preview) => {
        if (active.current === request) setLoaded({ revision: request.revision, preview });
      },
      (error) => {
        if (active.current !== request) return;
        onError(errorText(error));
        onCancel();
      },
    );
  });
  useLayoutEffect(() => {
    const request = { revision };
    active.current = request;
    if (!busy) load(request);
    return () => {
      active.current = null;
    };
  }, [revision, busy]);

  const confirm = () => {
    if (selectionIsCurrent && !selectionIsCurrent()) {
      onCancel();
      return;
    }
    if (busy || !preview || (!emptyTrash && !canActOnSelection())) return;
    setBusy(true);
    const deleting = new Set(preview.imageIds);
    const settle = removeFromWall?.((s) => s.libraryId === libraryId && deleting.has(s.imageId));
    permanentDelete(libraryId, preview.imageIds, preview.token).then(
      () => {
        settle?.(() => false);
        if (!active.current) return;
        setBusy(false);
        onDone();
      },
      (e) => {
        settle?.(() => true);
        if (!active.current) return;
        setBusy(false);
        setLoaded(null);
        if (isDeletePreviewStale(e)) {
          setChanged(true);
        } else {
          onError(errorText(e));
        }
      },
    );
  };

  const { t } = useTranslation("wall", { keyPrefix: "purge" });
  const title = emptyTrash ? t("emptyTrash") : t("title");
  // 提醒对话框挂在 body 上：详情面板收起（inert）时也能看到并操作（#98）。
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      open
      busy={busy}
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
      title={title}
      description={
        preview
          ? emptyTrash
            ? t("confirmEmptyTrash", { library: emptyTrash.libraryName, count: preview.imageIds.length })
            : t("confirmCount", { count: preview.imageIds.length })
          : undefined
      }
      className="permanent-delete"
      cancelRef={cancel}
      footer={
        <>
          <span className="k-grow" />
          <button ref={cancel} type="button" className="k-btn" disabled={busy} onClick={onCancel}>
            <span className="k-label">{t("cancel")}</span>
          </button>
          <button
            type="button"
            className="k-btn is-danger"
            disabled={busy || !preview || preview.imageIds.length === 0}
            onClick={confirm}
          >
            <span className="k-label">{emptyTrash ? t("emptyTrash") : t("confirm")}</span>
          </button>
        </>
      }
    >
      {!preview ? (
        <p className="k-dialog-desc" role="status">
          {t("checking")}
        </p>
      ) : (
        <>
          {changed && (
            <p className="k-description is-spaced" role="status">
              {t("changed")}
            </p>
          )}
          {preview.groups.length > 0 && (
            <>
              <p className="k-dialog-desc">{t("groupsIntro")}</p>
              <ul className="permanent-delete-groups" aria-label={t("groupsLabel")}>
                {preview.groups.map((g) => (
                  <li key={g.groupId}>{t("groupCount", { name: g.name, count: g.imageIds.length })}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </AlertDialog>
  );
}
