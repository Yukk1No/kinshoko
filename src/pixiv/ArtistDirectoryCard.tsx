import { FolderInput, Library, MoreHorizontal, Sliders, UserMinus } from "kubai-icons-react/line";
import { ArtistCard } from "./ArtistCard";
import type { KeyboardEvent, MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import { LibraryPicker, useCurrentLibrary, useLibraryHandoff } from "./compass/libraries";
import { Menu, MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { WarnIcon } from "../ui/WarnIcon";
import { LibraryChip, useLibraryChange } from "./LibraryMenu";
import { useFeedbackContext } from "./useFeedback";

/** 卡片上近况后面写收进哪个图库；改库在“⋯”里。图库被移除时才用警示色提醒。 */
function LibraryNote({ subscription }: { subscription: Subscription }) {
  const { t } = useTranslation("subscriptions");
  const { name, state } = useCurrentLibrary(subscription.libraryId);
  if (state === "missing")
    return (
      <span className="k-list-desc is-warn pw-dir-warn pw-dir-library">
        <WarnIcon />
        {t("browse.savesIntoMissing")}
      </span>
    );
  return name ? <span className="pw-dir-library k-name">{name}</span> : null;
}

function MoreMenu({
  row,
  picksLibrary,
  busy,
  oldCount,
  moveBusy,
  onSettings,
  onMoveOld,
  onUnsubscribe,
}: {
  row: DirectoryArtist;
  /** 卡片上没有单独的“收进”按钮，改库放在这里。 */
  picksLibrary: boolean;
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
  const handoff = useLibraryHandoff();
  const change = useLibraryChange(() => (subscription ? [subscription] : []));
  if (!subscription) return null;
  const label = t("browse.artistMore", { name: row.name });
  const library = state === "ok" ? name : "";
  return (
    <>
      <Menu.Root onOpenChange={handoff.onMenuOpenChange}>
        <Menu.Trigger
          ref={handoff.trigger}
          className="k-icon-btn is-sm pw-dir-more"
          data-kubai-trigger
          data-picking={handoff.open || undefined}
          aria-label={label}
        >
          <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
        </Menu.Trigger>
        <MenuPopup label={label} align="end" finalFocus={handoff.finalFocus}>
          {picksLibrary && (
            <MenuItem
              icon={<Library size={14} strokeWidth={1.75} trigger="parent" />}
              className="has-meta"
              onClick={handoff.show}
            >
              {t("browse.changeLibrary")}
              <span className="k-item-meta">{state === "missing" ? t("browse.savesIntoMissing") : name}</span>
            </MenuItem>
          )}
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
      {picksLibrary && (
        <LibraryPicker
          open={handoff.open}
          anchor={handoff.trigger.current}
          align="end"
          current={subscription.libraryId}
          disabled={moveBusy}
          onPick={change.pick}
          onCreate={change.create}
          onClose={handoff.close}
        />
      )}
      {change.dialog}
    </>
  );
}

/**
 * 统一画师目录里的一行。已订阅的画裱在一张浮起的纸上，未订阅的直接放在墙上；未订阅仍可以聚焦与点进画师页，根元素不用 disabled。
 * 多选态用 `data-selected`，外圈描边与浮纸投影分层叠加，不挤进卡片的圆角裁切。
 */
export function ArtistDirectoryCard({
  row,
  mode,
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
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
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
      now={now}
      note={mode === "grid" && row.subscription && <LibraryNote subscription={row.subscription} />}
      option={{
        "data-user-id": row.userId,
        "data-selected": selected || undefined,
        "data-selecting": selecting || undefined,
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
          {mode === "list" && <LibraryChip subscription={row.subscription} />}
          <MoreMenu
            row={row}
            picksLibrary={mode === "grid"}
            busy={busy}
            oldCount={oldCount}
            moveBusy={moveBusy}
            onSettings={onSettings}
            onMoveOld={onMoveOld}
            onUnsubscribe={onUnsubscribe}
          />
        </>
      ) : (
        <button
          type="button"
          className="k-btn is-sm pw-dir-subscribe"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            onSubscribe();
          }}
        >
          {t("browse.subscribe")}
        </button>
      )}
    </ArtistCard>
  );
}
