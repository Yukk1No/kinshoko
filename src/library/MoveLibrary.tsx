import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PackageProgress } from "../bindings/PackageProgress";
import type { RegisteredLibrary } from "../bindings/RegisteredLibrary";
import { cancelLibraryMove, errorText, isErrorCode, moveLibrary, pickFolder } from "../ipc";
import { formatBytes } from "../i18n/format";
import { PathText } from "../ui/PathText";
import { DialogShell } from "../ui/DialogShell";
import { ObjectSummary } from "../ui/ObjectSummary";
import { MaintenanceError } from "./MaintenanceError";
import { libraryFolderPreview, NewLibraryFields } from "./CreateLibrary";

type Copying = { token: string; progress: PackageProgress | null; cancelling: boolean };

export function MoveLibrary({
  library,
  onClose,
  onMoved,
}: {
  library: RegisteredLibrary;
  onClose: () => void;
  onMoved: (library: RegisteredLibrary) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "maintenance" });
  const originalId = useId();
  const [name, setName] = useState(library.name);
  const [parent, setParent] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [job, setJob] = useState<Copying | null>(null);
  const [error, setError] = useState<{ message: string; copied?: boolean } | null>(null);
  const busy = picking || job !== null;
  const progress = job?.progress?.totalBytes ? job.progress : null;
  const switching = !!progress && progress.doneBytes === progress.totalBytes;

  async function choose() {
    setPicking(true);
    try {
      const folder = await pickFolder();
      if (folder) {
        setParent(folder);
        setError(null);
      }
    } catch (failure) {
      setError({ message: errorText(failure) });
    } finally {
      setPicking(false);
    }
  }
  async function move() {
    if (!parent || busy || !name.trim()) return;
    const token = crypto.randomUUID();
    setError(null);
    setJob({ token, progress: null, cancelling: false });
    try {
      const moved = await moveLibrary(library, parent, name.trim(), token, (progress) => {
        setJob((current) => (current?.token === token ? { ...current, progress } : current));
      });
      onMoved(moved);
    } catch (failure) {
      setJob(null);
      if (isErrorCode(failure, "libraryMoveCancelled")) onClose();
      else setError({ message: errorText(failure), copied: isErrorCode(failure, "libraryMoveNotSwitched") });
    }
  }
  function cancel() {
    if (!job) return onClose();
    setJob({ ...job, cancelling: true });
    cancelLibraryMove(job.token).catch((failure) => {
      setJob((current) => (current?.token === job.token ? { ...current, cancelling: false } : current));
      setError({ message: errorText(failure) });
    });
  }
  function locations(target: ReactNode) {
    return (
      <div className="move-fields">
        <div className="move-locations">
          <div className="k-field" role="group" aria-labelledby={originalId}>
            <span className="k-section-label" id={originalId}>
              {t("original")}
            </span>
            <ObjectSummary compact title={library.name} facts={<PathText path={library.root} />} />
          </div>
          {target}
        </div>
      </div>
    );
  }

  return (
    <DialogShell
      open
      purpose="form"
      autoHeight
      title={t("move")}
      className="library-maintenance"
      description={error?.copied ? undefined : t("verify")}
      busy={busy}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      footer={
        <>
          <span className="k-grow" />
          <button
            type="button"
            className="k-btn is-quiet"
            disabled={picking || (!!job && (!job.progress || switching || job.cancelling))}
            onClick={cancel}
          >
            <span className="k-label">
              {error?.copied ? t("close") : job?.cancelling ? t("cancelling") : t("cancel")}
            </span>
          </button>
          {!job && !error?.copied && (
            <button
              type="button"
              className="k-btn is-primary"
              disabled={busy || !parent || !name.trim()}
              onClick={() => void move()}
            >
              <span className="k-label">{error && parent ? t("retry") : t("move")}</span>
            </button>
          )}
        </>
      }
    >
      {!job && !error?.copied ? (
        <NewLibraryFields
          value={{ name, parent }}
          disabled={busy}
          picking={picking}
          renderLocation={locations}
          labels={{ name: t("folder"), location: t("target") }}
          onNameChange={(value) => {
            setName(value);
            setError(null);
          }}
          onChoose={() => void choose()}
        />
      ) : (
        locations(
          <div className="k-field">
            <span className="k-section-label">{t("target")}</span>
            <span className="k-list-desc">{parent && libraryFolderPreview(parent, name.trim())}</span>
            {job && (
              <>
                <span role="status">{switching ? t("switching") : t("moving")}</span>
                <progress
                  className="k-task-progress"
                  aria-label={t("moving")}
                  max={progress?.totalBytes ?? 1}
                  value={progress?.doneBytes}
                />
                {progress && (
                  <span className="k-list-meta">
                    {formatBytes(progress.doneBytes)} / {formatBytes(progress.totalBytes)}
                  </span>
                )}
              </>
            )}
          </div>,
        )
      )}
      {!error?.copied && <p className="k-list-desc">{t("keep")}</p>}
      {error && <MaintenanceError message={error.message} />}
    </DialogShell>
  );
}
