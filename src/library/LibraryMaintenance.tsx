import { createContext, use, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FolderUp, Unplug } from "kubai-icons-react/line";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { LibraryRegistration } from "../bindings/LibraryRegistration";
import { EmptyState } from "../ui/EmptyState";
import type { RegisteredLibrary } from "../bindings/RegisteredLibrary";
import { inspectLibrary, revealLibrary } from "../ipc";
import { MoveLibrary } from "./MoveLibrary";
import { errorText, libraryFormatIssue } from "../ipc/commandError";
import { NOTICE_ORDER, usePersistentToast, useToast } from "../ui/Toast";
import { invalidateRegisteredLibraries, useRegisteredLibraries } from "./workspaceDirectoriesMirror";
import { UpgradeLibraries } from "./UpgradeLibraries";

type Upgrade = { kind: "upgrade"; libraries: RegisteredLibrary[]; selected: boolean };
type Request = Upgrade | { kind: "move"; library: RegisteredLibrary };
type Actions = {
  dismissNotice: () => void;
  upgrade: (libraries: RegisteredLibrary[]) => void;
  openSelected: (root: string) => Promise<void>;
  move: (library: RegisteredLibrary) => void;
};

const ActionsContext = createContext<Actions | null>(null);
export function useLibraryMaintenance() {
  return use(ActionsContext);
}

/** One window-wide notice. Keep exactly the identities and paths the artist confirmed
 * while successful upgrades refresh the shared registration mirror underneath. */
export function LibraryMaintenance({
  ready,
  onChanged,
  children,
}: {
  ready: boolean;
  onChanged: (library: RegisteredLibrary | null) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation("library", { keyPrefix: "maintenance" });
  const toast = useToast();
  const registrations = useRegisteredLibraries(ready);
  const [request, setRequest] = useState<Request | null>(null);
  const [deferred, setDeferred] = useState(false);
  const entries = registrations.value ?? [];
  const pending = needsUpgrade(entries);
  const actions = useMemo<Actions>(
    () => ({
      dismissNotice: () => setDeferred(true),
      upgrade: (libraries) => setRequest({ kind: "upgrade", libraries, selected: false }),
      openSelected: async (root) => {
        const library = await inspectLibrary(root);
        setRequest({ kind: "upgrade", libraries: [library], selected: true });
      },
      move: (library) => setRequest({ kind: "move", library }),
    }),
    [],
  );
  usePersistentToast(
    ready && !deferred && pending.length && entries.some((entry) => !entry.unavailable)
      ? {
          title: t("notice", { count: pending.length }),
          description: t("reason"),
          action: {
            label: t("view"),
            onClick: () => actions.upgrade(pending),
          },
        }
      : null,
    { hidden: request !== null, queue: NOTICE_ORDER.libraryUpgrade },
  );
  function close() {
    if (request?.kind === "upgrade" && !request.selected) actions.dismissNotice();
    setRequest(null);
  }
  return (
    <ActionsContext value={actions}>
      {children}
      {request?.kind === "upgrade" && (
        <UpgradeLibraries
          libraries={request.libraries}
          selected={request.selected}
          onClose={close}
          onUpgraded={(library) => {
            invalidateRegisteredLibraries();
            if (request.selected) onChanged(library);
          }}
          onDone={(count) => {
            close();
            toast.show({ tone: "success", title: t("success", { count }) });
          }}
        />
      )}
      {request?.kind === "move" && (
        <MoveLibrary
          library={request.library}
          onClose={close}
          onMoved={(library) => {
            invalidateRegisteredLibraries();
            close();
            toast.show({
              tone: "success",
              title: t("moved", { name: library.name }),
              description: library.root,
              action: {
                label: t("reveal"),
                onClick: () => void revealLibrary(library.id).catch((error) => toast.error(errorText(error))),
              },
            });
          }}
        />
      )}
    </ActionsContext>
  );
}

function needsUpgrade(entries: LibraryRegistration[]) {
  return entries.filter((entry) => libraryFormatIssue(entry.unavailable) === "upgrade").map((entry) => entry.library);
}

/** When no provider in the current scope can be read, zero visible images is not proof
 * of an empty library. Offer the relevant operation directly on the wall. */
export function useBlockedLibraries(scope: WorkspaceScope, libraries: LibraryRegistration[] = [], recheck: () => void) {
  const { t } = useTranslation("library", { keyPrefix: "maintenance" });
  const { t: wall } = useTranslation("wall", { keyPrefix: "offline" });
  const actions = useLibraryMaintenance();
  if (libraries.length && libraries.every((entry) => entry.unavailable && !libraryFormatIssue(entry.unavailable))) {
    return (
      <EmptyState
        size="page"
        icon={<Unplug size={24} strokeWidth={1.75} trigger="none" />}
        title={wall("title")}
        hint={wall("hint")}
        actions={
          <button type="button" className="k-btn is-primary" onClick={recheck}>
            <span className="k-label">{wall("refresh")}</span>
          </button>
        }
      />
    );
  }
  const entries = "libraryId" in scope ? libraries.filter((entry) => entry.library.id === scope.libraryId) : libraries;
  if (!actions || entries.some((entry) => !entry.unavailable)) return null;
  const pending = needsUpgrade(entries);
  if (!pending.length && !entries.some((entry) => libraryFormatIssue(entry.unavailable) === "update")) return null;
  return (
    <EmptyState
      size="page"
      icon={<FolderUp size={24} strokeWidth={1.75} trigger="none" />}
      title={pending.length ? t("notice", { count: pending.length }) : t("update")}
      hint={pending.length ? t("reason") : undefined}
      actions={
        pending.length > 0 && (
          <button type="button" className="k-btn is-primary" onClick={() => actions.upgrade(pending)}>
            <span className="k-label">{t("upgrade")}</span>
          </button>
        )
      }
    />
  );
}
