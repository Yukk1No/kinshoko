import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import type { WorkspaceSource } from "../bindings/WorkspaceSource";
import type { ImageTags } from "../bindings/ImageTags";
import { CommandFailure, isErrorCode } from "../ipc/commandError";
import { subscriptionResolveImageArtist } from "../ipc/pixivBrowse";
import type { Section } from "../shell/Rail";
import { imageDetailKey, imageDetailMirror } from "../state/library";
import { Tip } from "../ui/Tip";
import { useToast } from "../ui/Toast";

type ImageKey = { libraryId: string; imageId: string; expectedWorkId: string };
type From = ImageKey & { cardId: string; viewerId?: string };
type Visit = { visitId: number; ownerUserId: string; artist: Artist; from: From };
type Origin = Pick<From, "cardId" | "viewerId"> & {
  viewKey: string;
  current: () => boolean;
  sources?: WorkspaceSource[];
};
type FocusTargets = { origin: Origin | null; button: HTMLButtonElement | null; moved: boolean };
const Targets = createContext<FocusTargets | null>(null);
export function useArtistReturnTarget(origin: Origin | null) {
  const targets = useContext(Targets);
  useLayoutEffect(() => {
    if (!targets) return;
    targets.origin = origin;
    return () => {
      targets.origin = null;
    };
  }, [targets, origin]);
}
export const ArtistOrigin = createContext<Origin | null>(null);
export const ArtistVisit = createContext<(Visit & { back: () => void }) | null>(null);
export const useArtistVisit = () => useContext(ArtistVisit);
const Entry = createContext<{
  ownerUserId: string;
  expired: boolean;
  safeMode: boolean;
  generation: number;
  login: () => void;
  open: (artist: Artist, from: From) => void;
} | null>(null);

export function ArtistJump({
  section,
  navigate,
  status,
  safe,
  generation,
  leaving = false,
  children,
}: {
  section: Section;
  navigate: (next: Section) => void;
  status: SubscriptionStatus | null;
  safe: boolean;
  generation: number;
  leaving?: boolean;
  children: ReactNode;
}) {
  const toast = useToast();
  const { t } = useTranslation("inspector");
  const targets = useRef<FocusTargets>({ origin: null, button: null, moved: false }).current;
  const serial = useRef(0);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [restore, setRestore] = useState<From | null>(null);
  const login = status?.login;
  const accountId = status?.enabled && login && login.state !== "loggedOut" ? login.account.userId : "";
  const ownerUserId = login?.state === "loggedIn" ? accountId : "";
  const active = section === "subscriptions";
  // Keep the departing page intact during its slide, but never replay a visit on re-entry.
  const departing = useRef<Visit | null>(null);
  useLayoutEffect(() => {
    if (active) departing.current = visit;
    else if (!leaving) departing.current = null;
    if (visit && (!active || visit.ownerUserId !== accountId)) setVisit(null);
  }, [visit, active, accountId, leaving]);
  const displayed = leaving ? departing.current : active && visit?.ownerUserId === accountId ? visit : null;
  const back = () => {
    if (!active || !displayed) return;
    targets.moved = false;
    setRestore(displayed.from);
    navigate("browse");
  };
  // The library accepts input throughout the slide, even before its inspector is ready.
  useLayoutEffect(() => {
    if (!restore) return;
    const moved = () => {
      targets.moved = true;
    };
    document.addEventListener("focusin", moved, true);
    return () => document.removeEventListener("focusin", moved, true);
  }, [restore, targets]);
  useLayoutEffect(() => {
    if (!restore) return;
    if (section !== "browse") {
      setRestore(null);
      return;
    }
    if (leaving) return;
    return restoreFocus(restore, targets, (missing) => {
      setRestore(null);
      if (missing) toast.show({ title: t("artistJump.missing") });
    });
  }, [section, leaving, restore, targets, t, toast]);
  return (
    <ArtistVisit value={displayed && { ...displayed, back }}>
      <Entry
        value={
          section === "browse" && status?.enabled
            ? {
                ownerUserId,
                expired: login?.state === "expired",
                safeMode: safe,
                generation,
                login: () => navigate("subscriptions"),
                open: (artist, from) => {
                  setVisit({ visitId: ++serial.current, ownerUserId, artist, from });
                  navigate("subscriptions");
                },
              }
            : null
        }
      >
        <Targets value={targets}>{children}</Targets>
      </Entry>
    </ArtistVisit>
  );
}

function sameSource(from: ImageKey, source: WorkspaceSource) {
  return (
    from.libraryId === source.libraryId && from.imageId === source.imageId && !source.deleted && !source.unavailable
  );
}

/**
 * 等原来的详情重新挂上，最多等这么久。时间与帧数都到了才放弃：机器忙时一卡就是几百毫秒，其间一帧也没走，
 * 详情根本没有机会挂上，只看时间会提前放弃。平时每秒 60 帧以上，由时间决定，画师等的长短不变。
 */
const RESTORE_WAIT_MS = 600;
const RESTORE_WAIT_FRAMES = 36;

