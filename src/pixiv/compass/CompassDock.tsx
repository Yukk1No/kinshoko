import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
  type RefObject,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import { Compass, Heart, Search as SearchIcon, Sparkles, Trophy, Users } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { escapeKey } from "../../keymap/escape";
import { selectionBarPlacement } from "../../wall/selectionBarPlacement";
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
 * 罗盘与右下角账号浮岛的避让（#959）：账号浮岛的位置按 DOM 实测，不写死宽度。巡航或多选 / 搜索那一排
 * 水平碰到它时整排上抬；速切托盘展开时账号浮岛自己淡出（样式表按 `[data-mode="artistTray"]` 处理）。
 */
function useAccountAvoidance(root: RefObject<HTMLDivElement | null>, mode: CompassMode, compact: boolean) {
  const [lift, setLift] = useState(0);
  useLayoutEffect(() => {
    const own = root.current;
    const main = own?.closest(".pw-main") as HTMLElement | null;
    if (!own || !main) return;
    const measure = () => {
      if (mode === "artistTray") {
        setLift(0);
        return;
      }
      const account = main.querySelector<HTMLElement>(".pw-account");
      if (!account || account.hasAttribute("data-away")) {
        setLift(0);
        return;
      }
      const mainBox = main.getBoundingClientRect();
      const accountBox = account.getBoundingClientRect();
      const content = [...own.children] as HTMLElement[];
      const width = Math.max(
        0,
        ...content.filter((el) => !el.classList.contains("pw-dock-tray")).map((el) => el.offsetWidth),
      );
      if (!mainBox.width || !width) return;
      const wallWidth = mainBox.width;
      const centred = (wallWidth - width) / 2;
      const cornerLeft = accountBox.left - mainBox.left;
      const placed = selectionBarPlacement({ wallWidth, barWidth: width, cornerLeft });
      const overlap = placed.hideCorner || Math.abs(placed.left - centred) > 0.5;
      // 账号圆钮是 bottom 20 + 高 40，再隔 12；紧凑罗盘自己的底边是 12。
      const base = compact ? 12 : 20;
      setLift(overlap ? Math.max(0, 20 + account.offsetHeight + 12 - base) : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    observer.observe(own);
    for (const el of own.children) observer.observe(el);
    const account = main.querySelector<HTMLElement>(".pw-account");
    if (account) observer.observe(account);
    return () => observer.disconnect();
  }, [root, mode, compact]);
  return lift;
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
  viewerOpen = false,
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
  /** 有墙开着查看器：订阅搜索快捷键交给查看器。 */
  viewerOpen?: boolean;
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
  // 页面量高度用的 ref 只在换了 ref 时重挂，不随每次渲染卸下又挂上。
  const setRoot = useCallback(
    (el: HTMLDivElement | null) => {
      root.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  const [trayOpen, setTrayOpen] = useState(false);
  const mode = compassMode({ selection, searching: search.open, trayOpen: trayOpen && place === "artists" });
  const box = useHostBox(root, host, mode === "artistTray");
  const compact = box.width > 0 && box.width < 400;
  const lift = useAccountAvoidance(root, mode, compact);

  // 换了去处、进了多选或搜索，托盘就收起，回来时不再自己弹出。
  const leaveTray = place !== "artists" || mode === "selection" || mode === "search";
  useEffect(() => {
    if (leaveTray) setTrayOpen(false);
  }, [leaveTray]);

  usePageKeymap(SEARCH_OPEN_KEYS, () => search.onOpen(), {
    disabled: mode === "selection",
    when: () => !viewerOpen && noOverlayOpen(),
  });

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

  // 读数只写去处名：榜单周期、公开范围、画师名已在胶囊里，不写两遍。
  const placeLabel = (id: CompassPlace) => t(`browse.${id}`);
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
  const style =
    box.room !== null || lift > 0
      ? ({
          ...(box.room !== null ? { "--pw-dock-room": `${box.room}px` } : {}),
          ...(lift > 0 ? { "--pw-dock-lift": `${lift}px` } : {}),
        } as CSSProperties)
      : undefined;
  const fade = reduced ? { duration: 0 } : arcSpring.snappy;

  return (
    <div
      ref={setRoot}
      className="pw-dock"
      data-mode={mode}
      data-compact={compact || undefined}
      data-pill={pill || undefined}
      data-lift={lift > 0 || undefined}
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
            // 只按去处换胶囊：在画师页里换画师时开托盘的按钮还是同一个，焦点能回到它上面。
            key={`pill-${place}`}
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
            readout={compact ? undefined : placeLabel(place)}
          />
        )}
      </div>
    </div>
  );
}
