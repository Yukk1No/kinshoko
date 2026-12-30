import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
  type RefObject,
} from "react";
import type { SafeModeScope } from "../bindings/SafeModeScope";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { isEditableTarget } from "../keymap/KeymapRegistry";
import { overlayOpen } from "../keymap/overlay";
import { usePageKeymap } from "../keymap/usePageKeymap";
import { useSmartFolderListError } from "../library/useSmartFolderListError";
import { folderPath } from "../library/WorkspacePaneRows";
import { workspaceDirectoriesKey, workspaceDirectoriesMirror } from "../state/library";
import { useBackendMirrors } from "../ipc/useBackendMirror";
import type { Section } from "./Rail";
import { NavigationHistory, type Destination, type SubscriptionDestination } from "./navigationHistory";

type SmartFolders = Pick<typeof import("../state/smartFolders"), "smartFoldersMirror" | "SMART_FOLDERS_VISIBLE">;

function visible(scope: WorkspaceScope, safe: boolean, smartFolders: SmartFolders) {
  if (scope.kind === "all" || scope.kind === "trash") return true;
  const dirs = workspaceDirectoriesMirror.snapshot(workspaceDirectoriesKey(safe));
  if (dirs.error || dirs.refreshing) return false;
  const provider = dirs.value?.providers.find((p) => p.registration.library.id === scope.libraryId);
  if (!provider?.sidebar || provider.registration.unavailable) return false;
  if (scope.kind === "smartFolder") {
    if (!smartFolders.SMART_FOLDERS_VISIBLE) return false;
    const list = smartFolders.smartFoldersMirror.snapshot(scope.libraryId);
    if (list.refreshing || (list.value === null && list.error === null)) return "pending";
    return !list.error && !!list.value?.some((f) => f.id === scope.id && f.scopeBase.kind !== "unavailable");
  }
  return !("id" in scope.scope) || !!folderPath(provider.sidebar.folders, scope.scope.id);
}

class Session {
  readonly history = new NavigationHistory();
  workspace?: (scope: WorkspaceScope) => void;
  subscriptions?: (target: SubscriptionDestination) => void;
  readonly viewers = new Map<HTMLElement, () => void>();
}
export const NavigationContext = createContext<{ session: Session; section: Section } | null>(null);

export function useWorkspaceHistory(
  scope: WorkspaceScope,
  restoring: boolean,
  select: (scope: WorkspaceScope) => void,
) {
  const nav = useContext(NavigationContext);
  useLayoutEffect(() => {
    if (!nav) return;
    const { session, section } = nav;
    session.workspace = (next) => {
      if (JSON.stringify(next) !== JSON.stringify(scope)) select(next);
    };
    if (section !== "subscriptions" && !restoring) session.history.record({ section, scope });
    return () => {
      session.workspace = undefined;
    };
  }, [nav, scope, select, restoring]);
}

export function useInitialSubscription() {
  const current = useContext(NavigationContext)?.session.history.current;
  return current?.section === "subscriptions" ? current : null;
}

export function useSubscriptionHistory(
  target: SubscriptionDestination,
  restore: (target: SubscriptionDestination) => void,
) {
  const nav = useContext(NavigationContext);
  useLayoutEffect(() => {
    if (!nav) return;
    const { session, section } = nav;
    session.subscriptions = restore;
    if (section === "subscriptions") session.history.record(target);
    return () => {
      session.subscriptions = undefined;
    };
  }, [nav, target, restore]);
}

export function useViewerBack(root: RefObject<HTMLElement | null>, back: () => void) {
  const nav = useContext(NavigationContext);
  useLayoutEffect(() => {
    const element = root.current;
    if (!nav || !element) return;
    nav.session.viewers.set(element, back);
    return () => {
      nav.session.viewers.delete(element);
    };
  }, [nav, root, back]);
}

type PendingMove = { source: Destination; step: -1 | 1; libraries: string[] };

const keys = ["main.back", "main.forward"] as const;
export function useNavigationHistory(
  section: Section,
  setSection: (section: Section) => void,
  safe: boolean,
  generation: number,
  safeModeScope: SafeModeScope,
  status: SubscriptionStatus | null,
  blocked: boolean,
  smartFolders: SmartFolders,
  onError: (error: unknown) => void,
) {
  const login = status?.login;
  const account = login && login.state !== "loggedOut" ? login.account.userId : null;
  // A previous lens or account must never supply an artist or folder on replay.
  // biome-ignore lint/correctness/useExhaustiveDependencies: these values define the lifetime of a session
  const session = useMemo(() => new Session(), [safe, generation, safeModeScope, account]);
  useLayoutEffect(() => {
    // The logged-out subscription page has no HomeCanvas to record its visit.
    if (section === "subscriptions" && login?.state === "loggedOut")
      session.history.record({ section, place: "following", artist: null });
  }, [session, section, login?.state]);
  // A collapsed sidebar releases its mirror. Hold only the libraries needed by
  // this traversal, including earlier misses while checking the next candidate.
  const [pending, setPending] = useState<PendingMove | null>(null);
  const lists = useBackendMirrors(smartFolders.smartFoldersMirror, pending?.libraries ?? []);
  // Only the last list is being checked. Earlier ones stay subscribed for the retry.
  useSmartFolderListError(lists.at(-1), onError);
  const navigate = useEffectEvent((step: -1 | 1, event?: Event) => {
    const retry = event ? null : pending;
    const source = session.history.current;
    setPending(null);
    if (!event && retry?.source !== source) return;
    if (blocked || overlayOpen() || isEditableTarget(event?.target ?? null) || isEditableTarget(document.activeElement))
      return;
    for (const [element, back] of session.viewers) {
      if (element.closest('[hidden],[inert],[aria-hidden="true"]')) continue;
      if (element.classList.contains("pw-viewer") !== (section === "subscriptions")) continue;
      if (event && step === -1) back();
      return;
    }
    if (!source) return;
    const target = session.history.move(step, (d) => {
      if (d.section === "subscriptions") return !!status?.enabled;
      if (!session.workspace) return false;
      const result = visible(d.scope, safe, smartFolders);
      if (result === "pending" && d.scope.kind === "smartFolder") {
        const libraries = retry?.libraries ?? [];
        setPending(
          libraries.includes(d.scope.libraryId)
            ? retry
            : { source, step, libraries: [...libraries, d.scope.libraryId] },
        );
      }
      return result;
    });
    if (!target) return;
    if (target.section === "subscriptions") session.subscriptions?.(target);
    else session.workspace?.(target.scope);
    setSection(target.section);
  });
  useEffect(() => {
    if (pending && lists.every((list) => !list.refreshing && (list.value !== null || list.error !== null)))
      navigate(pending.step);
  }, [pending, lists]);
  usePageKeymap(keys, (action, event) => {
    if (!event.repeat) navigate(action === "main.back" ? -1 : 1, event);
  });
  useEffect(() => {
    // Only mouseup commits. Chromium also sends pointerup and auxclick for the same press.
    const handle = (event: MouseEvent) => {
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "mouseup") navigate(event.button === 3 ? -1 : 1, event);
    };
    const types = ["mousedown", "pointerup", "mouseup", "auxclick"] as const;
    for (const type of types) window.addEventListener(type, handle, true);
    return () => {
      for (const type of types) window.removeEventListener(type, handle, true);
    };
  }, []);
  return useMemo(() => ({ session, section }), [session, section]);
}
