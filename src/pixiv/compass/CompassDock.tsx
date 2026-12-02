import { useEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Compass, Heart, Search as SearchIcon, Sparkles, Trophy, Users } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { escapeKey } from "../../keymap/escape";
import { noOverlayOpen } from "../../keymap/overlay";
import { usePageKeymap } from "../../keymap/usePageKeymap";
import { Dock, type DockItem } from "../../ui/Dock";
import { arcSpring } from "../../ui/motion";
import { useReducedMotion } from "../../ui/reducedMotion";
import { ArtistQuickTray } from "./ArtistQuickTray";
import { ArtistsPill, BookmarksPill, RankingPill } from "./CompassPills";
import { CompassSearch } from "./CompassSearch";
import { SelectionDock } from "./SelectionDock";
import { useHostBox } from "./useHostBox";
import type {
  ArtistControls,
  BookmarkControls,
  CompassMode,
  CompassPlace,
  CompassSelection,
  RankingControls,
  SearchControls,
} from "./types";

export const PLACES: readonly CompassPlace[] = ["following", "recommended", "ranking", "bookmarks", "artists"];
const SEARCH_OPEN_KEYS = ["subscriptionSearch.open"] as const;
const ICON = { size: 18, strokeWidth: 1.75, trigger: "parent" } as const;
const PLACE_ICON = { following: Sparkles, recommended: Compass, ranking: Trophy, bookmarks: Heart, artists: Users };
const pillRest = { opacity: 0, y: 6 };

/** 罗盘 Dock 现在的样子：多选先于搜索，搜索先于速切托盘，都没有时是巡航（去处与伴生胶囊）。 */
export function compassMode({
  selection,
  searching,
  trayOpen,
}: {
  selection: CompassSelection | null;
  searching: boolean;
  trayOpen: boolean;
}): CompassMode {
  if (selection && selection.count > 0) return "selection";
  if (searching) return "search";
  return trayOpen ? "artistTray" : "cruise";
}

/**
 * 订阅页底部的罗盘 Dock（#958）：五个去处与搜索；榜单、我的收藏、画师三处在 Dock 上方带一条伴生胶囊；多选时整条换成
 * 批量动作；搜索时换成凹槽搜索条；画师去处可以上拉速切托盘。
 *
 * 它是页面底排的浮动件：放在主区（`host`，默认是父元素）里，左右留边、贴底；胶囊与托盘在 Dock 上方的正常排版里，
 * 换样子时根元素的 `offsetHeight` 真实变化，页面用 `ref` 量它给通知让位。主区窄于 400 px 时收成紧凑样子。
 */
