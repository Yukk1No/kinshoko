import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { motion } from "motion/react";
import { LayoutGrid, Search as SearchIcon, X } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { ArtistSummary } from "../../bindings/ArtistSummary";
import { pixivImageSrc } from "../../ipc/pixivBrowse";
import { escapeKey } from "../../keymap/escape";
import { arcSpring } from "../../ui/motion";
import { useReducedMotion } from "../../ui/reducedMotion";
import { WarnIcon } from "../../ui/WarnIcon";
import { type ArtistIndexCard, lastNew } from "../artistIndexShared";
import type { CompassArtist, TrayArtist } from "./types";

const DAY = 24 * 60 * 60 * 1000;
const trayRest = { opacity: 0, y: 8, scale: 0.97 };

/**
 * 托盘里列哪些画师：按名字或 pixiv ID 筛选（不分大小写）。正在看的画师不在订阅里时（如从搜索进来）也排在最前，
 * 好从托盘切回去。
 */
export function trayRows(items: readonly TrayArtist[], filter: string, current: CompassArtist | null): TrayArtist[] {
  const query = filter.trim().toLowerCase();
  const match = (a: CompassArtist) => !query || a.name.toLowerCase().includes(query) || a.userId.includes(query);
  const rows = items.filter(match);
  if (current && !items.some((a) => a.userId === current.userId) && match(current))
    rows.unshift({ ...current, avatar: current.avatar ?? null, lastNewAt: null, failed: false });
  return rows;
}

/** 一天之内收进过新图，或有收进来还没看过的。 */
export const isFresh = (artist: TrayArtist, now: number) =>
  !!artist.unseen || (artist.lastNewAt !== null && now - artist.lastNewAt < DAY);

/**
 * 从画师名录的卡片与批量读到的画师概况（`subscription_artist_summaries`）拼出托盘的名单：已取消订阅的不列；
 * 名字优先用概况里的，头像只用概况里的；最近收图时间来自订阅的收图概况，上次检查没完成的示警。
 */
export function trayArtists(cards: readonly ArtistIndexCard[], summaries: readonly ArtistSummary[]): TrayArtist[] {
  const byId = new Map(summaries.map((s) => [s.userId, s]));
  return cards
    .filter((card) => !card.gone)
    .map((card) => {
      const summary = byId.get(card.artist.userId);
      return {
        userId: card.artist.userId,
        name: summary?.name ?? card.artist.name,
        avatar: summary?.avatar ?? null,
        lastNewAt: lastNew(card),
        failed: !!card.subscription.lastError,
      };
    });
}

function Avatar({ artist }: { artist: TrayArtist }) {
  const src = artist.avatar ? pixivImageSrc(artist.avatar) : null;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="pw-artist-avatar" aria-hidden="true">
      {src && failed !== src ? (
        <img src={src} alt="" draggable={false} onError={() => setFailed(src)} />
      ) : (
        Array.from(artist.name.trim())[0]?.toUpperCase()
      )}
    </span>
  );
}

function Activity({ artist, now }: { artist: TrayArtist; now: number }) {
  const { t } = useTranslation("subscriptions");
  if (artist.failed)
    return (
      <span className="pw-dock-tray-meta k-description is-warn">
        <WarnIcon />
        <span className="sr-only">{t("compass.failed")}</span>
      </span>
    );
  const days = artist.lastNewAt === null ? null : Math.floor((now - artist.lastNewAt) / DAY);
  return (
    <span className="pw-dock-tray-meta k-description">
      {days === null ? t("compass.noNew") : days <= 0 ? t("compass.newToday") : t("compass.daysAgo", { count: days })}
      {isFresh(artist, now) && (
        <span className="pw-dock-tray-dot" role="img" aria-label={t("compass.fresh")} data-fresh="" />
      )}
    </span>
  );
}

/**
 * 上拉的画师速切托盘：筛选框、已订阅画师（头像、收图动态）与完整名录入口。它是页面上的一块区域，不是对话框：
 * 开着时页面快捷键照常响应；Esc（输入法选字时除外）、点到外面或选了画师就收起，焦点由调用方还给开它的按钮。
 */
export function ArtistQuickTray({
  artists,
  current,
  onPick,
  onOpenDirectory,
  onClose,
  now = Date.now(),
}: {
  artists: readonly TrayArtist[];
  current: CompassArtist | null;
  onPick: (artist: CompassArtist) => void;
  onOpenDirectory: () => void;
  onClose: () => void;
  now?: number;
}) {
  const { t } = useTranslation("subscriptions");
  const reduced = useReducedMotion();
  const [filter, setFilter] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const rows = trayRows(artists, filter, current);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const rowButtons = () => [...(list.current?.querySelectorAll<HTMLButtonElement>(".pw-dock-tray-row") ?? [])];
  const onListKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const buttons = rowButtons();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();
    if (e.key === "ArrowUp" && at <= 0) input.current?.focus();
    else buttons[Math.min(buttons.length - 1, at + (e.key === "ArrowDown" ? 1 : -1))]?.focus();
  };

  return (
    <motion.section
      className="pw-dock-tray"
      aria-label={t("compass.quickSwitch")}
      initial={reduced ? false : trayRest}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { ...trayRest, transition: arcSpring.snappy }}
      transition={reduced ? { duration: 0 } : arcSpring.snappy}
      onKeyDown={(e) => {
        if (escapeKey(e)) onClose();
      }}
    >
      <div className="k-input pw-dock-tray-filter">
        <SearchIcon size={14} strokeWidth={1.75} trigger="none" />
        <input
          ref={input}
          type="search"
          value={filter}
          placeholder={t("browse.filterArtists")}
          aria-label={t("browse.filterArtists")}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && rows.length > 0) {
              e.preventDefault();
              rowButtons()[0]?.focus();
            }
          }}
        />
        {filter && (
          <button
            type="button"
            className="k-icon-btn is-sm"
            aria-label={t("compass.clearFilter")}
            data-kubai-trigger=""
            onClick={() => {
              setFilter("");
              input.current?.focus();
            }}
          >
            <X size={13} strokeWidth={2} trigger="parent" />
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="pw-dock-tray-empty k-description">
          {artists.length === 0 ? t("browse.noArtists") : t("browse.noMatchingArtists")}
        </p>
      ) : (
        <ul ref={list} className="pw-dock-tray-list" aria-label={t("compass.trayList")} onKeyDown={onListKey}>
          {rows.map((artist) => (
            <li key={artist.userId}>
              <button
                type="button"
                className="pw-dock-tray-row"
                aria-current={current?.userId === artist.userId ? "true" : undefined}
                onClick={() => onPick({ userId: artist.userId, name: artist.name, avatar: artist.avatar })}
              >
                <Avatar artist={artist} />
                <span className="k-name">{artist.name}</span>
                <Activity artist={artist} now={now} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="k-btn is-quiet is-sm pw-dock-tray-all"
        onClick={onOpenDirectory}
        data-kubai-trigger=""
      >
        <LayoutGrid size={14} strokeWidth={1.75} trigger="parent" />
        <span className="k-label">{t("compass.openDirectory")}</span>
      </button>
    </motion.section>
  );
}
