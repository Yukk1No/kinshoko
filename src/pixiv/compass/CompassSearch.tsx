import { useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Search as SearchIcon, XSmall } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { escapeKey } from "../../keymap/escape";
import { keymapRegistry } from "../../keymap/registry";
import { isComposingKey } from "../../ui/composing";
import { useToast } from "../../ui/Toast";
import { arcSpring } from "../../ui/motion";
import { useReducedMotion } from "../../ui/reducedMotion";
import { Segmented } from "../../ui/Segmented";
import { RecentSearches, recentRowId } from "./RecentSearches";
import { clearSearches, forgetSearch, restoreSearches, useRecentSearches, type RecentSearch } from "./searchHistory";
import type { SearchControls, SearchKind, SearchQuery } from "./types";
import { useHoldSweep } from "./useHoldSweep";

/** 最近搜索一次露出几条：常规 6 条，紧凑（主区窄于 400 px）4 条；上方放不下时再少，至少 1 条。其余在列表里滚动。 */
const RECENT_ROWS = { wide: 6, compact: 4 };
/** 一行 40 px，上下内边距共 16 px。 */
const ROW = 40;
const PAD = 16;

export function recentRowsShown(compact: boolean, room: number | null): number {
  const most = compact ? RECENT_ROWS.compact : RECENT_ROWS.wide;
  if (room === null) return most;
  return Math.max(1, Math.min(most, Math.floor((room - PAD) / ROW)));
}

