import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowDownToLine,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  FolderInput,
  Heart,
  LayoutGrid,
  Search,
  Sparkles,
  Trophy,
  Users,
  X,
} from "lucide-react";
import type { Artist } from "../../../src/bindings/Artist";
import type { RankingPeriod } from "../../../src/bindings/RankingPeriod";
import { CreateLibraryDialog, type CreatedLibrary } from "../../../src/library/CreateLibrary";
import type { SearchKind } from "../../../src/pixiv/Search";
import { Dock, type DockItem } from "../../../src/ui/Dock";
import { Menu, MenuLabel, MenuPopup, MenuSeparator } from "../../../src/ui/Menu";
import { Segmented } from "../../../src/ui/Segmented";
import { Switch } from "../../../src/ui/Switch";
import { WarnIcon } from "../../../src/ui/WarnIcon";
import { modalOpen } from "../../../src/ui/modal";
import { arcSpring } from "../../../src/ui/motion";
import { useReducedMotion } from "../../../src/ui/reducedMotion";
import { selectionBarPlacement } from "../../../src/wall/selectionBarPlacement";
import { protoPximgUrl } from "./artwork";
import { protoStore } from "./store";
import { ProtoLibraryChoices, useLibraryMeta } from "./Subbars";
import type { ProtoPlace } from "./types";
import type { SelectionModel } from "./workState";

export type CrowdedMode = false | "bar" | "stack" | "tray";

const PLACE_ITEMS: readonly { id: ProtoPlace; label: string; shortcut: string }[] = [
  { id: "following", label: "新作", shortcut: "Alt+1" },
  { id: "recommended", label: "推荐", shortcut: "Alt+2" },
  { id: "ranking", label: "榜单", shortcut: "Alt+3" },
  { id: "bookmarks", label: "我的收藏", shortcut: "Alt+4" },
  { id: "artists", label: "画师", shortcut: "Alt+5" },
];

const PERIOD_LABELS: Record<RankingPeriod, string> = {
  day: "日榜",
  week: "周榜",
  month: "月榜",
};