export function CompassDock({
  place,
  onPlace,
  ranking,
  bookmarks,
  artists,
  search,
  selection,
  host,
  ref,
  now,
}: {
  place: CompassPlace;
  onPlace: (place: CompassPlace) => void;
  ranking: RankingControls;
  bookmarks: BookmarkControls;
  artists: ArtistControls;
  search: SearchControls;
  selection: CompassSelection | null;
  /** 量宽高的主区；不传时量父元素。 */
  host?: HTMLElement | null;
  ref?: Ref<HTMLDivElement>;
  /** 托盘算“几天前”用的当前时间；测试用。 */
  now?: number;
}) {
  const { t } = useTranslation("subscriptions");
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  const mode = compassMode({ selection, searching: search.open, trayOpen: trayOpen && place === "artists" });
  const box = useHostBox(root, host, mode === "artistTray");
  const compact = box.width > 0 && box.width < 400;

  // 换了去处、进了多选或搜索，托盘就收起，回来时不再自己弹出。
  const leaveTray = place !== "artists" || mode === "selection" || mode === "search";
  useEffect(() => {
    if (leaveTray) setTrayOpen(false);
  }, [leaveTray]);

  usePageKeymap(SEARCH_OPEN_KEYS, () => search.onOpen(), { disabled: mode === "selection", when: noOverlayOpen });

  const openTray = () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTrayOpen(true);
  };
  /** 收起托盘；`refocus` 时把焦点还给开它的按钮（不在了就给 Dock 上的“画师”）。 */
  const closeTray = (refocus: boolean) => {
    setTrayOpen(false);
    if (!refocus) return;
    requestAnimationFrame(() => {
      const back = opener.current?.isConnected
        ? opener.current
        : root.current?.querySelector<HTMLElement>('[data-dock-id="artists"] > .k-dock-item');
      back?.focus();
    });
  };

  // 点到 Dock 以外（菜单、对话框除外）时收起托盘，焦点留在点到的地方。
  useEffect(() => {
    if (mode !== "artistTray") return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target || root.current?.contains(target) || target.closest(".k-popup, [role='dialog']")) return;
      setTrayOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [mode]);

  const placeLabel = (id: CompassPlace) => t(`browse.${id}`);
  const readout =
    place === "ranking"
      ? t(`browse.${ranking.period}`)
      : place === "bookmarks"
        ? t(bookmarks.visibility === "public" ? "compass.publicBookmarks" : "compass.privateBookmarks")
        : placeLabel(place);
  const navItems: DockItem[] = [
    ...PLACES.map((id) => {
      const Icon = PLACE_ICON[id];
      return { id, label: placeLabel(id), icon: <Icon {...ICON} /> };
    }),
    "sep",
    {
      id: "search",
      label: t("browse.search"),
      shortcut: compact ? undefined : "Ctrl+F",
      icon: <SearchIcon {...ICON} />,
    },
  ];
  const onNav = (id: string) => {
    if (id === "search") search.onOpen();
    else if (id === "artists" && place === "artists") {
      if (mode === "artistTray") closeTray(false);
      else openTray();
    } else onPlace(id as CompassPlace);
  };

  const pill =
    (mode === "cruise" && (place === "ranking" || place === "bookmarks")) ||
    ((mode === "cruise" || mode === "artistTray") && place === "artists");
  const style = box.room > 0 ? ({ "--pw-dock-room": `${box.room}px` } as CSSProperties) : undefined;
  const fade = reduced ? { duration: 0 } : arcSpring.snappy;

  return (
    <div
      ref={(el) => {
        root.current = el;
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      }}
      className="pw-dock"
      data-mode={mode}
      data-compact={compact || undefined}
      data-pill={pill || undefined}
      style={style}
      onKeyDown={(e) => {
        // 托盘开着时，焦点在胶囊或 Dock 上按 Esc 也收起托盘。
        if (mode === "artistTray" && escapeKey(e)) closeTray(true);
      }}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {mode === "artistTray" && (
          <ArtistQuickTray
            key="tray"
            artists={artists.tray}
            current={artists.current}
            now={now}
            onPick={(artist) => {
              closeTray(true);
              artists.onPick(artist);
            }}
            onOpenDirectory={() => {
              closeTray(true);
              artists.onOpenDirectory();
            }}
            onClose={() => closeTray(true)}
          />
        )}
        {pill && (
          <motion.div
            key={`pill-${place}-${artists.current ? "one" : "all"}`}
            className="pw-dock-pill"
            role="group"
            aria-label={t("compass.options")}
            initial={reduced ? false : pillRest}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { ...pillRest, transition: fade }}
            transition={fade}
          >
            {place === "ranking" && <RankingPill ranking={ranking} compact={compact} />}
            {place === "bookmarks" && <BookmarksPill bookmarks={bookmarks} compact={compact} />}
            {place === "artists" && (
              <ArtistsPill
                artists={artists}
                compact={compact}
                trayOpen={mode === "artistTray"}
                onToggleTray={() => (mode === "artistTray" ? closeTray(true) : openTray())}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
      <div
        className="pw-dock-bar"
        onKeyDownCapture={(e) => {
          if (e.key !== "ArrowUp" || place !== "artists" || mode !== "cruise") return;
          if (!(e.target instanceof Element) || !e.target.closest('[data-dock-id="artists"]')) return;
          e.preventDefault();
          e.stopPropagation();
          openTray();
        }}
      >
        {mode === "selection" && selection ? (
          <SelectionDock selection={selection} compact={compact} />
        ) : mode === "search" ? (
          <CompassSearch search={search} compact={compact} />
        ) : (
          <Dock
            label={t("browse.tabs")}
            current
            value={place}
            items={navItems}
            onSelect={onNav}
            readout={compact ? undefined : readout}
          />
        )}
      </div>
    </div>
  );
}
