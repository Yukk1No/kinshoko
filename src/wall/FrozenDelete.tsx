import { DeleteActions, DeletePreview } from "../library/DeletePreview";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { FrozenDeleteLibrary } from "../bindings/FrozenDeleteLibrary";
import { commands } from "../bindings/commands";
import { errorText, isErrorCode } from "../ipc/commandError";
import { DeletePreviewBoundary } from "../library/DeletePreviewBoundary";
import { libraryFailures } from "../library/PermanentDeleteBatch";
import { AlertDialog } from "../ui/DialogShell";
import { useDeletePreviewRevision } from "./SelectionActionGate";
import type { FrozenSelection, FrozenView } from "../workspace/frozenSelection";
import type { RemoveFromWall } from "./removal";

type Props = {
  owner: FrozenSelection;
  view: FrozenView;
  safe: boolean;
  current: () => boolean;
  libraryName: (id: string) => string;
  /** 确认后先把墙上已读到的这些图移走，没删成的图库里的放回（#181）。 */
  removeFromWall?: RemoveFromWall;
  onDone: () => void;
  onCancel: () => void;
  onError: (message: string) => void;
};

export function FrozenDelete(props: Props) {
  return (
    <DeletePreviewBoundary targetView={String(props.safe)} onDismiss={props.onCancel}>
      <Preview {...props} />
    </DeletePreviewBoundary>
  );
}

function Preview(props: Props) {
  const { t } = useTranslation("wall");
  const { owner, safe, libraryName } = props;
  const revision = useDeletePreviewRevision();
  const [only, setOnly] = useState<string[]>();
  const [loaded, setLoaded] = useState<{ key: string; libraries: FrozenDeleteLibrary[] }>();
  const [busy, setBusy] = useState(false);
  const deleted = useRef(false);
  const request = useRef(0);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const handle = owner.snapshot()?.summary.handle;
  const key = JSON.stringify([revision, handle, only]);
  const previews = loaded?.key === key ? loaded.libraries : undefined;
  const cancel = () => (deleted.current ? latest.current.onDone() : latest.current.onCancel());
  useEffect(() => {
    const ticket = ++request.current;
    if (!latest.current.current() || !handle) {
      latest.current.onCancel();
      return;
    }
    if (busy) return;
    void commands.workspace.workspaceSelectionDeletePreview({ handle, safeMode: safe, libraries: only }).then(
      (value) => {
        if (ticket === request.current) setLoaded({ key, libraries: value });
      },
      (error) => {
        if (ticket !== request.current) return;
        latest.current.onError(errorText(error));
        latest.current.onCancel();
      },
    );
    return () => {
      ++request.current;
    };
  }, [handle, safe, key, only, busy]);
  const ready = previews?.filter((lib) => lib.token) ?? [];
  const total = ready.reduce((sum, lib) => sum + lib.count, 0);
  const confirm = () => {
    if (!props.current()) {
      cancel();
      return;
    }
    if (!previews || busy || owner.busy() || !handle) return;
    const tokens = previews.flatMap((lib) => (lib.token ? [{ libraryId: lib.libraryId, token: lib.token }] : []));
    setBusy(true);
    void owner.serialize(async (value, current) => {
      let settle: ReturnType<RemoveFromWall> | undefined;
      try {
        if (value.summary.handle !== handle || !props.current()) return;
        const deleting = new Set(tokens.map((token) => token.libraryId));
        settle = props.removeFromWall?.((s) => deleting.has(s.libraryId));
        const failed = await commands.workspace.workspaceSelectionDelete({ handle, safeMode: safe, tokens });
        const failedLibraries = new Set(failed.map((f) => f.libraryId));
        settle?.((s) => failedLibraries.has(s.libraryId));
        settle = undefined;
        if (tokens.length > failed.length) deleted.current = true;
        if (!current()) return;
        const reported = [
          ...previews.flatMap((p) => (p.error ? [{ libraryId: p.libraryId, error: p.error }] : [])),
          ...failed.filter((f) => !isErrorCode(f.error, "deletePreviewStale")),
        ];
        if (reported.length)
          latest.current.onError(t("notice.librariesNotDeleted", { failures: libraryFailures(reported, libraryName) }));
        const stale = failed.filter((f) => isErrorCode(f.error, "deletePreviewStale")).map((f) => f.libraryId);
        if (stale.length) {
          setLoaded(undefined);
          setOnly(stale);
        } else latest.current.onDone();
      } finally {
        settle?.(() => true);
        setBusy(false);
      }
    });
  };
  return (
    <AlertDialog
      open
      busy={busy}
      title={t("purge.title")}
      className="permanent-delete"
      cancelRef={cancelRef}
      description={
        previews ? (
          total ? (
            t("purge.confirmCount", { count: total })
          ) : (
            t("purge.nothing")
          )
        ) : (
          <span role="status">{t("purge.checking")}</span>
        )
      }
      onOpenChange={(open) => {
        if (!open && !busy) cancel();
      }}
      footer={
        <DeleteActions
          cancelRef={cancelRef}
          count={previews ? total : undefined}
          busy={busy}
          cancel={cancel}
          confirm={confirm}
        />
      }
    >
      <DeletePreview
        libraries={ready.map(({ libraryId, sampleIds, groups }) => ({ libraryId, imageIds: sampleIds, groups }))}
        total={total}
      />
      {only && (
        <p role="status" className="k-description is-spaced">
          {t("purge.changed")}
        </p>
      )}
      {previews?.map(
        (lib) =>
          lib.error && (
            <p key={lib.libraryId} role="status" className="k-description is-spaced">
              {t("purge.libraryUnavailable", {
                library: libraryName(lib.libraryId),
                count: lib.count,
                reason: errorText(lib.error),
              })}
            </p>
          ),
      )}
    </AlertDialog>
  );
}