function placeIcon(id: ProtoPlace) {
  switch (id) {
    case "following":
      return <Sparkles size={18} strokeWidth={1.75} />;
    case "recommended":
      return <Compass size={18} strokeWidth={1.75} />;
    case "ranking":
      return <Trophy size={18} strokeWidth={1.75} />;
    case "bookmarks":
      return <Heart size={18} strokeWidth={1.75} />;
    case "artists":
      return <Users size={18} strokeWidth={1.75} />;
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function SubpillAutoControl({
  switchId,
  switchLabel,
  menuLabel,
  subscriptionId,
  libraryId,
  compact,
  onToggle,
  onPickLibrary,
  onRequestCreateLibrary,
}: {
  switchId: string;
  switchLabel: string;
  menuLabel: string;
  subscriptionId: string | null;
  libraryId: string | null;
  compact: boolean;
  onToggle: (on: boolean) => void;
  onPickLibrary: (subId: string, libId: string) => void;
  onRequestCreateLibrary: (subId: string) => void;
}) {
  const { name, label, offline } = useLibraryMeta(libraryId ?? "");
  const enabled = subscriptionId !== null;
  const triggerText = !enabled
    ? compact
      ? "自动"
      : switchLabel
    : compact
      ? name
      : offline
        ? label
        : `收进「${name}」`;

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className={`p737-subpill-btn${enabled ? " is-enabled" : ""}${enabled && offline ? " is-offline" : ""}`}
        aria-label={`${switchLabel}：${enabled ? label : "已关闭"}`}
      >
        {enabled && offline ? (
          <WarnIcon />
        ) : (
          <span className={`p737-auto-dot${enabled ? " is-on" : ""}`} aria-hidden="true" />
        )}
        <span className="p737-subpill-btn-text">{triggerText}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </Menu.Trigger>

      <MenuPopup side="top" align="end" sideOffset={10} width={280} label={menuLabel}>
        <div className="p737-auto-menu-row">
          <label htmlFor={switchId} className="p737-auto-menu-label">
            {switchLabel}
          </label>
          <Switch
            id={switchId}
            size="sm"
            checked={enabled}
            onCheckedChange={onToggle}
          />
        </div>

        {enabled && subscriptionId && (
          <>
            <MenuSeparator />
            <MenuLabel>自动收进哪个图库</MenuLabel>
            <ProtoLibraryChoices
              currentLibraryId={libraryId}
              onPick={(libId) => onPickLibrary(subscriptionId, libId)}
              onCreate={() => onRequestCreateLibrary(subscriptionId)}
            />
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}

function ArtistQuickTray({
  safe,
  currentArtist,
  onSelectArtist,
  onOpenDirectory,
  onClose,
}: {
  safe: boolean;
  currentArtist: Artist | null;
  onSelectArtist: (next: Artist) => void;
  onOpenDirectory: () => void;
  onClose: () => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const [filter, setFilter] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const works = [...snap.works.values()];
    const artistSubs = snap.subscriptions.filter((s) => s.target.kind === "pixivArtist");
    const list: { artist: Artist; avatarUrl: string | null; count: number; hasError: boolean; unread: boolean }[] = [];

    for (const sub of artistSubs) {
      if (sub.target.kind !== "pixivArtist") continue;
      const uid = sub.target.userId;
      const state = snap.artists.get(uid);
      const name = state?.name ?? sub.name;
      if (query && !name.toLowerCase().includes(query) && !uid.toLowerCase().includes(query)) continue;
      const visibleWorks = works.filter((w) => w.artistId === uid && !(safe && w.explicit));
      const unread = visibleWorks.some((w) => Object.keys(w.collectedByLibrary).length === 0);
      list.push({
        artist: { userId: uid, name },
        avatarUrl: state?.avatarUrl ?? null,
        count: visibleWorks.length,
        hasError: Boolean(sub.lastError),
        unread,
      });
    }

    if (currentArtist && !list.some((item) => item.artist.userId === currentArtist.userId)) {
      const state = snap.artists.get(currentArtist.userId);
      const name = state?.name ?? currentArtist.name;
      if (!query || name.toLowerCase().includes(query) || currentArtist.userId.toLowerCase().includes(query)) {
        const visibleWorks = works.filter((w) => w.artistId === currentArtist.userId && !(safe && w.explicit));
        list.unshift({
          artist: { userId: currentArtist.userId, name },
          avatarUrl: state?.avatarUrl ?? null,
          count: visibleWorks.length,
          hasError: false,
          unread: visibleWorks.some((w) => Object.keys(w.collectedByLibrary).length === 0),
        });
      }
    }

    return list;
  }, [snap.subscriptions, snap.artists, snap.works, filter, safe, currentArtist]);

  return (
    <motion.section
      className="p737-artist-tray"
      role="dialog"
      aria-label="快速切换画师"
      initial={reduced ? false : { opacity: 0, y: 10, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.12 } }}
      transition={reduced ? { duration: 0 } : { opacity: { duration: 0.14 }, default: arcSpring.snappy }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="p737-tray-head">
        <Search size={14} className="p737-tray-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          className="p737-tray-filter"
          value={filter}
          placeholder="筛选画师"
          aria-label="筛选画师"
          onChange={(e) => setFilter(e.target.value)}
        />
        {filter && (
          <button
            type="button"
            className="k-icon-btn is-sm"
            aria-label="清空筛选"
            onClick={() => {
              setFilter("");
              inputRef.current?.focus();
            }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="p737-tray-empty k-description">没有匹配的已订阅画师</div>
      ) : (
        <ul className="p737-tray-list" aria-label="画师速切列表">
          {items.map((item) => {
            const active = currentArtist?.userId === item.artist.userId;
            const avatarSrc = item.avatarUrl ? protoPximgUrl(item.avatarUrl) : null;
            return (
              <li key={item.artist.userId}>
                <button
                  type="button"
                  className={`p737-tray-row${active ? " is-active" : ""}`}
                  aria-current={active ? "true" : undefined}
                  onClick={() => {
                    onSelectArtist(item.artist);
                    onClose();
                  }}
                >
                  <span className="p737-tray-avatar" aria-hidden="true">
                    {avatarSrc ? <img src={avatarSrc} alt="" draggable={false} /> : item.artist.name.slice(0, 1)}
                  </span>
                  <span className="p737-tray-name">{item.artist.name}</span>
                  <span className="p737-tray-meta">
                    {item.hasError ? (
                      <WarnIcon />
                    ) : (
                      <>
                        {item.count > 0 ? `${item.count} 件` : "暂无新作"}
                        {item.unread && <span className="p737-tray-unread" aria-label="有未收新作" />}
                      </>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="p737-tray-foot">
        <button
          type="button"
          className="p737-tray-dir-btn"
          onClick={() => {
            onOpenDirectory();
            onClose();
          }}
        >
          <LayoutGrid size={14} aria-hidden="true" />
          <span className="k-label">打开完整名录网格</span>
        </button>
      </div>
    </motion.section>
  );
}

function CompassSearchPill({
  text,
  kind,
  filtering,
  onText,
  onKind,
  onSubmit,
  onClose,
}: {
  text: string;
  kind: SearchKind;
  filtering: boolean;
  onText: (next: string) => void;
  onKind: (next: SearchKind) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <motion.div
      className="p737-compass-search"
      role="search"
      aria-label={filtering ? "筛选已订阅画师" : "搜索 pixiv 作品与画师"}
      initial={reduced ? false : { opacity: 0, y: 12, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 8, scale: 0.96 }}
      transition={reduced ? { duration: 0 } : arcSpring.morph}
    >
      {!filtering && (
        <Segmented<SearchKind>
          label="搜索类别"
          value={kind}
          onChange={onKind}
          options={[
            { value: "works", label: "作品" },
            { value: "artists", label: "画师" },
          ]}
        />
      )}

      <div className="p737-compass-search-well">
        <Search size={15} className="p737-tray-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          className="p737-compass-search-input"
          value={text}
          placeholder={filtering ? "筛选已订阅画师" : kind === "artists" ? "搜索 pixiv 画师" : "搜索 pixiv 作品"}
          aria-label={filtering ? "筛选已订阅画师" : "搜索关键词"}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !filtering && text.trim()) {
              e.preventDefault();
              onSubmit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        />
      </div>

      {!filtering && (
        <button
          type="button"
          className="k-btn is-sm is-primary"
          disabled={!text.trim()}
          onClick={onSubmit}
        >
          <span className="k-label">搜索</span>
        </button>
      )}

      <button
        type="button"
        className="k-icon-btn is-sm"
        aria-label="关闭搜索"
        onClick={onClose}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </motion.div>
  );
}

export function CompassDock({
  place,
  onPlace,
  period,
  onPeriod,
  visibility,
  onVisibility,
  onlyUncollected,
  onOnlyUncollected,
  artist,
  artistKind,
  onArtistKind,
  onSelectArtist,
  onBackToArtists,
  safe,
  searching,
  searchText,
  searchKind,
  onOpenSearch,
  onSearchText,
  onSearchKind,
  onSubmitSearch,
  onCloseSearch,
  selection,
  onClearSelection,
  wallEl,
  onCrowdedChange,
}: {
  place: ProtoPlace;
  onPlace: (next: ProtoPlace) => void;
  period: RankingPeriod;
  onPeriod: (next: RankingPeriod) => void;
  visibility: "public" | "private";
  onVisibility: (next: "public" | "private") => void;
  onlyUncollected: boolean;
  onOnlyUncollected: (next: boolean) => void;
  artist: Artist | null;
  artistKind: "illust" | "manga";
  onArtistKind: (next: "illust" | "manga") => void;
  onSelectArtist: (next: Artist) => void;
  onBackToArtists: () => void;
  safe: boolean;
  searching: boolean;
  searchText: string;
  searchKind: SearchKind;
  onOpenSearch: () => void;
  onSearchText: (next: string) => void;
  onSearchKind: (next: SearchKind) => void;
  onSubmitSearch: () => void;
  onCloseSearch: () => void;
  selection: SelectionModel;
  onClearSelection: () => void;
  wallEl: HTMLElement | null;
  onCrowdedChange: (crowded: CrowdedMode) => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const placedRef = useRef(false);
  const [wallWidth, setWallWidth] = useState(0);
  const [dockWidth, setDockWidth] = useState(0);
  const [artistTrayOpen, setArtistTrayOpen] = useState(false);
  const [creatingForSub, setCreatingForSub] = useState<string | null>(null);

  const isSelection = selection.mode === "multiWorks" || selection.mode === "multiPages";
  const filteringArtists = place === "artists" && artist === null;

  const upperKind: "none" | "subpill" | "tray" = isSelection || searching
    ? "none"
    : artistTrayOpen
      ? "tray"
      : place === "ranking" || place === "bookmarks" || place === "artists"
        ? "subpill"
        : "none";

  useLayoutEffect(() => {
    const el = wallEl ?? rootRef.current?.parentElement ?? null;
    if (!el) return;
    const measure = () => {
      const next = el.clientWidth;
      if (next > 0) setWallWidth(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [wallEl]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setDockWidth(el.offsetWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isSelection, searching, upperKind, place, artist?.userId]);

  const ready = wallWidth > 0 && dockWidth > 0;
  useEffect(() => {
    if (ready) placedRef.current = true;
  }, [ready]);

  const compact = wallWidth > 0 && wallWidth < 560;
  const cornerLeft = Math.max(0, wallWidth - 76);
  const { left, hideCorner } = selectionBarPlacement({
    wallWidth,
    barWidth: dockWidth,
    cornerLeft,
    gap: 10,
    margin: 12,
  });

  useEffect(() => {
    if (!ready || !hideCorner) {
      onCrowdedChange(false);
      return;
    }
    if (upperKind === "tray") onCrowdedChange("tray");
    else if (upperKind === "subpill") onCrowdedChange("stack");
    else onCrowdedChange("bar");
  }, [ready, hideCorner, upperKind, onCrowdedChange]);

  // 点击浮岛外部时收起画师托盘，或关闭空白搜索框
  useEffect(() => {
    if (!artistTrayOpen && !(searching && !searchText.trim())) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || rootRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest(".k-popup, .k-dialog, .k-backdrop")) return;
      if (artistTrayOpen) setArtistTrayOpen(false);
      if (searching && !searchText.trim()) onCloseSearch();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [artistTrayOpen, searching, searchText, onCloseSearch]);

  // 键盘快捷键：Ctrl+F / 搜索，Alt+1..5 切换去处，Esc 逐级收起
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || modalOpen()) return;
      if (isEditableTarget(e.target)) return;

      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setArtistTrayOpen(false);
        onOpenSearch();
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === "/") {
        e.preventDefault();
        setArtistTrayOpen(false);
        onOpenSearch();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const idx = Number(e.key) - 1;
        const next = PLACE_ITEMS[idx];
        if (next) {
          e.preventDefault();
          setArtistTrayOpen(false);
          onPlace(next.id);
          return;
        }
      }
      if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        if (artistTrayOpen) {
          e.preventDefault();
          setArtistTrayOpen(false);
        } else if (searching) {
          e.preventDefault();
          onCloseSearch();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [artistTrayOpen, searching, onOpenSearch, onCloseSearch, onPlace]);

  const rankingSub = snap.subscriptions.find(
    (s) => s.target.kind === "pixivRanking" && s.target.period === period && !s.target.explicit,
  );
  const bookmarksSub = snap.subscriptions.find((s) => s.target.kind === "pixivBookmarks");
  const artistSubCount = snap.subscriptions.filter((s) => s.target.kind === "pixivArtist").length;

  const currentReadout = useMemo(() => {
    if (place === "following") return "新作";
    if (place === "recommended") return "推荐";
    if (place === "ranking") return PERIOD_LABELS[period];
    if (place === "bookmarks") return visibility === "public" ? "公开收藏" : "非公开收藏";
    return artist ? artist.name : "画师";
  }, [place, period, visibility, artist]);

  const navItems: DockItem[] = [
    ...PLACE_ITEMS.map((item) => ({
      id: item.id,
      label: item.label,
      shortcut: item.shortcut,
      icon: placeIcon(item.id),
      note:
        item.id === "artists"
          ? artistTrayOpen
            ? "点击收起画师速切"
            : "再点或按 ↑ 速切画师"
          : undefined,
    })),
    "sep",
    {
      id: "search",
      label: filteringArtists ? "筛选画师" : "搜索",
      shortcut: "Ctrl+F",
      icon: <Search size={18} strokeWidth={1.75} />,
    },
  ];

  const handleNavSelect = (id: string) => {
    if (id === "search") {
      setArtistTrayOpen(false);
      onOpenSearch();
      return;
    }
    const next = id as ProtoPlace;
    if (next === "artists" && place === "artists") {
      setArtistTrayOpen((o) => !o);
      return;
    }
    setArtistTrayOpen(false);
    onPlace(next);
  };

  const isPagesSelection = selection.mode === "multiPages";
  const selectionCount = isPagesSelection
    ? selection.pageIndices.length
    : selection.mode === "multiWorks"
      ? selection.works.length
      : 0;

  const selectionItems: DockItem[] = isPagesSelection
    ? [
        {
          id: "collect-pages",
          label: `收进选中的 ${selectionCount} 页`,
          tone: "primary",
          icon: <ArrowDownToLine size={18} strokeWidth={1.75} />,
        },
        {
          id: "elsewhere-pages",
          label: "收到别处…",
          icon: <FolderInput size={18} strokeWidth={1.75} />,
        },
        "sep",
        { id: "clear", label: "取消选择", icon: <X size={18} strokeWidth={1.75} /> },
      ]
    : [
        {
          id: "favorite",
          label: "收藏",
          tone: "primary",
          note: "在 pixiv 收藏并收进图库",
          icon: <Heart size={18} strokeWidth={1.75} />,
        },
        {
          id: "collect",
          label: "收进图库",
          icon: <ArrowDownToLine size={18} strokeWidth={1.75} />,
        },
        {
          id: "elsewhere",
          label: "收到别处…",
          icon: <FolderInput size={18} strokeWidth={1.75} />,
        },
        "sep",
        { id: "clear", label: "取消选择", icon: <X size={18} strokeWidth={1.75} /> },
      ];

  const handleSelectionAction = (id: string) => {
    if (id === "clear") {
      onClearSelection();
      return;
    }
    if (selection.mode === "multiPages") {
      const itemsList = [{ workId: selection.work.id, pages: selection.pageIndices }];
      if (id === "collect-pages") void protoStore.startBatch(itemsList, "collectPages");
      else if (id === "elsewhere-pages") void protoStore.startBatch(itemsList, "collectPages", true);
      return;
    }
    if (selection.mode === "multiWorks") {
      const itemsList = selection.works.map((w) => ({ workId: w.id, pages: null }));
      if (id === "favorite") void protoStore.startBatch(itemsList, "favorite");
      else if (id === "collect") void protoStore.startBatch(itemsList, "collect");
      else if (id === "elsewhere") void protoStore.startBatch(itemsList, "collect", true);
    }
  };

  const maxStageWidthStyle = wallWidth > 0
    ? ({ "--p737-stage-max": `${Math.max(240, wallWidth - 24)}px` } as CSSProperties)
    : undefined;

  return (
    <>
      <motion.div
        ref={rootRef}
        className="p737-compass-float"
        data-has-subpill={upperKind === "subpill" || undefined}
        data-tray-open={upperKind === "tray" || undefined}
        style={maxStageWidthStyle}
        initial={false}
        animate={{ opacity: ready ? 1 : 0, y: 0, x: left }}
        exit={{ opacity: 0, y: reduced ? 0 : 20 }}
        transition={reduced || !placedRef.current ? { duration: 0 } : arcSpring.morph}
      >
        <AnimatePresence mode="popLayout">
          {!isSelection && !searching && upperKind === "tray" && (
            <ArtistQuickTray
              key="artist-tray"
              safe={safe}
              currentArtist={artist}
              onSelectArtist={(next) => {
                onSelectArtist(next);
                setArtistTrayOpen(false);
              }}
              onOpenDirectory={() => {
                onBackToArtists();
                setArtistTrayOpen(false);
              }}
              onClose={() => setArtistTrayOpen(false)}
            />
          )}

          {!isSelection && !searching && upperKind === "subpill" && (
            <motion.div
              key={`subpill-${place}-${artist ? "single" : "dir"}`}
              className="p737-subpill"
              role="region"
              aria-label="当前视图选项"
              initial={reduced ? false : { opacity: 0, y: 8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.12 } }}
              transition={reduced ? { duration: 0 } : { opacity: { duration: 0.14 }, default: arcSpring.snappy }}
            >
              {place === "ranking" && (
                <>
                  <Segmented<RankingPeriod>
                    label="榜单"
                    value={period}
                    onChange={onPeriod}
                    options={[
                      { value: "day", label: compact ? "日" : "日榜" },
                      { value: "week", label: compact ? "周" : "周榜" },
                      { value: "month", label: compact ? "月" : "月榜" },
                    ]}
                  />
                  <span className="p737-subpill-sep" aria-hidden="true" />
                  <SubpillAutoControl
                    switchId="p737-ranking-auto"
                    switchLabel="自动收图"
                    menuLabel="榜单自动收图"
                    subscriptionId={rankingSub?.id ?? null}
                    libraryId={rankingSub?.libraryId ?? null}
                    compact={compact}
                    onToggle={(on) => protoStore.toggleRankingSubscription(period, on)}
                    onPickLibrary={(subId, libId) => protoStore.setSubscriptionsLibrary([subId], libId)}
                    onRequestCreateLibrary={(subId) => setCreatingForSub(subId)}
                  />
                </>
              )}

              {place === "bookmarks" && (
                <>
                  <Segmented<"public" | "private">
                    label="收藏公开范围"
                    value={visibility}
                    onChange={onVisibility}
                    options={[
                      { value: "public", label: "公开" },
                      { value: "private", label: "非公开" },
                    ]}
                  />
                  <button
                    type="button"
                    className={`p737-subpill-btn${onlyUncollected ? " is-active" : ""}`}
                    aria-pressed={onlyUncollected}
                    onClick={() => onOnlyUncollected(!onlyUncollected)}
                  >
                    {onlyUncollected && <Check size={13} aria-hidden="true" />}
                    <span className="p737-subpill-btn-text">{compact ? "未收" : "仅看未收"}</span>
                  </button>
                  <span className="p737-subpill-sep" aria-hidden="true" />
                  <SubpillAutoControl
                    switchId="p737-bookmarks-auto"
                    switchLabel="自动同步"
                    menuLabel="收藏自动同步"
                    subscriptionId={bookmarksSub?.id ?? null}
                    libraryId={bookmarksSub?.libraryId ?? null}
                    compact={compact}
                    onToggle={(on) => protoStore.toggleBookmarksSubscription(on)}
                    onPickLibrary={(subId, libId) => protoStore.setSubscriptionsLibrary([subId], libId)}
                    onRequestCreateLibrary={(subId) => setCreatingForSub(subId)}
                  />
                </>
              )}

              {place === "artists" && artist && (
                <>
                  <button
                    type="button"
                    className={`p737-subpill-btn${artistTrayOpen ? " is-active" : ""}`}
                    aria-expanded={artistTrayOpen}
                    onClick={() => setArtistTrayOpen((o) => !o)}
                  >
                    <span className="p737-subpill-btn-text p737-artist-pill-name">{artist.name}</span>
                    <ChevronUp size={13} aria-hidden="true" />
                  </button>
                  <Segmented<"illust" | "manga">
                    label="作品类型"
                    value={artistKind}
                    onChange={onArtistKind}
                    options={[
                      { value: "illust", label: "插画" },
                      { value: "manga", label: "漫画" },
                    ]}
                  />
                  <button
                    type="button"
                    className="p737-subpill-btn"
                    aria-label="打开完整画师名录"
                    onClick={onBackToArtists}
                  >
                    <LayoutGrid size={13} aria-hidden="true" />
                    {!compact && <span className="p737-subpill-btn-text">名录</span>}
                  </button>
                </>
              )}

              {place === "artists" && !artist && (
                <>
                  <button
                    type="button"
                    className={`p737-subpill-btn${artistTrayOpen ? " is-active" : ""}`}
                    aria-expanded={artistTrayOpen}
                    onClick={() => setArtistTrayOpen((o) => !o)}
                  >
                    <span className="p737-subpill-btn-text">速切画师</span>
                    <ChevronUp size={13} aria-hidden="true" />
                  </button>
                  <span className="p737-subpill-sep" aria-hidden="true" />
                  <span className="p737-subpill-stat">{artistSubCount} 位画师</span>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {isSelection ? (
          <Dock
            label="批量操作"
            items={selectionItems}
            onSelect={handleSelectionAction}
            className={compact ? "is-compact" : ""}
            readout={
              <b>
                {isPagesSelection
                  ? compact
                    ? `${selectionCount} 页`
                    : `已选 ${selectionCount} 页`
                  : compact
                    ? `${selectionCount} 件`
                    : `已选 ${selectionCount} 件`}
              </b>
            }
          />
        ) : searching ? (
          <CompassSearchPill
            text={searchText}
            kind={searchKind}
            filtering={filteringArtists}
            onText={onSearchText}
            onKind={onSearchKind}
            onSubmit={onSubmitSearch}
            onClose={onCloseSearch}
          />
        ) : (
          <div
            onKeyDownCapture={(e) => {
              if (e.key === "ArrowUp") {
                const cell = document.activeElement?.closest('[data-dock-id="artists"]');
                if (cell) {
                  e.preventDefault();
                  e.stopPropagation();
                  setArtistTrayOpen(true);
                }
              }
            }}
          >
            <Dock
              label="订阅导航"
              value={place}
              items={navItems}
              onSelect={handleNavSelect}
              className={compact ? "is-compact" : ""}
              readout={compact ? undefined : currentReadout}
            />
          </div>
        )}
      </motion.div>

      {creatingForSub && (
        <CreateLibraryDialog
          opens
          onClose={() => setCreatingForSub(null)}
          onCreated={(created: CreatedLibrary) => {
            const subId = creatingForSub;
            setCreatingForSub(null);
            protoStore.setSubscriptionsLibrary([subId], created.id, created.name);
          }}
        />
      )}
    </>
  );
}