function restoreFocus(from: From, targets: FocusTargets, done: (missing: boolean) => void) {
  // Wait for the original detail to remount. Never reselect a card or open a viewer.
  const started = performance.now();
  let frame: number;
  let frames = 0;
  const locate = () => {
    frames++;
    const { origin, button } = targets;
    const detail = imageDetailMirror.snapshot(imageDetailKey(from.libraryId, from.imageId));
    const valid =
      !detail.error &&
      detail.value?.deletedAt == null &&
      origin?.cardId === from.cardId &&
      origin.sources?.some((source) => sameSource(from, source));
    const ready = valid && button?.dataset.artistFrom === sourceKey(from) && !button.closest("[inert],[hidden]");
    const waiting = frames < RESTORE_WAIT_FRAMES || performance.now() - started < RESTORE_WAIT_MS;
    if (!ready && waiting) {
      frame = requestAnimationFrame(locate);
      return;
    }
    if (valid && !targets.moved) {
      const viewer =
        from.viewerId && from.viewerId === origin.viewerId ? document.querySelector<HTMLElement>(".viewer") : null;
      const card = Array.from(document.querySelectorAll<HTMLElement>(".card[data-id]")).find(
        (node) => node.dataset.id === from.cardId,
      );
      (ready ? button : (viewer ?? card))?.focus({ preventScroll: true });
    }
    done(!valid);
  };
  frame = requestAnimationFrame(locate);
  return () => cancelAnimationFrame(frame);
}

function sourceKey(image: ImageKey) {
  return JSON.stringify([image.libraryId, image.imageId, image.expectedWorkId]);
}

export function besideArtist(tags: ImageTags | null, workId?: string) {
  const authors = tags?.tags.filter((entry) => entry.tag.namespace === "artist");
  return (
    !!workId &&
    authors?.length === 1 &&
    !tags?.rejected.some((tag) => tag.namespace === "artist") &&
    authors[0]!.origins.some((origin) => origin.kind === "source" && origin.source === "pixiv:" + workId)
  );
}

export function ArtistButton(image: ImageKey) {
  const entry = useContext(Entry);
  const origin = useContext(ArtistOrigin);
  if (!entry || !origin) return null;
  if (origin.sources && !origin.sources.some((source) => sameSource(image, source))) return null;
  const { cardId, viewerId, viewKey } = origin;
  const from = { ...image, cardId, viewerId };
  const key = JSON.stringify([viewKey, from, entry.ownerUserId, entry.expired, entry.safeMode, entry.generation]);
  return <Request key={key} from={from} current={origin.current} entry={entry} />;
}

function Request({
  from,
  current,
  entry,
}: {
  from: From;
  current: () => boolean;
  entry: NonNullable<React.ContextType<typeof Entry>>;
}) {
  const { t } = useTranslation("inspector", { keyPrefix: "artistJump" });
  const [state, setState] = useState<"idle" | "busy" | "network" | "required" | "unavailable">("idle");
  const targets = useContext(Targets);
  const sequence = useRef(0);
  useLayoutEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );
  const run = async () => {
    if (state === "busy" || entry.expired || !current()) return;
    const { ownerUserId, safeMode } = entry;
    if (!ownerUserId) {
      setState("required");
      return;
    }
    const request = ++sequence.current;
    setState("busy");
    const { libraryId, imageId, expectedWorkId } = from;
    try {
      const artist = await subscriptionResolveImageArtist({
        libraryId,
        imageId,
        expectedWorkId,
        ownerUserId,
        safeMode,
      });
      if (request !== sequence.current) return;
      if (!current()) {
        setState("idle");
        return;
      }
      if (artist) entry.open(artist, from);
      else setState("unavailable");
    } catch (error) {
      if (request !== sequence.current) return;
      const failure = error instanceof CommandFailure ? error.error : null;
      const reason = failure && isErrorCode(failure, "subscriptionSource") ? failure.reason.code : null;
      if (!current() || reason === "cancelled" || reason === "loginExpired") setState("idle");
      else setState(reason === "network" ? "network" : reason === "loginRequired" ? "required" : "unavailable");
    }
  };
  return (
    <div className="artist-jump">
      <Tip label={t("tip")}>
        <button
          type="button"
          className="k-btn is-quiet is-xs"
          ref={(node) => {
            if (targets) targets.button = node;
          }}
          data-artist-from={sourceKey(from)}
          aria-label={t("tip")}
          aria-busy={state === "busy"}
          disabled={state === "busy"}
          onClick={run}
        >
          {t("label")}
        </button>
      </Tip>
      {state !== "idle" && state !== "busy" && <span role="status">{t(state)}</span>}
      {state === "network" && (
        <button type="button" className="k-btn is-quiet is-xs" onClick={run}>
          {t("retry")}
        </button>
      )}
      {state === "required" && (
        <button type="button" className="k-btn is-quiet is-xs" onClick={entry.login}>
          {t("login")}
        </button>
      )}
    </div>
  );
}
