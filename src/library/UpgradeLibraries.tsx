import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { RegisteredLibrary } from "../bindings/RegisteredLibrary";
import { upgradeLibrary } from "../ipc";
import { errorText } from "../ipc/commandError";
import { CheckItem, CheckList } from "../ui/Checkbox";
import { DialogShell } from "../ui/DialogShell";
import { WarnIcon } from "../ui/WarnIcon";
import { MaintenanceError } from "./MaintenanceError";

type Outcome = { done: true } | { done: false; error: string };

export function UpgradeLibraries({
  libraries,
  selected,
  onClose,
  onUpgraded,
  onDone,
}: {
  libraries: RegisteredLibrary[];
  selected: boolean;
  onClose: () => void;
  onUpgraded: (library: RegisteredLibrary) => void;
  onDone: (count: number) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "maintenance" });
  const [checked, setChecked] = useState(() => new Set(libraries.map((library) => library.id)));
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [running, setRunning] = useState<string | null>(null);
  const busy = running !== null;
  const multi = libraries.length > 1;
  const pending = libraries.filter((library) => checked.has(library.id) && !outcomes[library.id]?.done);
  const retry = pending.some((library) => outcomes[library.id]);
  async function upgrade() {
    let failed = false;
    let count = 0;
    for (const library of pending) {
      setRunning(library.id);
      try {
        await upgradeLibrary(library, selected);
        setOutcomes((previous) => ({ ...previous, [library.id]: { done: true } }));
        count++;
        onUpgraded(library);
      } catch (error) {
        failed = true;
        const message = errorText(error);
        setOutcomes((previous) => ({ ...previous, [library.id]: { done: false, error: message } }));
      }
    }
    setRunning(null);
    if (!failed) onDone(count);
  }
  function details(library: RegisteredLibrary) {
    const outcome = outcomes[library.id];
    return (
      <>
        <div className="k-list-desc">{library.root}</div>
        {running === library.id && <span role="status">{t("running")}</span>}
        {outcome?.done && <span role="status">{t("upgraded")}</span>}
        {outcome && !outcome.done && running !== library.id && <MaintenanceError message={outcome.error} />}
      </>
    );
  }
  return (
    <DialogShell
      open
      purpose="form"
      autoHeight
      title={t("upgrade")}
      busy={busy}
      className="library-maintenance"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      description={
        <>
          {t("backup")}
          <br />
          <span className="k-list-desc is-warn">
            <WarnIcon />
            {t("compatibility")}
          </span>
        </>
      }
      footer={
        <>
          <span className="k-grow" />
          <button type="button" className="k-btn" disabled={busy} onClick={onClose}>
            <span className="k-label">{t("later")}</span>
          </button>
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy || pending.length === 0}
            onClick={() => void upgrade()}
          >
            <span className="k-label">{busy ? t("running") : retry ? t("retry") : t("upgrade")}</span>
          </button>
        </>
      }
    >
      {multi ? (
        <CheckList label={t("choose")} disabled={busy}>
          {libraries.map((library) => (
            <CheckItem
              key={library.id}
              checked={checked.has(library.id)}
              disabled={outcomes[library.id]?.done}
              below={details(library)}
              onCheckedChange={(value) =>
                setChecked((previous) => {
                  const next = new Set(previous);
                  if (value) next.add(library.id);
                  else next.delete(library.id);
                  return next;
                })
              }
            >
              {library.name}
            </CheckItem>
          ))}
        </CheckList>
      ) : (
        <div className="library-identity">
          <span className="k-list-title">{libraries[0].name}</span>
          {details(libraries[0])}
        </div>
      )}
    </DialogShell>
  );
}
