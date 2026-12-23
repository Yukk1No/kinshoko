import {
  FolderInput,
  Image as ImageIcon,
  MoreHorizontal,
  Sliders,
  UserRoundCheck,
  UserMinus,
} from "kubai-icons-react/line";
import type { TFunction } from "i18next";
import { useRef, type KeyboardEvent, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DirectoryArtist } from "../bindings/DirectoryArtist";
import type { Subscription } from "../bindings/Subscription";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { failureText } from "../subscriptions/checkStatus";
import { useLibraryOptions } from "../subscriptions/artistOptions";
import { Menu, MenuItem, MenuPopup, MenuSeparator } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { useOptionalToast } from "../ui/Toast";
import { WarnIcon } from "../ui/WarnIcon";
import { LibraryChip } from "./LibraryMenu";
import { useFeedbackContext } from "./useFeedback";

function updateText(row: DirectoryArtist, t: TFunction<"subscriptions", undefined>, now: number): string {
  if (!row.subscription) return t("browse.notSubscribed");
  if (!row.lastReceivedAt) {
    // 订阅很久了还没收到过：说出多久，免得以为是刚订阅的。
    const months = Math.floor((now - row.subscription.createdAt) / 86_400_000 / 30);
    return months >= 2 ? t("browse.noNewForMonths", { count: months }) : t("browse.noNewYet");
  }
  const days = Math.floor((now - row.lastReceivedAt) / 86_400_000);
  if (days <= 0) return t("browse.newToday");
  if (days < 30) return t("browse.newDaysAgo", { count: days });
  return t("browse.quietMonths", { count: Math.max(1, Math.floor(days / 30)) });
}

function Thumbs({ row }: { row: DirectoryArtist }) {
  const slots = Array.from({ length: 3 }, (_, index) => row.previewWorks[index] ?? null);
  const empty = row.previewWorks.length === 0;
  return (
    <span className={empty ? "pw-dir-thumbs is-empty" : "pw-dir-thumbs"} aria-hidden="true">
      {empty ? (
        <span className="pw-dir-thumb-empty">
          <ImageIcon size={16} strokeWidth={1.75} trigger="none" />
        </span>
      ) : (
        slots.map((work, index) =>
          work ? (
            <img
              key={`${work.workId}:${work.page}`}
              src={pixivImageSrc(work.url) ?? undefined}
              alt=""
              loading="lazy"
              decoding="async"
            />
          ) : (
            <span key={`empty-${index}`} className="pw-dir-thumb-empty" />
          ),
        )
      )}
    </span>
  );
}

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
  const libraries = useLibraryOptions();
  const feedback = useFeedbackContext();
  const toast = useOptionalToast();
  /** 撤销提示晚些才点：用那时的反馈。 */
  const latestFeedback = useRef(feedback);
  latestFeedback.current = feedback;
  const subscription = row.subscription;
  const followed =
    feedback?.followed(row.userId) ?? (row.follow === "public" || row.follow === "private" ? true : null);
  const followWriting = feedback?.followPending(row.userId) ?? false;
  /** 只在 pixiv 上取消关注，订阅照旧（D3）；做完给带“撤销”的提示。 */
  const unfollow = async () => {
    if (!feedback || !(await feedback.setFollow({ userId: row.userId, name: row.name }, false))) return;
    toast?.show({
      title: t("browse.unfollowedArtist", { name: row.name }),
      action: {
        kind: "undo",
        onClick: () => void latestFeedback.current?.setFollow({ userId: row.userId, name: row.name }, true),
      },
    });
  };
  if (!subscription) return null;
  const label = t("browse.artistMore", { name: row.name });
  const library = libraries.options.find((o) => o.value === subscription.libraryId)?.label;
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
            aria-label={t("browse.moveHereOf", { name: row.name, count: oldCount, library: library ?? "" })}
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
            onClick={() => void unfollow()}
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
    <article
      data-user-id={row.userId}
      className={`pw-dir-card ${subscribed ? "is-subscribed" : "is-quiet"}`}
      data-mode={mode}
      data-selected={selected || undefined}
      data-selecting={selecting || undefined}
      tabIndex={0}
      role="option"
      aria-selected={selected}
      aria-label={selecting ? t("browse.pickArtist", { name: row.name }) : t("browse.viewWorksOf", { name: row.name })}
      onClick={click}
      onKeyDown={keyDown}
    >
      <button
        type="button"
        className="pw-dir-open"
        aria-label={t("browse.viewWorksOf", { name: row.name })}
        onClick={(event) => {
          event.stopPropagation();
          activate({ ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey });
        }}
      >
        <Thumbs row={row} />
      </button>
      <button
        type="button"
        className="pw-dir-name k-name"
        title={row.name}
        onClick={(event) => {
          event.stopPropagation();
          activate({ ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey });
        }}
      >
        {row.name}
      </button>
      <div className="pw-dir-meta k-description">
        {row.subscription?.lastError ? (
          <Tip label={failureText(row.subscription.lastError)}>
            <span className="k-list-desc is-warn pw-dir-warn" tabIndex={0}>
              <WarnIcon />
              {t("lastFailed")}
            </span>
          </Tip>
        ) : (
          <span>{updateText(row, t, now)}</span>
        )}
        {row.follow === "none" && (
          <span className="k-pill pw-dir-unfollowed">
            <UserRoundCheck size={12} strokeWidth={1.75} trigger="none" />
            {t("browse.notFollowed")}
          </span>
        )}
      </div>
      <div className="pw-dir-foot">
        {subscribed && row.subscription ? (
          <>
            <LibraryChip subscription={row.subscription} />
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
      </div>
    </article>
  );
}