const WORK_LINK = [/pixiv\.net\/(?:[a-z]{2}\/)?artworks\/(\d+)/i, /[?&]illust_id=(\d+)/i];
const ARTIST_LINK = [/pixiv\.net\/(?:[a-z]{2}\/)?users\/(\d+)/i, /member(?:_illust)?\.php\?(?:[^#]*&)?id=(\d+)/i];

/**
 * 搜索框里的内容要做什么。全站只有一种搜索，不按去处换含义：作品、画师的链接直接打开那件作品或那位画师；
 * 只有数字时按“作品｜画师”当 ID 打开；其余按关键词搜作品或画师。空的不算。
 */
export function parseSearchQuery(text: string, kind: SearchKind): SearchQuery | null {
  const word = text.trim();
  if (!word) return null;
  for (const pattern of WORK_LINK) {
    const id = pattern.exec(word)?.[1];
    if (id) return { kind: "work", id };
  }
  for (const pattern of ARTIST_LINK) {
    const id = pattern.exec(word)?.[1];
    if (id) return { kind: "artist", id };
  }
  if (/^\d+$/.test(word)) return { kind: kind === "works" ? "work" : "artist", id: word };
  return { kind, word };
}

/**
 * 底栏的凹槽搜索条：作品｜画师、输入框、搜索（认出链接或 ID 时是“打开”）与关闭。回车提交；Esc（输入法选字时除外）、
 * × 或框空着时焦点离开就收回。紧凑时不放提交按钮，回车照样提交。
 * 框空着且有最近搜索时，上方列出最近搜索；一打字就收起（见 `RecentSearches`）。
 */
export function CompassSearch({
  search,
  compact,
  room = null,
  inputRef,
  onEscape,
}: {
  search: SearchControls;
  inputRef?: Ref<HTMLInputElement>;
  onEscape?: () => void;
  compact: boolean;
  /** 搜索条上方还剩多高；没量时为空。 */
  room?: number | null;
}) {
  const { t } = useTranslation("subscriptions");
  const reduced = useReducedMotion();
  const toast = useToast();
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const query = parseSearchQuery(search.text, search.kind);
  const direct = query && "id" in query ? query : null;
  const stored = useRecentSearches();
  const recent = search.text === "" ? stored : [];
  /** 键盘选中的最近搜索；-1 是没选，焦点照样在输入框里。 */
  const [picked, setPicked] = useState(-1);
  const active = picked < recent.length ? picked : recent.length - 1;

  const clearAll = () => {
    const cleared = clearSearches();
    if (cleared.length === 0) return;
    setPicked(-1);
    toast.show({
      title: t("compass.recentCleared"),
      tone: "success",
      action: { kind: "undo", onClick: () => restoreSearches(cleared) },
    });
  };
  const sweep = useHoldSweep(recent.length, {
    onTap: (i) => {
      const entry = recent[i];
      if (entry) forgetSearch(entry);
    },
    onClearAll: clearAll,
  });

  const submit = () => {
    if (query) search.onSubmit(query);
  };
  const pick = (entry: RecentSearch) => {
    sweep.cancel();
    search.onKind(entry.kind);
    search.onText(entry.word);
    search.onSubmit({ kind: entry.kind, word: entry.word });
  };
  const onRecentKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (recent.length === 0 || isComposingKey(e)) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sweep.cancel();
      const down = e.key === "ArrowDown";
      if (active < 0) setPicked(down ? 0 : recent.length - 1);
      else {
        const next = active + (down ? 1 : -1);
        setPicked(next < 0 || next >= recent.length ? -1 : next);
      }
      return true;
    }
    if (active < 0) return false;
    const entry = recent[active];
    if (entry && keymapRegistry.matches("subscriptionSearch.submit", e.nativeEvent)) {
      e.preventDefault();
      pick(entry);
      return true;
    }
    if (keymapRegistry.matches("subscriptionSearch.removeRecent", e.nativeEvent)) {
      e.preventDefault();
      sweep.start(active);
      return true;
    }
    return e.key === "Delete";
  };

  return (
    <div className="pw-dock-search-stack">
      <AnimatePresence initial={false}>
        {recent.length > 0 && (
          <RecentSearches
            key="recent"
            id={listId}
            entries={recent}
            rows={recentRowsShown(compact, room)}
            active={active}
            sweep={sweep}
            onPick={pick}
          />
        )}
      </AnimatePresence>
      <motion.div
        ref={box}
        className="pw-dock-search"
        role="search"
        aria-label={t("browse.search")}
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? { duration: 0 } : arcSpring.snappy}
        onKeyDown={(e) => {
          if (escapeKey(e, e.currentTarget)) {
            search.onClose();
            onEscape?.();
          }
        }}
        onBlur={(e) => {
          if (!search.text.trim() && !box.current?.contains(e.relatedTarget as Node | null)) search.onClose();
        }}
      >
        <Segmented<SearchKind>
          label={t("browse.searchKind")}
          value={search.kind}
          onChange={search.onKind}
          options={[
            { value: "works", label: t("browse.searchKindWorks") },
            { value: "artists", label: t("browse.searchKindArtists") },
          ]}
        />
        <div className="k-input pw-dock-search-well">
          <SearchIcon size={15} strokeWidth={1.75} trigger="none" />
          <input
            ref={inputRef}
            autoFocus
            type="search"
            value={search.text}
            aria-label={t("browse.search")}
            aria-controls={recent.length > 0 ? listId : undefined}
            aria-activedescendant={active >= 0 ? recentRowId(listId, active) : undefined}
            placeholder={search.kind === "artists" ? t("browse.searchArtists") : t("compass.searchWorks")}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              sweep.cancel();
              setPicked(-1);
              search.onText(e.target.value);
            }}
            onKeyDown={(e) => {
              if (onRecentKey(e)) return;
              if (!isComposingKey(e) && keymapRegistry.matches("subscriptionSearch.submit", e.nativeEvent)) {
                e.preventDefault();
                submit();
              }
            }}
            onKeyUp={(e) => {
              if (e.key === "Delete") sweep.release();
            }}
            // 按住 Delete 时焦点离开了搜索框（如按 Tab），松手不会再落到这里：按住的那一下就不算了。
            // 指针按住 × 时焦点不离开搜索框，不受影响。
            onBlur={sweep.cancel}
          />
        </div>
        {!compact && (
          <button
            type="button"
            className="k-btn is-sm is-primary"
            disabled={!query}
            aria-label={
              direct
                ? t(direct.kind === "work" ? "compass.openWork" : "compass.openArtist", { id: direct.id })
                : undefined
            }
            onClick={submit}
          >
            <span className="k-label">{direct ? t("compass.open") : t("browse.search")}</span>
          </button>
        )}
        <button
          type="button"
          className="k-icon-btn is-sm"
          aria-label={t("browse.closeSearch")}
          data-kubai-trigger=""
          onClick={search.onClose}
        >
          <XSmall size={14} strokeWidth={1.75} trigger="parent" />
        </button>
      </motion.div>
    </div>
  );
}
