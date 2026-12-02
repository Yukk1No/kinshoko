import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { Search as SearchIcon, X } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { escapeKey } from "../../keymap/escape";
import { keymapRegistry } from "../../keymap/registry";
import { isComposingKey } from "../../ui/composing";
import { arcSpring } from "../../ui/motion";
import { useReducedMotion } from "../../ui/reducedMotion";
import { Segmented } from "../../ui/Segmented";
import type { SearchControls, SearchKind, SearchQuery } from "./types";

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
 */
export function CompassSearch({ search, compact }: { search: SearchControls; compact: boolean }) {
  const { t } = useTranslation("subscriptions");
  const reduced = useReducedMotion();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const query = parseSearchQuery(search.text, search.kind);
  const direct = query && "id" in query ? query : null;

  useEffect(() => {
    input.current?.focus();
  }, []);

  const submit = () => {
    if (query) search.onSubmit(query);
  };

  return (
    <motion.div
      ref={box}
      className="pw-dock-search"
      role="search"
      aria-label={t("browse.search")}
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : arcSpring.snappy}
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
          ref={input}
          type="search"
          value={search.text}
          aria-label={t("browse.search")}
          placeholder={search.kind === "artists" ? t("browse.searchArtists") : t("compass.searchWorks")}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => search.onText(e.target.value)}
          onKeyDown={(e) => {
            if (escapeKey(e)) search.onClose();
            else if (!isComposingKey(e) && keymapRegistry.matches("subscriptionSearch.submit", e.nativeEvent)) {
              e.preventDefault();
              submit();
            }
          }}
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
        <X size={14} strokeWidth={1.75} trigger="parent" />
      </button>
    </motion.div>
  );
}
