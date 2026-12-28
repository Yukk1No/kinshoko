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
import { AnimatePresence } from "motion/react";
import { Popover } from "@base-ui/react/popover";
import { ArrowLeft, Clock, Compass, Heart, Search as SearchIcon, Trophy, Users } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { escapeKey } from "../../keymap/escape";
import { noOverlayOpen } from "../../keymap/overlay";
import { usePageKeymap } from "../../keymap/usePageKeymap";
import { Dock, type DockItem } from "../../ui/Dock";
import { AnchoredMenu, MenuSeparator } from "../../ui/Menu";
import { WarnIcon } from "../../ui/WarnIcon";
import { DensityIsland } from "../../wall/DensityIsland";
import { ArtistQuickTray } from "./ArtistQuickTray";
import { CompassSearch } from "./CompassSearch";
import {
  artistBack,
  AutoCollectItems,
  AutoCollectLibraryPicker,
  BookmarkOptionItems,
  RankingOptionItems,
} from "./CompassTop";
import { TaggingActivity } from "../../tagging/TaggingActivity";
import { useTaggingButtonShown } from "../../tagging/TaggingFeedbackProvider";
import { usePixivInspectorContext } from "../PixivInspector";
import { cornerFit, usePanelOverlap } from "./densityTier";
import { SelectionDock } from "./SelectionDock";
import { useHostBox } from "./useHostBox";
import type {
  ArtistControls,
  BookmarkControls,
  CompassAccount,
  CompassDensity,
  CompassMode,
  CompassPlace,
  CompassSelection,
  RankingControls,
  SearchControls,
} from "./types";

export const PLACES: readonly CompassPlace[] = ["following", "recommended", "ranking", "bookmarks", "artists"];
const SEARCH_OPEN_KEYS = ["subscriptionSearch.open"] as const;
const ICON = { size: 18, strokeWidth: 1.75, trigger: "parent" } as const;
/** Dock 上各去处的图标；这一处读完了一件也没有时，空状态用同一个图标。 */
export const PLACE_ICON = {
  following: Clock,
  recommended: Compass,
  ranking: Trophy,
  bookmarks: Heart,
  artists: Users,
};
/** 再点当前去处弹出菜单的去处；画师去处再点是速切托盘。 */
const PLACE_MENU = new Set<CompassPlace>(["ranking", "bookmarks"]);
/**
 * 量到之前按巡航的宽度算：宽档 7 × 40 + 7 × 2 + 11 + 16；看一位画师时前面多一格返回与一条分隔线，8 × 40 + 9 × 2 +
 * 2 × 11 + 16；紧凑档 7 × 32 + 7 + 8，紧凑时没有返回格。
 */
const NOMINAL_WIDTH = { wide: 321, back: 376, compact: 239 };

/** 罗盘 Dock 现在的样子：多选先于搜索，搜索先于速切托盘，都没有时是巡航（五个去处、搜索与账号）。 */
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

