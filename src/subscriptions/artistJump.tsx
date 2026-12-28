import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import type { WorkspaceSource } from "../bindings/WorkspaceSource";
import type { Section } from "../shell/Rail";
import { imageDetailKey, imageDetailMirror } from "../state/library";
import { useToast } from "../ui/Toast";
import type { TileAnchor } from "../viewer/tileAnchor";
import { BookmarkMemory, useBookmarkMemory } from "./bookmarkMemory";

export type ImageKey = { libraryId: string; imageId: string; expectedWorkId: string };
/** 从哪个按钮去的：画师页或作品，回来时焦点回到它。 */
export type JumpKind = "artist" | "work";
export type From = ImageKey & { via: JumpKind; cardId: string; viewerId?: string };
/** `work`：画师点的是“pixiv 作品”，到了订阅页先打开这件作品，下面是它的画师页。 */
type Visit = { visitId: number; ownerUserId: string; artist: Artist; work?: PixivWork; from: From };
type Origin = Pick<From, "cardId" | "viewerId"> & {
  viewKey: string;
  current: () => boolean;
  sources?: WorkspaceSource[];
  /** 这张图在图片墙上的格子；不在视口里、被查看器盖着时为 null。 */
  tile?: () => TileAnchor | null;
};
type FocusTargets = {
  origin: Origin | null;
  buttons: Partial<Record<JumpKind, HTMLButtonElement | null>>;
  moved: boolean;
};
export const Targets = createContext<FocusTargets | null>(null);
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
/** `tile`：来时那张图此刻在图片墙上的格子，作品的查看器从它飞出、飞回。 */
type Visiting = Visit & { back: (over?: boolean) => void; tile: () => TileAnchor | null };
export const ArtistVisit = createContext<Visiting | null>(null);
export const useArtistVisit = () => useContext(ArtistVisit);
type EntryValue = {
  /** 设置里打开了订阅。 */
  enabled: boolean;
  /** 登录着的账号；没登录或登录过期时是空字符串。 */
  ownerUserId: string;
  expired: boolean;
  safeMode: boolean;
  generation: number;
  /** 去登录：打开订阅页。 */
  login: () => void;
  /** 去打开订阅：设置 › 订阅。 */
  settings: () => void;
  /** 正在换到订阅页：来源行还看得见，原样留着，但不再接收操作。 */
  away?: boolean;
  open: (artist: Artist, from: From, work?: PixivWork) => void;
};
/** 图库页能不能去 pixiv：不在图库页、还没读到订阅状态时为 null。 */
export const Entry = createContext<EntryValue | null>(null);

export function ArtistJump({
  section,
  navigate,
  status,
  safe,
  generation,
  entering = false,
  leaving = false,
  onOpenSettings,
  onArriveOver,
  children,
}: {
  section: Section;
  navigate: (next: Section) => void;
  onOpenSettings: () => void;
  status: SubscriptionStatus | null;
  safe: boolean;
  generation: number;
  /** 正在换到订阅页，图库页还看得见。 */
  entering?: boolean;
  leaving?: boolean;
  /** 接下来这次换页由作品的图片飞行说明去向，两页不翻（usePageSwap）。 */
  onArriveOver?: () => void;
  children: ReactNode;
}) {
  const toast = useToast();
  const { t } = useTranslation("inspector");
  const targets = useRef<FocusTargets>({ origin: null, buttons: {}, moved: false }).current;
  const serial = useRef(0);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [restore, setRestore] = useState<From | null>(null);
  const login = status?.login;
  const accountId = status?.enabled && login && login.state !== "loggedOut" ? login.account.userId : "";
  const ownerUserId = login?.state === "loggedIn" ? accountId : "";
  const memory = useBookmarkMemory(accountId, ownerUserId, safe, generation);
  const active = section === "subscriptions";
  // Keep the departing page intact during its slide, but never replay a visit on re-entry.
  const departing = useRef<Visit | null>(null);
  useLayoutEffect(() => {
    if (active) departing.current = visit;
    else if (!leaving) departing.current = null;
    if (visit && (!active || visit.ownerUserId !== accountId)) setVisit(null);
  }, [visit, active, accountId, leaving]);
  const displayed = leaving ? departing.current : active && visit?.ownerUserId === accountId ? visit : null;
  const back = (over = false) => {
    if (!active || !displayed) return;
    if (over) onArriveOver?.();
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
  const entry: EntryValue | null =
    section === "browse" && status
      ? {
          enabled: status.enabled,
          ownerUserId,
          expired: login?.state === "expired",
          safeMode: safe,
          generation,
          login: () => navigate("subscriptions"),
          settings: onOpenSettings,
          open: (artist, from, work) => {
            if (work) onArriveOver?.();
            setVisit({ visitId: ++serial.current, ownerUserId, artist, work, from });
            navigate("subscriptions");
          },
        }
      : null;
  /** 去订阅页之前那一页的样子，换页途中照着留。 */
  const lastEntry = useRef<EntryValue | null>(null);
  if (!active) lastEntry.current = entry;
  const shownEntry = entry ?? (active && entering && lastEntry.current ? { ...lastEntry.current, away: true } : null);
  return (
    <ArtistVisit value={displayed && { ...displayed, back, tile: () => tileOf(displayed.from, targets.origin) }}>
      <Entry value={shownEntry}>
        <BookmarkMemory value={memory}>
          <Targets value={targets}>{children}</Targets>
        </BookmarkMemory>
      </Entry>
    </ArtistVisit>
  );
}

/** 图片页的选择还停在来时那张图上，才有起落的格子。 */
function tileOf(from: From, origin: Origin | null) {
  return origin && origin.cardId === from.cardId ? (origin.tile?.() ?? null) : null;
}

export function sameSource(from: ImageKey, source: WorkspaceSource) {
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
    const { origin } = targets;
    const button = targets.buttons[from.via];
    const detail = imageDetailMirror.snapshot(imageDetailKey(from.libraryId, from.imageId));
    const valid =
      !detail.error &&
      detail.value?.deletedAt == null &&
      origin?.cardId === from.cardId &&
      origin.sources?.some((source) => sameSource(from, source));
    const ready = valid && button?.dataset.jumpFrom === sourceKey(from) && !button.closest("[inert],[hidden]");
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

export function sourceKey(image: ImageKey) {
  return JSON.stringify([image.libraryId, image.imageId, image.expectedWorkId]);
}
