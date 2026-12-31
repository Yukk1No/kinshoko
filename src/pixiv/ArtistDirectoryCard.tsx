import { FolderInput, InboxArrowDown, MoreHorizontal, Sliders, UserMinus } from "kubai-icons-react/line";
import { ArtistCard } from "./ArtistCard";
import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { isComposingKey } from "../ui/composing";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import { useCurrentLibrary } from "./compass/libraries";
import { Menu, MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { LibraryChip } from "./LibraryMenu";
import { useFeedbackContext } from "./useFeedback";

function MoreMenu({
  row,
  busy,
  oldCount,
  moveBusy,
  onSettings,
  onMoveOld,
  onUnsubscribe,
}: {
  row: DirectoryArtist;
  busy: boolean;
  oldCount: number;
  moveBusy: boolean;
  onSettings?: (subscription: Subscription) => void;
  onMoveOld: () => void;
  onUnsubscribe: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const { name, state } = useCurrentLibrary(row.subscription?.libraryId ?? null);
  const feedback = useFeedbackContext();
  const subscription = row.subscription;
  const followed =
    feedback?.followed(row.userId) ?? (row.follow === "public" || row.follow === "private" ? true : null);
  const followWriting = feedback?.followPending(row.userId) ?? false;
  if (!subscription) return null;
  const label = t("browse.artistMore", { name: row.name });
  const library = state === "ok" ? name : "";
  return (
    <Menu.Root>
      <Menu.Trigger className="k-icon-btn is-sm pw-dir-more" data-kubai-trigger aria-label={label}>
        <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
      </Menu.Trigger>
      <MenuPopup label={label} align="end">
        {oldCount > 0 && (
          <MenuItem
            icon={<FolderInput size={14} strokeWidth={1.75} trigger="parent" />}
            disabled={busy || moveBusy || !library}
            aria-label={t("browse.moveHereOf", { name: row.name, count: oldCount, library })}
            onClick={onMoveOld}
          >
            {t("browse.moveHere")}
          </MenuItem>
        )}
        {onSettings && (
          <MenuItem
            icon={<Sliders size={14} strokeWidth={1.75} trigger="parent" />}
            onClick={() => onSettings(subscription)}
          >
            {t("browse.collectRange")}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem
          icon={<UserMinus size={14} strokeWidth={1.75} trigger="parent" />}
          disabled={busy}
          onClick={onUnsubscribe}
        >
          {t("browse.unsubscribe")}
        </MenuItem>
        {feedback && followed && (
          <MenuItem
            icon={<UserMinus size={14} strokeWidth={1.75} trigger="parent" />}
            disabled={followWriting}
            onClick={() => void feedback.unfollow({ userId: row.userId, name: row.name }, row.follow)}
          >
            {t("browse.unfollowArtist")}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}

/**
 * 统一画师目录里的一行。已订阅是浮纸卡，未订阅是沉静卡；未订阅仍可以聚焦与点进画师页，根元素不用 disabled。
 * 多选态用 `data-selected`，外圈描边与浮纸投影分层叠加，不挤进卡片的圆角裁切。
 */
export function ArtistDirectoryCard({
  row,
  mode,
  narrow,
  selecting,
  selected,
  busy,
  oldCount,
  moveBusy,
  now,
  onOpen,
  onToggleSelect,
  onSubscribe,
  onMoveOld,
  onUnsubscribe,
  onSettings,
}: {
  row: DirectoryArtist;
  mode: "grid" | "list";
  narrow: boolean;
  selecting: boolean;
  selected: boolean;
  busy: boolean;
  oldCount: number;
  moveBusy: boolean;
  now: number;
  onOpen: () => void;
  onToggleSelect: (modifiers?: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) => void;
  onSubscribe: () => void;
  onMoveOld: () => void;
  onUnsubscribe: () => void;
  onSettings?: (subscription: Subscription) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const subscribed = !!row.subscription;
  // 在眼前订阅的那一张，近况与图库淡进来；滚动时重新挂上的卡不动。
  const [arrived] = useState(subscribed);
  const activate = (modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) =>
    selecting ? onToggleSelect(modifiers) : onOpen();
  const click = (event: MouseEvent<HTMLElement>) => {
    if (!selecting) return;
    // 菜单、图库名单与对话框画在卡片外面，点击却会沿 React 树冒上来：不算点卡片。
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
    if (!event.target.closest("button, input"))
      onToggleSelect({ ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey });
  };
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || isComposingKey(event)) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (event.repeat) return;
      activate({ ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey });
    }
  };

  return (
    <ArtistCard
      artist={row}
      activity={{
        subscription: row.subscription,
        lastReceivedAt: row.lastReceivedAt,
        unfollowed: row.follow === "none",
      }}
      previews={row.previewWorks}
      mode={mode}
      muted={!subscribed}
      now={now}
      hideUnsubscribed={mode === "grid"}
      option={{
        "data-user-id": row.userId,
        "data-selected": selected || undefined,
        "data-selecting": selecting || undefined,
        "data-just-subscribed": (subscribed && !arrived) || undefined,
        tabIndex: 0,
        role: "option",
        "aria-selected": selected,
        "aria-label": selecting
          ? t("browse.pickArtist", { name: row.name })
          : t("browse.viewWorksOf", { name: row.name }),
        onClick: click,
        onKeyDown: keyDown,
      }}
      onOpen={(event) => {
        event.stopPropagation();
        activate({ ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey });
      }}
    >
      {subscribed && row.subscription ? (
        <>
          <LibraryChip subscription={row.subscription} quiet={mode === "grid"} />
          <MoreMenu
            row={row}
            busy={busy}
            oldCount={oldCount}
            moveBusy={moveBusy}
            onSettings={onSettings}
            onMoveOld={onMoveOld}
            onUnsubscribe={onUnsubscribe}
          />
        </>
      ) : (
        <SubscribeButton tray={mode === "grid" && !narrow} name={row.name} busy={busy} onSubscribe={onSubscribe} />
      )}
    </ArtistCard>
  );
}

function SubscribeButton({
  tray,
  name,
  busy,
  onSubscribe,
}: {
  tray: boolean;
  name: string;
  busy: boolean;
  onSubscribe: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const label = t("browse.subscribe");
  const props = {
    type: "button" as const,
    disabled: busy,
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      onSubscribe();
    },
  };
  return tray ? (
    <Tip label={label}>
      <button
        {...props}
        className="k-btn is-sm pw-dir-subscribe pw-dir-tray"
        aria-label={`${label} ${name}`}
        data-kubai-trigger
      >
        <InboxArrowDown size={16} strokeWidth={1.75} trigger="parent" />
      </button>
    </Tip>
  ) : (
    <button {...props} className="k-btn is-sm pw-dir-subscribe">
      {label}
    </button>
  );
}