/** Dock 那一排实际多宽（巡航、搜索条或多选）；还没排版时为 0。 */
function useBarWidth(root: RefObject<HTMLDivElement | null>, mode: CompassMode, compact: boolean, back: boolean) {
  const [width, setWidth] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies(mode): 换样子时那一排的子元素换了，重新挂观察
  // biome-ignore lint/correctness/useExhaustiveDependencies(compact): 紧凑与否改了格宽，重新量
  // biome-ignore lint/correctness/useExhaustiveDependencies(back): 多了或少了返回格，重新量
  useLayoutEffect(() => {
    const bar = root.current?.querySelector<HTMLElement>(".pw-dock-bar");
    if (!bar) return;
    const measure = () => setWidth(Math.max(0, ...[...bar.children].map((el) => (el as HTMLElement).offsetWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    for (const el of bar.children) observer.observe(el);
    return () => observer.disconnect();
  }, [root, mode, compact, back]);
  return width;
}

/**
 * 订阅页底部的罗盘 Dock（#958，订阅页补充件 §5）：一排单行，五个去处 | 搜索、pixiv 账号；没有读数，也不在上方带胶囊
 * （榜单与收藏的选项、画师名在左上的岛里）。再点当前去处：榜单、我的收藏弹出它的选项菜单，画师拉出速切托盘。
 * 多选时整条换成批量动作，搜索时换成凹槽搜索条。
 *
 * Dock 永远在主区底部居中，不左移、不上抬。右下角的图片大小浮岛按 `densityTier` 让位：放得下展开，
 * 放不下收成圆钮，再放不下就藏起，改在账号面板里调。主区窄于 400 px 时 Dock 收成紧凑样子（格 32）。
 * 打标圆钮（#175）排在图片大小左边一起让位（`cornerFit`），连它也放不下时升到 Dock 上方；详情面板浮起时那一组让开它。
 */
export function CompassDock({
  place,
  onPlace,
  ranking,
  bookmarks,
  artists,
  search,
  selection,
  results = false,
  account = null,
  density = null,
  viewerOpen = false,
  leaving = false,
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
  /** 正在看搜索结果：点任何去处（包括当前的）都回到那个去处，不弹菜单或托盘。 */
  results?: boolean;
  /** 登录着时的 pixiv 账号格；不给时 Dock 没有这一格。 */
  account?: CompassAccount | null;
  /** 右下角的图片大小；不给时不放浮岛。 */
  density?: CompassDensity | null;
  /** 有墙开着查看器：订阅搜索快捷键交给查看器，图片大小浮岛让开。 */
  viewerOpen?: boolean;
  leaving?: boolean;
  /** 量宽高的主区；不传时量父元素。 */
  host?: HTMLElement | null;
  ref?: Ref<HTMLDivElement>;
  /** 托盘算“几天前”用的当前时间；测试用。 */
  now?: number;
}) {
  const { t } = useTranslation("subscriptions");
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
  /** 再点当前去处弹出的选项菜单（榜单、我的收藏）。 */
  const [placeMenu, setPlaceMenu] = useState<CompassPlace | null>(null);
  /** 从选项菜单里点了“改收进的库”：同一格上接着弹出图库名单。 */
  const [libraryMenu, setLibraryMenu] = useState<CompassPlace | null>(null);
  /** 菜单正让位给图库名单：这一次收起不把焦点交回那一格。 */
  const handing = useRef(false);
  const [accountOpen, setAccountOpen] = useState(false);
  /** 按下的正是弹出菜单或账号面板的那一格：这一下点击只是收起，不再打开。记的是那一格的 id。 */
  const closingByPress = useRef<string | null>(null);
  /** 账号面板里的下拉开着。 */
  const holding = useRef(false);
  useEffect(() => {
    if (!accountOpen) holding.current = false;
  }, [accountOpen]);
  const [preview, setPreview] = useState<number | null>(null);
  /** 收成圆钮的图片大小正升在 Dock 上方：外框跟着长高，通知按它让位。 */
  const [rising, setRising] = useState(false);
  const mode = compassMode({ selection, searching: search.open, trayOpen: trayOpen && place === "artists" });
  const box = useHostBox(root, host, mode === "artistTray" || mode === "search");
  const compact = box.width > 0 && box.width < 400;
  /** 看一位画师时 Dock 最前面有一格“返回画师”；紧凑时没有（返回在左上的岛里）。 */
  const back = !results && !compact && place === "artists" && artists.current !== null;
  const barWidth = useBarWidth(root, mode, compact, back);
  const nominal = NOMINAL_WIDTH[compact ? "compact" : back ? "back" : "wide"];
  const inspector = usePixivInspectorContext();
  const overlap = usePanelOverlap(root, host, inspector?.panelFloating ? inspector.panelElement : null);
  const tagging = useTaggingButtonShown().shown;
  const fit =
    box.width > 0
      ? cornerFit({
          mainWidth: box.width,
          dockWidth: barWidth || nominal,
          rightBound: box.width - overlap,
          badge: tagging,
        })
      : { tier: "slider" as const, badge: tagging ? ("row" as const) : null };
  const tier = fit.tier;

  // 换了去处、进了多选或搜索，托盘与菜单就收起，回来时不再自己弹出。
  const leaveTray = place !== "artists" || mode === "selection" || mode === "search";
  useEffect(() => {
    if (leaveTray) setTrayOpen(false);
  }, [leaveTray]);
  if (placeMenu && (placeMenu !== place || mode !== "cruise")) setPlaceMenu(null);
  if (libraryMenu && (libraryMenu !== place || mode !== "cruise")) setLibraryMenu(null);
  if (accountOpen && (!account || mode !== "cruise" || viewerOpen)) setAccountOpen(false);

  const searchInput = useRef<HTMLInputElement>(null);
  usePageKeymap(
    SEARCH_OPEN_KEYS,
    () => {
      if (mode === "search") searchInput.current?.focus();
      else search.onOpen();
    },
    {
      disabled: leaving || mode === "selection",
      when: () => !viewerOpen && noOverlayOpen(),
    },
  );

  const cellButton = (id: string) => root.current?.querySelector<HTMLElement>(`[data-dock-id="${id}"] > .k-dock-item`);
  const refocus = (id: string) => requestAnimationFrame(() => cellButton(id)?.focus());

  const openTray = () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTrayOpen(true);
  };
  /** 收起托盘；`back` 时把焦点还给开它的按钮（不在了就给 Dock 上的“画师”）。 */
  const closeTray = (back: boolean) => {
    setTrayOpen(false);
    if (!back) return;
    requestAnimationFrame(() => {
      const target = opener.current?.isConnected ? opener.current : cellButton("artists");
      target?.focus();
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

  const openPlaceMenu = (id: CompassPlace) => {
    if (PLACE_MENU.has(id)) setPlaceMenu(id);
    else if (id === "artists") openTray();
  };

  const destination = artistBack(artists);
  const navItems: DockItem[] = [
    ...(back
      ? ([
          {
            id: "back",
            label: t(destination.label),
            icon: <ArrowLeft {...ICON} />,
          },
          "sep",
        ] as DockItem[])
      : []),
    ...PLACES.map((id) => {
      const Icon = PLACE_ICON[id];
      const pops = !results && id === place && PLACE_MENU.has(id);
      const tray = !results && id === place && id === "artists";
      return {
        id,
        label: t(`browse.${id}`),
        icon: <Icon {...ICON} />,
        ...(pops ? { popup: "menu" as const, expanded: placeMenu === id || libraryMenu === id } : {}),
        ...(tray ? { expanded: mode === "artistTray" } : {}),
      };
    }),
    "sep",
    {
      id: "search",
      label: t("browse.search"),
      shortcut: compact ? undefined : "Ctrl+F",
      icon: <SearchIcon {...ICON} />,
    },
    ...(account
      ? [
          {
            id: "account",
            label: t(account.expired ? "float.labelExpired" : "float.label", { name: account.name }),
            icon: <AccountGlyph account={account} />,
            note: account.expired ? t("float.expired") : undefined,
            popup: "dialog" as const,
            expanded: accountOpen,
          },
        ]
      : []),
  ];
  const onNav = (id: string) => {
    const closing = closingByPress.current === id;
    closingByPress.current = null;
    if (closing) return setLibraryMenu(null);
    if (id === "back") {
      closeTray(false);
      destination.go();
      if (!artists.onBackToSearch && !artists.onBackToLibrary) refocus("artists");
    } else if (id === "search") search.onOpen();
    else if (id === "account") setAccountOpen((open) => !open);
    else if (results) onPlace(id as CompassPlace);
    else if (id === "artists" && place === "artists") {
      if (mode === "artistTray") closeTray(false);
      else openTray();
    } else if (id === place) openPlaceMenu(place);
    else onPlace(id as CompassPlace);
  };

  const changeLibrary = () => {
    handing.current = true;
    const id = placeMenu;
    requestAnimationFrame(() => setLibraryMenu(id));
  };
  const menuAnchor = placeMenu ? cellButton(placeMenu) : null;
  const accountAnchor = accountOpen ? cellButton("account") : null;
  const style = box.room !== null ? ({ "--pw-dock-room": `${box.room}px` } as CSSProperties) : undefined;
  const shift = overlap > 0 ? ({ "--pw-corner-shift": `${overlap}px` } as CSSProperties) : undefined;
  const away = { "data-away": viewerOpen || undefined, "aria-hidden": viewerOpen || undefined, inert: viewerOpen };

  return (
    <>
      <div
        ref={setRoot}
        className="pw-dock"
        data-mode={mode}
        data-compact={compact || undefined}
        style={style}
        onKeyDown={(e) => {
          // 托盘开着时，焦点在 Dock 上按 Esc 也收起托盘。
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
        </AnimatePresence>
        <div
          className="pw-dock-bar"
          onPointerDownCapture={(e) => {
            const cell = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-dock-id]") : null;
            const owner = placeMenu ?? libraryMenu ?? (accountOpen ? "account" : null);
            closingByPress.current = owner !== null && cell?.dataset.dockId === owner ? owner : null;
          }}
          onKeyDownCapture={(e) => {
            // 在当前去处上按上键：榜单、我的收藏弹出选项，画师拉出托盘。
            if (e.key !== "ArrowUp" || mode !== "cruise" || results) return;
            if (!(e.target instanceof Element) || !e.target.closest(`[data-dock-id="${place}"]`)) return;
            if (!PLACE_MENU.has(place) && place !== "artists") return;
            e.preventDefault();
            e.stopPropagation();
            openPlaceMenu(place);
          }}
        >
          {mode === "selection" && selection ? (
            <SelectionDock selection={selection} compact={compact} />
          ) : mode === "search" ? (
            <CompassSearch
              search={search}
              compact={compact}
              room={box.room}
              inputRef={searchInput}
              onEscape={() => refocus("search")}
            />
          ) : (
            <Dock label={t("browse.tabs")} current value={place} items={navItems} onSelect={onNav} />
          )}
        </div>
      </div>
      {((density && tier !== "menu") || fit.badge === "row") && (
        <div
          className="pw-density"
          data-tier={tier}
          data-compact={compact || undefined}
          data-rising={rising || undefined}
          style={shift}
          {...away}
        >
          {fit.badge === "row" && (
            <span className="pw-tagging-slot">
              <TaggingActivity slot="subscriptions" />
            </span>
          )}
          {density && tier !== "menu" && (
            <DensityIsland
              value={density.value}
              preview={preview}
              onPreview={setPreview}
              onCommit={(v) => {
                setPreview(null);
                density.onCommit(v);
              }}
              // 左边是 Dock 或打标圆钮时滑条往上升，不盖住它们。
              rise={tier === "knob" || fit.badge === "row"}
              onRising={setRising}
            />
          )}
        </div>
      )}
      {fit.badge === "raised" && (
        <div className="pw-tagging" data-raised="" data-compact={compact || undefined} style={shift} {...away}>
          <TaggingActivity slot="subscriptions" />
        </div>
      )}
      {placeMenu && menuAnchor && (
        <AnchoredMenu
          anchor={menuAnchor}
          label={t(`browse.${placeMenu}`)}
          onClose={() => {
            setPlaceMenu(null);
            if (!handing.current) refocus(placeMenu);
            handing.current = false;
          }}
        >
          {placeMenu === "ranking" ? (
            <RankingMenu ranking={ranking} onChangeLibrary={changeLibrary} />
          ) : (
            <BookmarksMenu bookmarks={bookmarks} onChangeLibrary={changeLibrary} />
          )}
        </AnchoredMenu>
      )}
      {libraryMenu && (
        <AutoCollectLibraryPicker
          auto={(libraryMenu === "ranking" ? ranking : bookmarks).auto}
          actions={libraryMenu === "ranking" ? ranking : bookmarks}
          open
          anchor={cellButton(libraryMenu) ?? null}
          side="top"
          align="center"
          offset={10}
          onClose={(restore) => {
            setLibraryMenu(null);
            if (restore) cellButton(libraryMenu)?.focus();
          }}
        />
      )}
      {account && accountAnchor && (
        <Popover.Root
          open
          onOpenChange={(next, details) => {
            if (next || holding.current) return;
            setAccountOpen(false);
            if (details.reason !== "outside-press") refocus("account");
          }}
        >
          <Popover.Portal>
            <Popover.Positioner
              className="k-positioner"
              anchor={accountAnchor}
              side="top"
              align="end"
              sideOffset={10}
              collisionPadding={8}
            >
              <Popover.Popup
                className="k-popup pw-account-pop"
                aria-label={t("float.label", { name: account.name })}
                finalFocus={false}
              >
                {account.panel({
                  density: !!density && tier === "menu",
                  close: () => {
                    setAccountOpen(false);
                    refocus("account");
                  },
                  hold: (next) => {
                    holding.current = next;
                  },
                })}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
    </>
  );
}

/** 账号格里的头像：读不出时写名字的第一个字；登录失效时右上角挂警告角标（不只靠颜色）。 */
function AccountGlyph({ account }: { account: CompassAccount }) {
  const [failed, setFailed] = useState<string | null>(null);
  const showImage = account.avatar && failed !== account.avatar;
  return (
    <>
      <span className={`pw-dock-avatar${showImage ? "" : " is-initial"}`} aria-hidden="true">
        {showImage ? (
          <img src={account.avatar ?? undefined} alt="" draggable={false} onError={() => setFailed(account.avatar)} />
        ) : (
          (Array.from(account.name)[0] ?? "p")
        )}
      </span>
      {account.expired && (
        <span className="pw-warn-badge" aria-hidden="true">
          <WarnIcon size={10} />
        </span>
      )}
    </>
  );
}

/** 再点“榜单”：日榜、周榜、月榜与自动收图。 */
function RankingMenu({ ranking, onChangeLibrary }: { ranking: RankingControls; onChangeLibrary: () => void }) {
  const { t } = useTranslation("subscriptions");
  return (
    <>
      <RankingOptionItems ranking={ranking} />
      <MenuSeparator />
      <AutoCollectItems
        label={t("browse.autoRanking", { ranking: t(`browse.${ranking.period}`) })}
        auto={ranking.auto}
        actions={ranking}
        onChangeLibrary={onChangeLibrary}
      />
    </>
  );
}

/** 再点“我的收藏”：公开或非公开、仅看未收与同步收藏。 */
function BookmarksMenu({ bookmarks, onChangeLibrary }: { bookmarks: BookmarkControls; onChangeLibrary: () => void }) {
  const { t } = useTranslation("subscriptions");
  return (
    <>
      <BookmarkOptionItems bookmarks={bookmarks} />
      <MenuSeparator />
      <AutoCollectItems
        label={t("browse.syncBookmarks")}
        auto={bookmarks.auto}
        actions={bookmarks}
        onChangeLibrary={onChangeLibrary}
      />
    </>
  );
}
