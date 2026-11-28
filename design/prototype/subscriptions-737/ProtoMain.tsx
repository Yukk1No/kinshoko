// #737 原型：订阅页换成共用图片墙的一种用法（规格见 #730）。一次性代码，不进正式程序。
// 墙、托盘、查看器、菜单、Dock、轻提示都是正式程序的组件；这里只换掉内容（pixiv 作品、详情、Dock 与菜单项）。
// 数据是假的（data.ts），不联网、不写 pixiv、不改图库。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ChevronDown,
  ExternalLink,
  FolderInput,
  Heart,
  HeartOff,
  Link2,
  LoaderCircle,
  Maximize2,
  MoreHorizontal,
  PanelRight,
  PanelRightClose,
  Search,
  Square,
  User,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import type { SubscriptionStatus } from "../../../src/bindings/SubscriptionStatus";
import { Wall, type BrowserCard, type WallHandle } from "../../../src/wall/Wall";
import { Viewer } from "../../../src/viewer/Viewer";
import { viewerDockItems } from "../../../src/viewer/ViewerParts";
import { Dock, type DockItem } from "../../../src/ui/Dock";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSeparator } from "../../../src/ui/Menu";
import { PageFrame, PageSubbar, PageSurface, PageTopbar } from "../../../src/ui/PageFrame";
import { Segmented } from "../../../src/ui/Segmented";
import { Tip } from "../../../src/ui/Tip";
import { useToast } from "../../../src/ui/Toast";
import { WinCtrls } from "../../../src/ui/WinCtrls";
import { InspectorEmpty } from "../../../src/workspace/InspectorEmpty";
import { useInspectorShortcut } from "../../../src/workspace/useInspectorShortcut";
import { noticeAnchor } from "../../../src/wall/noticeAnchor";
import { NOTICE_VARS } from "../../../src/wall/WallFloats";
import { SaveDestinationDialog } from "../../../src/library/SaveDestination";
import { DialogFooter, DialogShell } from "../../../src/ui/DialogShell";
import { Switch } from "../../../src/ui/Switch";
import { BacklogCards } from "../../../src/subscriptions/artistOptions";
import { AccountFloat } from "../../../src/pixiv/AccountFloat";
import { useSubscriptions } from "../../../src/pixiv/useSubscriptions";
import type { DensityControl } from "../../../src/pixiv/density";
import { works, STEP_MS, LIBRARIES, allIn, artistList, bookmarkSync, busy, rankingAuto, canCollect, changed, failing, findPage, missing, useVersion, type Artist, type Work } from "./data";
import "./proto.css";

type Place = "following" | "recommended" | "ranking" | "bookmarks" | "artists";
const PLACES: { value: Place; label: string }[] = [
  { value: "following", label: "新作" },
  { value: "recommended", label: "推荐" },
  { value: "ranking", label: "榜单" },
  { value: "bookmarks", label: "我的收藏" },
  { value: "artists", label: "画师" },
];
/** 收藏、收进图库默认收进的图库（正式程序里是上次亲手选的那个）。 */
const DEFAULT_LIBRARY = LIBRARIES[0];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const icon = (Icon: typeof Heart, size = 14) => <Icon size={size} />;

// ---------- 悬停中的卡片：卡片上的心形只在悬停时出现 ----------
let hovered: string | null = null;
const hoverListeners = new Set<() => void>();
if (typeof document !== "undefined") {
  document.addEventListener("pointerover", (e) => {
    const el = (e.target as Element).closest?.("[data-id], .pc-status");
    const id = el ? (el.getAttribute("data-id") ?? el.getAttribute("data-card")) : null;
    if (id === hovered) return;
    hovered = id;
    for (const l of hoverListeners) l();
  });
}
const useHovered = (id: string) =>
  useSyncExternalStore(
    (l) => {
      hoverListeners.add(l);
      return () => hoverListeners.delete(l);
    },
    () => hovered === id,
  );

// ---------- 动作（假的：只改内存里的状态，带一点延迟） ----------
// 规则（#737 报告的方案 C）：pixiv 收藏与收进图库是两件独立的事，各有各的状态。
// “收藏”= 缺哪样补哪样：没 pixiv 收藏就写上；还有没收进图库的页就收进去（动图只写 pixiv）。
// “收进图库”“只收这一页”“收到别处…”只收图，不写 pixiv；“取消 pixiv 收藏”只撤 pixiv，不动图库。
/** 一件作品做完的结果。pixiv、图库分开记，才能说清是哪一样没做成。 */
type Step = { pixiv?: "done" | "failed"; collect?: number | "failed"; skipped?: string; stop?: "limited" | "expired"; why?: string };
const begin = (w: Work) => {
  busy.add(w.id);
  changed();
};
const end = (w: Work) => {
  busy.delete(w.id);
  changed();
};
function gate(w: Work): Step | null {
  if (failing.expired) return { stop: "expired", why: "pixiv 登录已失效" };
  if (failing.on && failing.limited.has(w.id)) {
    failing.limited.delete(w.id);
    return { stop: "limited", why: "pixiv 说请求太多，要等一会儿" };
  }
  return null;
}
async function favoriteStep(w: Work, library = DEFAULT_LIBRARY): Promise<Step> {
  const needPixiv = !w.bookmarked;
  const need = canCollect(w) ? missing(w) : [];
  if (!needPixiv && !need.length) return { skipped: "之前已收藏" };
  const stop = gate(w);
  if (stop) return stop;
  begin(w);
  await wait(STEP_MS);
  const out: Step = {};
  if (needPixiv) {
    if (failing.on && failing.pixiv.has(w.id)) {
      failing.pixiv.delete(w.id); // 演示：只失败一次，重试就成
      out.pixiv = "failed";
      out.why = "网络连接中断";
    } else {
      w.bookmarked = true;
      out.pixiv = "done";
    }
  }
  if (need.length) {
    if (failing.on && failing.collect.has(w.id)) {
      failing.collect.delete(w.id);
      out.collect = "failed";
      out.why = "原图下载失败";
    } else {
      for (const k of need) w.got.add(k);
      w.collected ??= library;
      out.collect = need.length;
    }
  }
  end(w);
  return out;
}
async function collectStep(w: Work, library = DEFAULT_LIBRARY, pages?: number[], again = false): Promise<Step> {
  if (!canCollect(w)) return { skipped: "动图不收进图库" };
  const wanted = pages ?? (again ? w.pages.map((_, k) => k) : missing(w));
  const todo = again ? wanted : wanted.filter((k) => !w.got.has(k));
  if (!todo.length) return { skipped: "之前已收过" };
  const stop = gate(w);
  if (stop) return stop;
  begin(w);
  await wait(STEP_MS / 2);
  if (failing.on && failing.collect.has(w.id)) {
    failing.collect.delete(w.id);
    end(w);
    return { collect: "failed", why: "原图下载失败" };
  }
  // 原型里一件作品只记一个图库。“收到别处”只收几页、而别的页已在另一个图库时，那几页算多收的一份，不改已收页的图库。
  const keepsOthers = [...w.got].some((k) => !todo.includes(k));
  for (const k of todo) w.got.add(k);
  if (again && !keepsOthers) w.collected = library;
  else w.collected ??= library;
  end(w);
  return { collect: todo.length };
}

/** 卡片角上的按钮要用的动作（页面每次渲染时更新）。 */
const cardActions: { favorite: (w: Work) => void; collect: (w: Work, pages?: number[]) => void; unbookmark: (w: Work) => void } = {
  favorite: () => {},
  collect: () => {},
  unbookmark: () => {},
};

/** 心形按钮的说明：点了会做什么。 */
function favoriteHint(w: Work) {
  if (w.bookmarked) return "取消 pixiv 收藏（图库里的图不动）";
  if (!canCollect(w)) return "在 pixiv 收藏（动图不收进图库）";
  const m = missing(w).length;
  if (m === 0) return `在 pixiv 收藏（图已在「${w.collected}」）`;
  if (w.got.size) return `收藏，并补收其余 ${m} 页`;
  return w.pages.length > 1 ? `收藏，并收进全部 ${w.pages.length} 页` : `收藏，并收进「${DEFAULT_LIBRARY}」`;
}
/** 收图按钮的名字：单页“收进图库”，多页按还差几页说。 */
function collectLabel(w: Work) {
  const m = missing(w).length;
  if (w.pages.length === 1) return "收进图库";
  return w.got.size ? `补收其余 ${m} 页` : `收进全部 ${w.pages.length} 页`;
}

// ---------- 卡片四角：左上张数、右上选择勾（托盘里，正式程序自带）、左下“图库里有没有”、右下 pixiv 心形 ----------
function CardStatus({ id, b, corner, tray, multi }: { id: string; b: { x: number; y: number; w: number; h: number }; corner: number; tray: boolean; multi: boolean }) {
  useVersion();
  const hot = useHovered(id) && !multi;
  const found = findPage(id);
  if (!found) return null;
  const { work: w, page } = found;
  const bottom = `${b.y + b.h - corner - 8}px`;
  const stop = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onClick: (e: React.MouseEvent) => e.stopPropagation() };
  const working = busy.has(w.id);

  // 左下：只读的状态。
  let start: React.ReactNode = null;
  if (tray) {
    if (w.got.has(page)) start = <Mark label={`这一页已收进「${w.collected}」`} />;
  } else if (!canCollect(w)) {
    start = (
      <Tip label="动图：只能 pixiv 收藏，收不进图库">
        <span className="pc-mark is-label">动图</span>
      </Tip>
    );
  } else if (allIn(w)) {
    start = <Mark label={`已收进「${w.collected}」`} />;
  } else if (w.got.size) {
    start = <Mark label={`已收 ${w.got.size} / ${w.pages.length} 页，在「${w.collected}」`} count={`${w.got.size}/${w.pages.length}`} />;
  }

  // 右下：托盘里的页只有“只收这一页”；作品卡片是心形，已收藏但图没收齐时，悬停在心形左边多出“收进图库”。
  let endButtons: React.ReactNode = null;
  if (working) {
    endButtons = (
      <span className="pc-mark" role="status" aria-label="正在写">
        <LoaderCircle className="k-spinner" size={14} />
      </span>
    );
  } else if (tray) {
    if (hot && canCollect(w) && !w.got.has(page))
      endButtons = (
        <Tip label="只收这一页（不写 pixiv 收藏）">
          <button type="button" className="pc-mark pc-btn" aria-label={`只收第 ${page + 1} 页`} onClick={() => cardActions.collect(w, [page])}>
            <ArrowDownToLine size={14} strokeWidth={2} />
          </button>
        </Tip>
      );
  } else {
    const showCollect = hot && w.bookmarked && canCollect(w) && !allIn(w);
    endButtons = (
      <>
        {showCollect && (
          <Tip label={collectLabel(w)}>
            <button type="button" className="pc-mark pc-btn" aria-label={`${collectLabel(w)}：“${w.title}”`} onClick={() => cardActions.collect(w)}>
              <ArrowDownToLine size={14} strokeWidth={2} />
            </button>
          </Tip>
        )}
        {(hot || w.bookmarked) &&
          (multi ? (
            <span className="pc-mark pc-heart" aria-pressed="true" role="img" aria-label="已在 pixiv 收藏">
              <Heart size={14} strokeWidth={2} fill="currentColor" />
            </span>
          ) : (
            <Tip label={favoriteHint(w)}>
              <button
                type="button"
                className="pc-mark pc-heart pc-btn"
                aria-pressed={w.bookmarked}
                aria-label={w.bookmarked ? `取消 pixiv 收藏“${w.title}”` : `收藏“${w.title}”`}
                onClick={() => (w.bookmarked ? cardActions.unbookmark(w) : cardActions.favorite(w))}
              >
                <Heart size={14} strokeWidth={2} fill={w.bookmarked ? "currentColor" : "none"} />
              </button>
            </Tip>
          ))}
      </>
    );
  }
  return (
    <>
      {start && (
        <div className="pc-status is-start" data-card={id} style={{ left: `${b.x + corner + 8}px`, top: bottom }} {...stop}>
          {start}
        </div>
      )}
      {endButtons && (
        <div className="pc-status" data-card={id} style={{ left: `${b.x + b.w - corner - 8}px`, top: bottom }} {...stop}>
          {endButtons}
        </div>
      )}
    </>
  );
}
function Mark({ label, count }: { label: string; count?: string }) {
  return (
    <Tip label={label}>
      <span className={count ? "pc-mark is-collected is-count" : "pc-mark is-collected"} role="img" aria-label={label}>
        <Check size={13} strokeWidth={2.4} />
        {count && <span>{count}</span>}
      </span>
    </Tip>
  );
}

// ---------- 页面 ----------
export function ProtoMain({
  status,
  onStatus,
  safe,
  onOpenSettings,
  density = null,
  leaving = false,
}: {
  status: SubscriptionStatus;
  onStatus: (status: SubscriptionStatus) => void;
  safe: boolean;
  onOpenSettings: () => void;
  density?: DensityControl | null;
  leaving?: boolean;
}) {
  useVersion();
  const toast = useToast();
  const subs = useSubscriptions(safe, "proto");
  const [place, setPlace] = useState<Place>("following");
  const [artist, setArtist] = useState<Artist | null>(null);
  const [kind, setKind] = useState<"illust" | "manga">("illust");
  const [bmView, setBmView] = useState<"all" | "missing">("all");
  const [period, setPeriod] = useState<"day" | "week" | "month">("day");
  const [r18, setR18] = useState(false);
  const [syncAsk, setSyncAsk] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cards, setCards] = useState<BrowserCard[]>([]);
  const [viewing, setViewing] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [batch, setBatch] = useState<{ verb: string; done: number; total: number } | null>(null);
  const [elsewhere, setElsewhere] = useState<{ works: Work[]; pages?: number[] } | null>(null);
  const wall = useRef<WallHandle>(null);

  const scopeId = artist ? `pixiv:artist:${artist.id}${kind === "manga" ? ":manga" : ""}` : place === "bookmarks" && bmView === "missing" ? "pixiv:bookmarks:missing" : place === "ranking" ? `pixiv:ranking:${r18 ? "r18-" : ""}${period}` : `pixiv:${place}`;
  // 「我的收藏」两个视图按“哪些作品该在这里”重读：取消收藏、收进图库后，作品从列表里消失。别的去处不重读，免得墙跳动。
  const version = useVersion();
  const reloadKey = useMemo(() => {
    if (place !== "bookmarks" || artist) return 0;
    const ids = works
      .filter((w) => w.bookmarked && (bmView === "all" || (canCollect(w) && !allIn(w))))
      .map((w) => w.id)
      .join(",");
    let h = 0;
    for (let i = 0; i < ids.length; i++) h = (h * 31 + ids.charCodeAt(i)) | 0;
    return h;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, artist, bmView, version]);
  const workspaceScope = useMemo(() => ({ kind: "library" as const, libraryId: "PX", scope: { kind: "folder" as const, id: scopeId } }), [scopeId]);
  const go = (next: Place) => {
    setPlace(next);
    setArtist(null);
    setSelected(new Set());
  };
  const viewArtist = (a: Artist) => {
    setArtist(a);
    setKind("illust");
    setPlace("artists");
    setSelected(new Set());
    setViewing(null);
  };

  // 选中的作品（一摞的封面、托盘里的页都换成它所在的作品，去重）。
  const selectedWorks = useMemo(() => {
    const out: Work[] = [];
    for (const id of selected) {
      const w = findPage(id)?.work;
      if (w && !out.includes(w)) out.push(w);
    }
    return out;
  }, [selected]);

  // 查看器的顺序：一摞展开成各页，先翻完这件作品再接到下一件。
  const flat = useMemo(() => cards.flatMap((c) => (c.set ? (c.set.pages as BrowserCard[]) : [c])), [cards]);
  const viewIndex = viewing ? flat.findIndex((c) => c.id === viewing) : -1;
  const viewCard = viewIndex >= 0 ? flat[viewIndex] : null;
  /** 墙上代表这一页的格子：托盘开着时是这一页，否则是它那一摞的封面。 */
  const cellOf = useCallback((id: string) => cards.find((c) => c.id === id || c.set?.pages.some((p) => p.id === id))?.id ?? id, [cards]);
  // 看着的这页从列表里没了（比如在「我的收藏」里取消了收藏）：接着看原来位置上的下一页；列表空了就关掉。
  const lastIndex = useRef(0);
  if (viewIndex >= 0) lastIndex.current = viewIndex;
  useEffect(() => {
    if (!viewing || viewCard) return;
    const next = flat[Math.min(lastIndex.current, flat.length - 1)];
    setViewing(next ? next.id : null);
    if (next) setSelected(new Set([cellOf(next.id)]));
  }, [viewing, viewCard, flat, cellOf]);
  // 选着的作品从列表里没了（比如在「未收进图库」里收好了）：从选择里拿掉，免得操作栏和详情还管着看不见的作品。
  useEffect(() => {
    if (!cards.length) return;
    const shown = new Set([...cards.map((c) => c.id), ...flat.map((c) => c.id)]);
    setSelected((s) => {
      const kept = [...s].filter((id) => shown.has(id));
      return kept.length === s.size ? s : new Set(kept);
    });
  }, [cards, flat]);
  const closeViewer = () => {
    if (viewing) setSelected(new Set([cellOf(viewing)]));
    setViewing(null);
  };

  // 托盘里选了同一件作品的几页：按“页”来收（pixiv 收藏只有作品级，页上没有心形）。
  const pageSel = useMemo(() => {
    const found = [...selected].map(findPage);
    if (!found.length || found.some((f) => !f)) return null;
    const work = found[0]!.work;
    if (work.pages.length < 2 || found.some((f) => f!.work !== work)) return null;
    if (found.length === 1 && found[0]!.page === 0) return null;
    return { work, pages: found.map((f) => f!.page).sort((a, b) => a - b) };
  }, [selected]);

  // ---- 动作 ----
  const stopRef = useRef(false);
  const relogin = { label: "重新登录", onClick: () => {
    failing.expired = false;
    changed();
    toast.show({ title: "已重新登录 pixiv", tone: "success" });
  } };
  /** 单件：做成了不弹字（卡片角上的勾和心会变）；只有没做成、或只收图时才说。 */
  const report1 = (w: Work, verb: Verb, out: Step, retry: () => void, opts: { pages?: number[]; library?: string } = {}) => {
    const to = opts.library ?? w.collected;
    if (out.stop === "expired") return void toast.error(`无法${verb}：pixiv 登录已失效`, { description: "这次什么都没做：没写 pixiv 收藏，也没收图", action: relogin });
    if (out.stop === "limited") return void toast.error(`无法${verb}：pixiv 说请求太多`, { description: "这次什么都没做，等一会儿再试" });
    if (out.skipped) return void toast.show({ title: out.skipped });
    if (out.pixiv === "failed")
      return void toast.error(typeof out.collect === "number" ? `已收进「${w.collected}」，但没加上 pixiv 收藏` : "没加上 pixiv 收藏", {
        description: out.why,
        action: { label: "重试收藏", onClick: () => void run([w], "收藏") },
      });
    if (out.collect === "failed")
      return void toast.error(out.pixiv === "done" ? "已在 pixiv 收藏，但没收进图库" : "没收进图库", {
        description: out.why,
        action: { label: "重试收图", onClick: retry },
      });
    if (verb === "收藏" && typeof out.collect === "number")
      return void toast.show({ title: `已收藏，${w.pages.length > 1 ? `${out.collect} 页` : "图"}收进「${w.collected}」`, tone: "success" });
    if (verb === "收进图库" && typeof out.collect === "number")
      toast.show({
        title: w.pages.length === 1 ? `已收进「${to}」` : opts.pages?.length === 1 ? `第 ${opts.pages[0] + 1} 页已收进「${to}」` : `${out.collect} 页已收进「${to}」`,
        tone: "success",
      });
  };
  const run = async (list: Work[], verb: Verb, opts: { library?: string; again?: boolean; pages?: number[] } = {}) => {
    const library = opts.library ?? DEFAULT_LIBRARY;
    const step = (w: Work) => (verb === "收藏" ? favoriteStep(w, library) : collectStep(w, library, opts.pages, opts.again));
    if (list.length === 1) {
      report1(list[0], verb, await step(list[0]), () => void run(list, verb, opts), opts);
      return;
    }
    // 批量：一件一件按顺序做，不并发；pixiv 说请求太多或登录失效就停下，剩下的不做。
    stopRef.current = false;
    const failed: { work: Work; text: string }[] = [];
    let done = 0;
    let skipped = 0;
    let halt: { why: string; at: number; expired?: boolean } | null = null;
    setBatch({ verb, done: 0, total: list.length });
    for (const [i, w] of list.entries()) {
      if (stopRef.current) {
        halt = { why: "已停止", at: i };
        break;
      }
      const out = await step(w);
      if (out.stop) {
        halt = { why: out.why!, at: i, expired: out.stop === "expired" };
        break;
      }
      if (out.skipped) skipped += 1;
      else if (out.pixiv === "failed")
        failed.push({ work: w, text: typeof out.collect === "number" ? `已收进图库，没加上 pixiv 收藏（${out.why}）` : `没加上 pixiv 收藏（${out.why}）` });
      else if (out.collect === "failed") failed.push({ work: w, text: out.pixiv === "done" ? `已在 pixiv 收藏，没收进图库（${out.why}）` : `没收进图库（${out.why}）` });
      else done += 1;
      setBatch({ verb, done: i + 1, total: list.length });
    }
    setBatch(null);
    const left = halt ? list.slice(halt.at) : [];
    const parts = [`${done} 件已${verb === "收藏" ? "收藏" : "收进图库"}`, skipped ? `${skipped} 件跳过（之前已做过${verb === "收进图库" ? "或是动图" : ""}）` : ""].filter(Boolean);
    if (!failed.length && !left.length) {
      toast.show({ title: parts.join("，"), tone: "success", description: undefined });
      return;
    }
    // 没做完的留在选择里，方便再试一次。
    const rest = [...failed.map((f) => f.work), ...left];
    setSelected(new Set(rest.map((w) => cellOf(w.pages[0].id))));
    toast.error(`${parts.join("，")}；${rest.length} 件没做完`, {
      action: halt?.expired ? relogin : { label: `重试这 ${rest.length} 件`, onClick: () => void run(rest, verb, opts) },
      description: (
        <span className="pc-fail-list">
          {failed.map((f) => (
            <span key={f.work.id}>
              “{f.work.title}”：{f.text}
            </span>
          ))}
          {halt && <span>{halt.why === "已停止" ? `已停止，剩下 ${left.length} 件没做` : `${halt.why}，停在第 ${halt.at + 1} 件，剩下 ${left.length} 件没做`}</span>}
          <span>没做完的 {rest.length} 件仍选着（墙上带框的那几件）</span>
        </span>
      ),
    });
  };
  const unbookmarkAll = (ws: Work[]) => {
    if (failing.expired) return void toast.error("无法取消 pixiv 收藏：pixiv 登录已失效", { action: relogin });
    const list = ws.filter((w) => w.bookmarked);
    for (const w of list) w.bookmarked = false;
    changed();
    const kept = list.filter((w) => w.got.size);
    // 图库里有图时，提示里多一个“也从图库删掉”：图进回收站，能撤销（Lou 11-28 选的）。
    const removeAlso = () => {
      toast.close(id);
      const before = kept.map((w) => ({ w, got: new Set(w.got), lib: w.collected }));
      for (const w of kept) {
        w.got.clear();
        w.collected = null;
      }
      changed();
      toast.show({
        title: kept.length === 1 ? "已移到回收站" : `已把 ${kept.length} 件移到回收站`,
        action: {
          label: "撤销",
          onClick: () => {
            for (const b of before) {
              b.w.got = b.got;
              b.w.collected = b.lib;
            }
            changed();
          },
        },
      });
    };
    const id = toast.show({
      title: list.length === 1 ? "已取消 pixiv 收藏" : `已取消 ${list.length} 件的 pixiv 收藏`,
      description: kept.length ? (
        <span className="pc-toast-line">
          图库里的图还在
          <button type="button" className="pc-toast-link" onClick={removeAlso}>也移到回收站</button>
        </span>
      ) : undefined,
      action: {
        label: "撤销",
        onClick: () => {
          for (const w of list) w.bookmarked = true;
          changed();
        },
      },
    });
  };
  // 「我的收藏」同步：打开时按选的“以前的收藏”在后台一件一件收（pixiv 有频率限制，全部可能要很久）；随时能停。
  const syncStop = useRef(false);
  const startSync = async (old: "newOnly" | "recent" | "all", count: number, resume?: { list: Work[]; library: string }) => {
    // 这一轮收进哪个图库在开始时定下；中途改图库只影响以后的同步。“接着收”沿用这一轮的图库，只收这一轮没收完的。
    const library = resume?.library ?? bookmarkSync.library;
    bookmarkSync.on = true;
    changed();
    const pending = works.filter((w) => w.bookmarked && canCollect(w) && !allIn(w));
    const list = resume ? resume.list.filter((w) => w.bookmarked && canCollect(w) && !allIn(w)) : old === "all" ? pending : old === "recent" ? pending.slice(0, count) : [];
    if (!list.length) {
      toast.show({ title: `已打开同步：以后在 pixiv 上收藏的，会自动收进「${library}」`, tone: "success" });
      return;
    }
    syncStop.current = false;
    const stopAction = { label: "停止", keepOpen: true, onClick: () => (syncStop.current = true) };
    const id = toast.show({ title: `正在收以前的收藏 0 / ${list.length}`, description: "在后台收，可以接着逛", timeout: 0, action: stopAction });
    let done = 0;
    let skipped = 0;
    const failed: Work[] = [];
    const unfinished: Work[] = [];
    let halt: Step | null = null;
    for (const [i, w] of list.entries()) {
      if (syncStop.current) {
        unfinished.push(...list.slice(i));
        break;
      }
      const out = await collectStep(w, library);
      if (out.stop) {
        halt = out;
        unfinished.push(...list.slice(i));
        break;
      }
      if (typeof out.collect === "number") done += 1;
      else if (out.collect === "failed") {
        failed.push(w);
        unfinished.push(w);
      }
      else skipped += 1;
      toast.update(id, { title: `正在收以前的收藏 ${done} / ${list.length}`, description: "在后台收，可以接着逛", timeout: 0, action: stopAction });
    }
    const left = list.length - done - skipped;
    if (!left) {
      toast.update(id, { title: `以前的收藏收好了：${done} 件，在「${library}」`, description: "以后在 pixiv 上新收藏的会自动收", tone: "success", timeout: 6000 });
      return;
    }
    const why = halt ? `${halt.why}，停下了` : syncStop.current ? "已停止" : `${failed.length} 件没收成（原图下载失败）`;
    toast.update(id, {
      title: `以前的收藏收了 ${done} 件，还有 ${left} 件没收`,
      description: `${why}。同步还开着，以后新收藏的照常收`,
      tone: syncStop.current && !halt ? "info" : "error",
      timeout: 0,
      action: halt?.stop === "expired" ? relogin : { label: "接着收", onClick: () => void startSync(old, count, { list: unfinished, library }) },
    });
  };
  const runRef = useRef(run);
  runRef.current = run;
  const unbookmarkRef = useRef(unbookmarkAll);
  unbookmarkRef.current = unbookmarkAll;
  cardActions.favorite = (w) => void runRef.current([w], "收藏");
  cardActions.collect = (w, pages) => void runRef.current([w], "收进图库", { pages });
  cardActions.unbookmark = (w) => unbookmarkRef.current([w]);
  const multi = (selectedWorks.length >= 2 || (pageSel?.pages.length ?? 0) >= 2) && !viewing;

  // ---- 原型口子：卡片四角、查看器 Dock 与菜单 ----
  (globalThis as any).__protoCardExtra = (card: BrowserCard, b: { x: number; y: number; w: number; h: number }, trayPage: number, corner: number) =>
    findPage(card.id) ? <CardStatus key={`s-${card.id}`} id={card.id} b={b} corner={corner} tray={trayPage > 0} multi={multi} /> : null;
  (globalThis as any).__protoDock = (card: { id: string }, background: Parameters<typeof viewerDockItems>[0], open: boolean, flipped: boolean): DockItem[] => {
    const base = viewerDockItems(background, open, flipped);
    const pick = (id: string) => base.find((i) => i !== "sep" && i.id === id)!;
    const found = findPage(card.id);
    return [pick("fit"), pick("pixels"), pick("flip"), "sep", ...(found ? viewerActions(found.work, found.page) : []), { id: "pixiv", label: "在 pixiv 打开", icon: <ExternalLink size={19} strokeWidth={1.75} /> }, "sep", pick("ground"), pick("inspector")];
  };
  (globalThis as any).__protoTool = (id: string, card: { id: string }) => {
    const found = findPage(card.id);
    if (!found) return false;
    const { work, page } = found;
    if (id === "fav") void run([work], "收藏");
    else if (id === "unfav") unbookmarkAll([work]);
    else if (id === "collect") void run([work], "收进图库");
    else if (id === "page") void run([work], "收进图库", { pages: [page] });
    else if (id === "lib") menuActions.library(work.collected!);
    else if (id === "pixiv") toast.show({ title: "原型里不打开网页" });
    else return false;
    return true;
  };
  (globalThis as any).__protoViewerMenu = (
    card: { id: string },
    v: { reset: (m: "fit" | "pixels") => void; flipped: boolean; toggleFlip: () => void; inspectorOpen: boolean; onToggleInspector?: () => void },
  ) => {
    const found = findPage(card.id);
    return (
      <MenuPopup width={232} label="查看器">
        {found && <WorkMenuItems works={[found.work]} page={found.page} actions={menuActions} inViewer />}
        <MenuSeparator />
        <MenuItem icon={icon(Maximize2)} kbd="0" onClick={() => v.reset("fit")}>适合窗口</MenuItem>
        <MenuItem kbd="1" onClick={() => v.reset("pixels")}>原始像素</MenuItem>
        <MenuCheckboxItem checked={v.flipped} onCheckedChange={v.toggleFlip} kbd="H">水平翻转</MenuCheckboxItem>
        <MenuSeparator />
        <MenuCheckboxItem checked={v.inspectorOpen} onCheckedChange={() => v.onToggleInspector?.()} kbd="I">详情</MenuCheckboxItem>
      </MenuPopup>
    );
  };
  useEffect(
    () => () => {
      for (const k of ["__protoCardExtra", "__protoDock", "__protoTool", "__protoViewerMenu"]) delete (globalThis as any)[k];
    },
    [],
  );

  const toggleInspector = () => setInspectorOpen((o) => !o);
  useViewerNotices(viewing !== null);
  useInspectorShortcut(toggleInspector, viewing !== null);

  const menuActions: MenuActions = {
    open: (w, page = 0) => setViewing((w.pages[page] ?? w.pages[0]).id),
    favorite: (ws) => void run(ws, "收藏"),
    unbookmark: unbookmarkAll,
    library: (name) => toast.show({ title: `会打开「${name}」并选中这件`, description: "不要这张图就在那里删，图进回收站（原型里不跳转）" }),
    collect: (ws, pages) => void run(ws, "收进图库", { pages }),
    elsewhere: (ws, pages) => setElsewhere({ works: ws, pages }),
    artist: (a) => viewArtist(a),
    pixiv: () => toast.show({ title: "原型里不打开网页" }),
    inspector: toggleInspector,
    inspectorOpen,
  };

  const title = artist ? "画师" : PLACES.find((p) => p.value === place)!.label;
  const showArtistList = place === "artists" && !artist;

  return (
    <>
      <main className="app-main pw-main" aria-label="订阅">
        <PageFrame className="pw-page">
          <PageTopbar className="pw-tabs">
            <Tip label="搜索" keys="Ctrl F">
              <button type="button" className="pc-search-field" aria-label="搜索" onClick={() => toast.show({ title: "原型里没有搜索" })}>
                <Search size={16} aria-hidden="true" />
                <span className="pc-search-text">搜索作品、标签、画师</span>
              </button>
            </Tip>
            <Segmented<Place> className="pw-places" label="去处" value={place} onChange={go} options={PLACES} />
            <div className="pw-tabs-end" data-tauri-drag-region>
              {/* 详情面板开着时窗口按钮在面板的标题行里（与图片页相同）。 */}
              {!inspectorOpen && (
                <>
                  <Tip label="显示详情" keys="I">
                    <button type="button" className="k-icon-btn" aria-label="显示详情" onClick={toggleInspector}>
                      <PanelRight size={16} />
                    </button>
                  </Tip>
                  <WinCtrls />
                </>
              )}
            </div>
          </PageTopbar>
          {artist && (
            <ArtistBar
              artist={artist}
              kind={kind}
              onKind={(k) => {
                setKind(k);
                setSelected(new Set());
              }}
              onBack={() => {
                setArtist(null);
                setSelected(new Set());
              }}
              onFollow={() => {
                artist.followed = !artist.followed;
                changed();
                toast.show({ title: artist.followed ? `已关注 ${artist.name}，新作会自动收进「${artist.library}」` : `已取消关注 ${artist.name}`, tone: "success" });
              }}
              onPixiv={() => toast.show({ title: "原型里不打开网页" })}
            />
          )}
          {place === "ranking" && !artist && (
            <RankingBar
              period={period}
              r18={r18}
              onR18={(on) => {
                setR18(on);
                // pixiv 没有 R-18 月榜：切到 R-18 时月榜换成周榜。
                if (on && period === "month") setPeriod("week");
                setSelected(new Set());
              }}
              onPeriod={(p) => {
                setPeriod(p);
                setSelected(new Set());
              }}
              onAuto={(on) => {
                const key = `${r18 ? "r18-" : ""}${period}`;
                rankingAuto[key] = on;
                changed();
                const name = `${r18 ? "R-18 " : ""}${RANKINGS.find((r) => r.value === period)!.label}`;
                toast.show({ title: on ? `已打开同步：${name}更新时，前 50 名收进「${DEFAULT_LIBRARY}」` : `已关闭${name}的同步`, description: on ? undefined : "已收的图不动", tone: "success" });
              }}
            />
          )}
          {place === "bookmarks" && !artist && (
            <BookmarksBar
              view={bmView}
              onView={(v) => {
                setBmView(v);
                setSelected(new Set());
              }}
              onSync={(on) => {
                if (on) setSyncAsk(true);
                else {
                  bookmarkSync.on = false;
                  syncStop.current = true;
                  changed();
                  toast.show({ title: "已关闭同步", description: "已收进图库的图不动" });
                }
              }}
              onLibrary={(name) => {
                bookmarkSync.library = name;
                changed();
                toast.show({ title: `以后同步的收藏收进「${name}」`, description: "已收的图不动", tone: "success" });
              }}
            />
          )}
          {showArtistList ? (
            <PageSurface className="pw-view">
              <ArtistPicker onArtist={viewArtist} />
            </PageSurface>
          ) : (
            <PageSurface className="pw-view">
              <div className="wall-host pc-wall-host">
                <Wall
                  key={scopeId}
                  ref={wall}
                  workspaceScope={workspaceScope}
                  scope={{ kind: "folder", id: scopeId }}
                  reloadKey={reloadKey}
                  safeMode={false}
                  stackSets
                  density={density?.value ?? 240}
                  onDensityCommit={(v) => density?.onCommit(v)}
                  onCardsChange={setCards}
                  selected={selected}
                  onSelectionChange={setSelected}
                  onOpenImage={(card) => setViewing(card.id)}
                  viewerOpen={viewing !== null}
                  menu={(target) =>
                    target.kind === "blank" ? (
                      <>
                        <MenuItem kbd="Ctrl A" onClick={() => wall.current?.selectAll()}>全选</MenuItem>
                        <MenuSeparator />
                        <MenuCheckboxItem checked={inspectorOpen} onCheckedChange={toggleInspector} kbd="I">详情</MenuCheckboxItem>
                      </>
                    ) : (
                      <CardMenu cards={target.cards} actions={menuActions} />
                    )
                  }
                />
                <AnimatePresence>
                  {multi && (
                    <SelectionDock
                      readout={pageSel && pageSel.pages.length >= 2 ? `已选 ${pageSel.pages.length} 页` : `已选 ${selectedWorks.length} 件`}
                      items={pageSel && pageSel.pages.length >= 2 ? PAGES_DOCK : WORKS_DOCK}
                      batch={batch}
                      onStop={() => {
                        stopRef.current = true;
                      }}
                      onSelect={(id) => {
                        if (id === "favorite") void run(selectedWorks, "收藏");
                        else if (id === "collect") void run(selectedWorks, "收进图库");
                        else if (id === "pages" && pageSel) void run([pageSel.work], "收进图库", { pages: pageSel.pages });
                        else if (id === "elsewhere") setElsewhere(pageSel && pageSel.pages.length >= 2 ? { works: [pageSel.work], pages: pageSel.pages } : { works: selectedWorks });
                        else if (id === "clear") setSelected(new Set());
                      }}
                    />
                  )}
                </AnimatePresence>
                {viewCard && (
                  <Viewer
                    key="viewer"
                    libraryId="PX"
                    card={viewCard}
                    onClose={closeViewer}
                    position={{ index: viewIndex, total: flat.length }}
                    onStep={(d) => {
                      const next = flat[viewIndex + d];
                      if (next) {
                        setViewing(next.id);
                        setSelected(new Set([cellOf(next.id)]));
                      }
                    }}
                    inspectorOpen={inspectorOpen}
                    onToggleInspector={toggleInspector}
                  />
                )}
              </div>
            </PageSurface>
          )}
        </PageFrame>
        {/* 右下角的 pixiv 头像（正式组件）。查看器开着时隐藏，关上后回来。 */}
        {!viewing && !showArtistList && (
          <AccountFloat status={status} onStatus={onStatus} density={density} onOpenSettings={onOpenSettings} subscriptions={subs} leaving={leaving} />
        )}
        <span className="pc-sr" aria-live="polite">{title}</span>
      </main>
      <aside className="inspector" aria-label="详情" data-collapsed={!inspectorOpen} aria-hidden={!inspectorOpen} inert={!inspectorOpen}>
        <header className="insp-head" data-tauri-drag-region>
          <Tip label="收起详情">
            <button type="button" className="k-icon-btn" aria-label="收起详情" onClick={() => setInspectorOpen(false)}>
              <PanelRightClose size={16} aria-hidden="true" />
            </button>
          </Tip>
          <span className="insp-title">详情</span>
          {inspectorOpen && <WinCtrls />}
        </header>
        <div className="insp-body">
          {inspectorOpen &&
            (viewCard ? (
              <WorkDetail work={findPage(viewCard.id)!.work} page={findPage(viewCard.id)!.page} actions={menuActions} showPage />
            ) : pageSel && pageSel.pages.length >= 2 ? (
              <PagesDetail work={pageSel.work} pages={pageSel.pages} actions={menuActions} />
            ) : selectedWorks.length === 1 ? (
              <WorkDetail work={selectedWorks[0]} page={pageSel?.pages[0] ?? 0} actions={menuActions} showPage={!!pageSel} />
            ) : selectedWorks.length > 1 ? (
              <WorksDetail works={selectedWorks} actions={menuActions} batch={batch} />
            ) : (
              <InspectorEmpty />
            ))}
        </div>
      </aside>
      {syncAsk && (
        <SyncDialog
          onClose={() => setSyncAsk(false)}
          onConfirm={(old, count) => {
            setSyncAsk(false);
            void startSync(old, count);
          }}
        />
      )}
      {/* 收到别处…：正式程序的保存位置对话框（图库与文件夹两项）。 */}
      {elsewhere && (
        <SaveDestinationDialog
          title="收进哪里"
          summary={elsewhere.pages ? `${elsewhere.works[0].title}：${elsewhere.pages.length} 页` : elsewhere.works.length === 1 ? elsewhere.works[0].title : `${elsewhere.works.length} 件作品`}
          confirmLabel="收进图库"
          initial={{ libraryId: elsewhere.works[0].collected === LIBRARIES[1] ? "L2" : "L1", folderId: null }}
          onClose={() => setElsewhere(null)}
          onConfirm={async (value) => {
            const { works: list, pages } = elsewhere;
            setElsewhere(null);
            void run(list, "收进图库", { library: value.libraryId === "L2" ? LIBRARIES[1] : LIBRARIES[0], again: true, pages });
          }}
        />
      )}
    </>
  );
}

/**
 * 查看器开着时头像圆钮藏起来，通知改停在 Dock 上面（与图片页查看器同一条规则，见 noticeAnchor）：
 * 右边对齐图片墙，底边在 Dock 上沿再隔 12 px，任何宽度都不压住 Dock。
 */
function useViewerNotices(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.dataset.noticeHost = "viewer";
    let frame = 0;
    const measure = () => {
      const host = document.querySelector<HTMLElement>(".pw-main .pc-wall-host");
      const dock = host?.querySelector<HTMLElement>(".viewer-dock .k-dock") ?? host?.querySelector<HTMLElement>(".viewer-dock");
      if (!host || !dock) {
        frame = requestAnimationFrame(measure);
        return;
      }
      const box = host.getBoundingClientRect();
      const anchor = noticeAnchor({
        host: box,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        inset: 24,
        rowTop: box.bottom - dock.getBoundingClientRect().top,
      });
      root.style.setProperty("--k-notice-right", `${anchor.right}px`);
      root.style.setProperty("--k-notice-bottom", `${anchor.bottom}px`);
      root.style.setProperty("--k-notice-max", `${anchor.maxWidth}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    const host = document.querySelector(".pw-main .pc-wall-host");
    if (host) observer.observe(host);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
      delete root.dataset.noticeHost;
      for (const name of NOTICE_VARS) root.style.removeProperty(name);
    };
  }, [open]);
}

const worksOf = (cards: BrowserCard[]) => {
  const out: Work[] = [];
  for (const c of cards) {
    const w = findPage(c.id)?.work;
    if (w && !out.includes(w)) out.push(w);
  }
  return out;
};

/** 墙上的右键菜单：托盘里同一件作品的几页按“页”；其余按作品。 */
function CardMenu({ cards, actions }: { cards: BrowserCard[]; actions: MenuActions }) {
  const found = cards.map((c) => findPage(c.id));
  const work = found[0]?.work;
  if (work && work.pages.length > 1 && found.length >= 2 && found.every((f) => f?.work === work))
    return <PageMenuItems work={work} pages={found.map((f) => f!.page).sort((a, b) => a - b)} actions={actions} />;
  return <WorkMenuItems works={worksOf(cards)} page={found.length === 1 ? found[0]?.page : undefined} actions={actions} />;
}

// ---------- 右键菜单（作品）：与选择一致；单件与多件共用 ----------
type Verb = "收藏" | "收进图库";
type MenuActions = {
  open: (w: Work, page?: number) => void;
  favorite: (ws: Work[]) => void;
  unbookmark: (ws: Work[]) => void;
  library: (name: string) => void;
  collect: (ws: Work[], pages?: number[]) => void;
  elsewhere: (ws: Work[], pages?: number[]) => void;
  artist: (a: Artist) => void;
  pixiv: () => void;
  inspector: () => void;
  inspectorOpen: boolean;
};
function WorkMenuItems({ works, actions, page, inViewer = false }: { works: Work[]; actions: MenuActions; page?: number; inViewer?: boolean }) {
  const one = works.length === 1 ? works[0] : null;
  if (!one) {
    const marked = works.filter((w) => w.bookmarked).length;
    return (
      <>
        <MenuItem icon={icon(Heart)} onClick={() => actions.favorite(works)}>收藏 {works.length} 件</MenuItem>
        <MenuItem icon={icon(ArrowDownToLine)} onClick={() => actions.collect(works)}>收进图库 {works.length} 件</MenuItem>
        <MenuItem icon={icon(FolderInput)} onClick={() => actions.elsewhere(works)}>收到别处…</MenuItem>
        {marked > 0 && (
          <>
            <MenuSeparator />
            <MenuItem icon={icon(HeartOff)} onClick={() => actions.unbookmark(works)}>取消 pixiv 收藏（{marked} 件）</MenuItem>
          </>
        )}
        <MenuSeparator />
        <MenuCheckboxItem checked={actions.inspectorOpen} onCheckedChange={actions.inspector} kbd="I">详情</MenuCheckboxItem>
      </>
    );
  }
  const multiPage = one.pages.length > 1;
  const showPage = page !== undefined && multiPage && (inViewer || page > 0) && canCollect(one) && !one.got.has(page);
  return (
    <>
      {!inViewer && (
        <>
          <MenuItem icon={icon(Maximize2)} kbd="Enter" onClick={() => actions.open(one, page)}>打开</MenuItem>
          <MenuSeparator />
        </>
      )}
      {one.bookmarked ? (
        <MenuItem icon={icon(HeartOff)} onClick={() => actions.unbookmark([one])}>取消 pixiv 收藏</MenuItem>
      ) : (
        <MenuItem icon={icon(Heart)} onClick={() => actions.favorite([one])}>{!canCollect(one) || allIn(one) ? "在 pixiv 收藏" : "收藏"}</MenuItem>
      )}
      {showPage && <MenuItem icon={icon(ArrowDownToLine)} onClick={() => actions.collect([one], [page!])}>只收这一页</MenuItem>}
      {canCollect(one) && !allIn(one) && <MenuItem icon={icon(ArrowDownToLine)} onClick={() => actions.collect([one])}>{collectLabel(one)}</MenuItem>}
      {canCollect(one) && <MenuItem icon={icon(FolderInput)} onClick={() => actions.elsewhere([one])}>收到别处…</MenuItem>}
      {one.got.size > 0 && <MenuItem icon={icon(Link2)} onClick={() => actions.library(one.collected!)}>在图库「{one.collected}」里查看</MenuItem>}
      <MenuSeparator />
      {!inViewer && <MenuItem icon={icon(User)} onClick={() => actions.artist(one.artist)}>查看这位画师</MenuItem>}
      <MenuItem icon={icon(ExternalLink)} onClick={actions.pixiv}>在 pixiv 打开</MenuItem>
      {!inViewer && (
        <>
          <MenuSeparator />
          <MenuCheckboxItem checked={actions.inspectorOpen} onCheckedChange={actions.inspector} kbd="I">详情</MenuCheckboxItem>
        </>
      )}
    </>
  );
}
/** 托盘里选了同一件作品的几页：先是这几页，分隔线下是整件作品的 pixiv 收藏。 */
function PageMenuItems({ work, pages, actions }: { work: Work; pages: number[]; actions: MenuActions }) {
  const todo = pages.filter((k) => !work.got.has(k));
  return (
    <>
      <MenuItem icon={icon(ArrowDownToLine)} disabled={!todo.length} onClick={() => actions.collect([work], pages)}>
        {todo.length ? `收进这 ${pages.length} 页` : "这几页都已收"}
      </MenuItem>
      <MenuItem icon={icon(FolderInput)} onClick={() => actions.elsewhere([work], pages)}>收到别处…</MenuItem>
      <MenuSeparator />
      {work.bookmarked ? (
        <MenuItem icon={icon(HeartOff)} onClick={() => actions.unbookmark([work])}>取消 pixiv 收藏（整件）</MenuItem>
      ) : (
        <MenuItem icon={icon(Heart)} onClick={() => actions.favorite([work])}>收藏整件作品</MenuItem>
      )}
      <MenuSeparator />
      <MenuCheckboxItem checked={actions.inspectorOpen} onCheckedChange={actions.inspector} kbd="I">详情</MenuCheckboxItem>
    </>
  );
}

/** 查看器 Dock 中间的订阅动作：单页作品 1–2 格；多页作品固定 2 格，一格管整件（pixiv 收藏），一格管这一页（收图）；动图只有心形。至多一格实底。 */
function viewerActions(w: Work, page: number): DockItem[] {
  const disabled = busy.has(w.id);
  const heart = (on: boolean) => <Heart size={19} strokeWidth={1.75} fill={on ? "currentColor" : "none"} />;
  const down = <ArrowDownToLine size={19} strokeWidth={1.75} />;
  const tick = <Check size={19} strokeWidth={1.75} />;
  const on: DockItem = { id: "unfav", label: "已在 pixiv 收藏", icon: heart(true), pressed: true, note: "再点取消，图库里的图不动", disabled };
  const fav = (note: string): DockItem => ({ id: "fav", label: "收藏", icon: heart(false), tone: "primary", note, disabled });
  if (!canCollect(w)) return [w.bookmarked ? on : fav("动图只在 pixiv 收藏，不收进图库")];
  if (w.pages.length === 1) {
    if (!w.bookmarked) return [fav(w.got.size ? `在 pixiv 收藏；图已在「${w.collected}」` : `同时收进「${DEFAULT_LIBRARY}」`)];
    return w.got.size
      ? [on, { id: "lib", label: `已收进「${w.collected}」`, icon: tick, note: "点一下去图库里看", disabled }]
      : [on, { id: "collect", label: "收进图库", icon: down, tone: "primary", note: `收进「${DEFAULT_LIBRARY}」，不改 pixiv 收藏`, disabled }];
  }
  const m = missing(w).length;
  const work = w.bookmarked ? on : fav(m === 0 ? `在 pixiv 收藏；${w.pages.length} 页都已收进图库` : w.got.size ? `在 pixiv 收藏，并补收其余 ${m} 页` : `在 pixiv 收藏，并收进全部 ${w.pages.length} 页`);
  const pageItem: DockItem = w.got.has(page)
    ? { id: "lib", label: "这一页已收", icon: tick, note: `在「${w.collected}」`, disabled }
    : { id: "page", label: "只收这一页", icon: down, tone: w.bookmarked ? "primary" : undefined, note: `第 ${page + 1} / ${w.pages.length} 页，不写 pixiv 收藏`, disabled };
  return [work, pageItem];
}

// ---------- 多选悬浮栏：查看器同款 Dock ----------
function SelectionDock({
  readout,
  items,
  batch,
  onSelect,
  onStop,
}: {
  readout: string;
  items: DockItem[];
  batch: { verb: string; done: number; total: number } | null;
  onSelect: (id: string) => void;
  onStop: () => void;
}) {
  const busyNow = batch !== null;
  const shown: DockItem[] = busyNow
    ? [...items.map((i) => (i === "sep" ? i : { ...i, disabled: true })), "sep", { id: "stop", label: "停止", icon: <Square size={16} strokeWidth={1.75} />, note: "已做完的保留" }]
    : items;
  return (
    <motion.div
      className="selbar-float pc-selbar"
      initial={{ opacity: 0, y: 24, x: "-50%" }}
      animate={{ opacity: 1, y: 0, x: "-50%" }}
      exit={{ opacity: 0, y: 24, x: "-50%" }}
    >
      <Dock
        label="选中作品的操作"
        items={shown}
        readout={<span className="pc-readout">{busyNow ? `${batch.verb === "收藏" ? "正在收藏" : "正在收进图库"} ${batch.done} / ${batch.total}` : readout}</span>}
        onSelect={(id) => (id === "stop" ? onStop() : onSelect(id))}
      />
    </motion.div>
  );
}
const WORKS_DOCK: DockItem[] = [
  { id: "favorite", label: "收藏", icon: <Heart size={18} strokeWidth={1.75} />, tone: "primary", note: "缺哪样补哪样；动图只在 pixiv 收藏" },
  { id: "collect", label: "收进图库", icon: <ArrowDownToLine size={18} strokeWidth={1.75} />, note: "只收图，不写 pixiv 收藏" },
  { id: "elsewhere", label: "收到别处…", icon: <FolderInput size={18} strokeWidth={1.75} /> },
  "sep",
  { id: "clear", label: "取消选择", icon: <X size={18} strokeWidth={1.75} /> },
];
const PAGES_DOCK: DockItem[] = [
  { id: "pages", label: "收进这几页", icon: <ArrowDownToLine size={18} strokeWidth={1.75} />, tone: "primary", note: "只收选中的页，不写 pixiv 收藏" },
  { id: "elsewhere", label: "收到别处…", icon: <FolderInput size={18} strokeWidth={1.75} /> },
  "sep",
  { id: "clear", label: "取消选择", icon: <X size={18} strokeWidth={1.75} /> },
];

// ---------- 详情面板：pixiv 作品，不是图库整理面板 ----------
// 不单列“状态”：心形按钮本身就是 pixiv 收藏的状态，旁边的 🔗「图库名」就是图库的状态。
function FavoriteButton({ work, actions, primary }: { work: Work; actions: MenuActions; primary: boolean }) {
  return work.bookmarked ? (
    <Tip label={favoriteHint(work)}>
      <button type="button" className="k-btn pc-fav is-on" aria-pressed="true" disabled={busy.has(work.id)} onClick={() => actions.unbookmark([work])}>
        <Heart size={15} fill="currentColor" /> 已收藏
      </button>
    </Tip>
  ) : (
    <Tip label={favoriteHint(work)}>
      <button type="button" className={primary ? "k-btn is-primary pc-fav" : "k-btn pc-fav"} aria-pressed="false" disabled={busy.has(work.id)} onClick={() => actions.favorite([work])}>
        {busy.has(work.id) ? <LoaderCircle className="k-spinner" size={15} /> : <Heart size={15} />} 收藏
      </button>
    </Tip>
  );
}
function LibraryLink({ work, actions }: { work: Work; actions: MenuActions }) {
  if (!work.got.size) return null;
  const part = work.got.size < work.pages.length ? ` ${work.got.size}/${work.pages.length}` : "";
  return (
    <Tip label={part ? `已收 ${work.got.size} / ${work.pages.length} 页；去图库「${work.collected}」里看` : `去图库「${work.collected}」里看`}>
      <button type="button" className="k-btn is-quiet pc-lib-link" onClick={() => actions.library(work.collected!)}>
        <Link2 size={15} /> <span className="pc-lib-name">{work.collected}</span>
        {part && <span className="pc-lib-part">{part}</span>}
      </button>
    </Tip>
  );
}
function WorkDetail({ work, page, actions, showPage }: { work: Work; page: number; actions: MenuActions; showPage: boolean }) {
  useVersion();
  const p = work.pages[page] ?? work.pages[0];
  const m = missing(work).length;
  const collectable = canCollect(work);
  return (
    <div className="pc-detail">
      <img className="pc-detail-thumb" src={`/__thumb/PX/${p.id}/480`} alt="" style={{ aspectRatio: `${p.w} / ${p.h}` }} />
      <div>
        <div className="insp-file-name">{work.title}</div>
        <div className="insp-file-meta">
          <span>{work.postedAt}</span>
          <span>{!collectable ? "动图" : work.pages.length > 1 ? (showPage ? `第 ${page + 1} 页，共 ${work.pages.length} 页` : `${work.pages.length} 页`) : `${p.w} × ${p.h}`}</span>
        </div>
      </div>
      <div className="pc-artist-row">
        <button type="button" className="pc-artist-link" onClick={() => actions.artist(work.artist)}>
          <span className="pc-avatar" aria-hidden="true">{work.artist.name.slice(0, 1)}</span>
          {work.artist.name}
        </button>
        <FollowToggle artist={work.artist} />
      </div>
      <section className="insp-sec">
        <h4>标签</h4>
        <div className="insp-chips">
          {work.tags.map((t) => (
            <span key={t} className="insp-chip">{t}</span>
          ))}
        </div>
      </section>
      <div className="pc-detail-actions">
        {/* 第一格永远是心形（pixiv），第二格永远是图库：有图就是 🔗 图库名，收藏了却没图就是“收进图库”。 */}
        <div className="pc-detail-main">
          <FavoriteButton work={work} actions={actions} primary={!work.bookmarked} />
          {!collectable ? (
            <span className="pc-muted">动图不收进图库</span>
          ) : work.got.size ? (
            <LibraryLink work={work} actions={actions} />
          ) : work.bookmarked ? (
            <button type="button" className="k-btn is-primary" disabled={busy.has(work.id)} onClick={() => actions.collect([work])}>
              <ArrowDownToLine size={15} /> {collectLabel(work)}
            </button>
          ) : null}
        </div>
        {collectable && work.bookmarked && work.got.size > 0 && m > 0 && (
          <button type="button" className="k-btn is-primary" disabled={busy.has(work.id)} onClick={() => actions.collect([work])}>
            <ArrowDownToLine size={15} /> 补收其余 {m} 页
          </button>
        )}
        {collectable && showPage && work.pages.length > 1 && (
          <div className="pc-page-row">
            <span>第 {page + 1} 页</span>
            {work.got.has(page) ? (
              <span className="pc-muted">
                <Check size={14} /> 这一页已收
              </span>
            ) : (
              <button type="button" className="k-btn is-quiet" disabled={busy.has(work.id)} onClick={() => actions.collect([work], [page])}>
                <ArrowDownToLine size={15} /> 只收这一页
              </button>
            )}
          </div>
        )}
        <div className="pc-detail-row">
          {collectable && (
            <button type="button" className="k-btn is-quiet" onClick={() => actions.elsewhere([work])}>收到别处…</button>
          )}
          <Tip label="在 pixiv 打开">
            <button type="button" className="k-icon-btn" aria-label="在 pixiv 打开" onClick={actions.pixiv}>
              <ExternalLink size={16} />
            </button>
          </Tip>
        </div>
      </div>
    </div>
  );
}

function WorksDetail({ works, actions, batch }: { works: Work[]; actions: MenuActions; batch: { done: number; total: number } | null }) {
  useVersion();
  const moving = works.filter((w) => !canCollect(w)).length;
  return (
    <div className="pc-detail">
      <div className="pc-detail-grid">
        {works.slice(0, 9).map((w) => (
          <img key={w.id} src={`/__thumb/PX/${w.pages[0].id}/240`} alt="" />
        ))}
      </div>
      <div>
        <div className="insp-file-name">已选 {works.length} 件</div>
        {moving > 0 && <div className="insp-file-meta">其中 {moving} 件是动图，只在 pixiv 收藏</div>}
      </div>
      <div className="pc-detail-actions">
        <button type="button" className="k-btn is-primary" disabled={!!batch} onClick={() => actions.favorite(works)}>
          <Heart size={15} /> 收藏 {works.length} 件
        </button>
        <div className="pc-detail-row">
          <button type="button" className="k-btn" disabled={!!batch} onClick={() => actions.collect(works)}>收进图库</button>
          <button type="button" className="k-btn is-quiet" disabled={!!batch} onClick={() => actions.elsewhere(works)}>收到别处…</button>
        </div>
      </div>
    </div>
  );
}

/** 托盘里选了几页：先管这几页（只收图），再管整件作品（pixiv 收藏）。 */
function PagesDetail({ work, pages, actions }: { work: Work; pages: number[]; actions: MenuActions }) {
  useVersion();
  const todo = pages.filter((k) => !work.got.has(k));
  return (
    <div className="pc-detail">
      <div className="pc-detail-grid">
        {pages.slice(0, 9).map((k) => (
          <img key={k} src={`/__thumb/PX/${work.pages[k].id}/240`} alt="" />
        ))}
      </div>
      <div>
        <div className="insp-file-name">已选 {pages.length} 页</div>
        <div className="insp-file-meta">
          <span>{work.title}，共 {work.pages.length} 页</span>
        </div>
      </div>
      <div className="pc-detail-actions">
        <button type="button" className="k-btn is-primary" disabled={!todo.length || busy.has(work.id)} onClick={() => actions.collect([work], pages)}>
          <ArrowDownToLine size={15} /> {todo.length ? `收进这 ${pages.length} 页` : "这几页都已收"}
        </button>
        <div className="pc-detail-row">
          <button type="button" className="k-btn is-quiet" onClick={() => actions.elsewhere([work], pages)}>收到别处…</button>
        </div>
      </div>
      <section className="insp-sec">
        <h4>整件作品</h4>
        <div className="pc-detail-main">
          <FavoriteButton work={work} actions={actions} primary={false} />
          <LibraryLink work={work} actions={actions} />
        </div>
      </section>
    </div>
  );
}

function FollowToggle({ artist }: { artist: Artist; quiet?: boolean }) {
  useVersion();
  const toast = useToast();
  const label = artist.followed ? `已关注 ${artist.name}（点一下取消关注）` : `关注 ${artist.name}，新作自动收进「${artist.library}」`;
  return (
    <Tip label={label}>
      <button
        type="button"
        className={artist.followed ? "k-icon-btn pc-follow is-on" : "k-icon-btn pc-follow"}
        aria-pressed={artist.followed}
        aria-label={artist.followed ? "已关注" : "关注"}
        onClick={() => {
          artist.followed = !artist.followed;
          changed();
          toast.show({ title: artist.followed ? `已关注 ${artist.name}，新作会自动收进「${artist.library}」` : `已取消关注 ${artist.name}`, tone: "success" });
        }}
      >
        {artist.followed ? <UserCheck size={17} /> : <UserPlus size={17} />}
      </button>
    </Tip>
  );
}

// ---------- 画师页顶栏：返回 | 身份（头像、名字、关注） | 插画 / 漫画 | 在 pixiv 打开 ----------
function ArtistBar({
  artist,
  kind,
  onKind,
  onBack,
  onPixiv,
}: {
  artist: Artist;
  kind: "illust" | "manga";
  onKind: (k: "illust" | "manga") => void;
  onBack: () => void;
  onFollow: () => void;
  onPixiv: () => void;
}) {
  useVersion();
  const toast = useToast();
  const setLibrary = (name: string) => {
    artist.library = name;
    changed();
    toast.show({ title: `${artist.name} 的新作以后收进「${name}」`, description: "已收的图不动", tone: "success" });
  };
  return (
    <PageSubbar className="pw-subbar pc-artistbar">
      <Tip label="返回画师">
        <button type="button" className="k-icon-btn pc-back" aria-label="返回画师" onClick={onBack}>
          <ArrowLeft size={18} />
        </button>
      </Tip>
      <div className="pc-identity">
        {/* 名字本身就是“在 pixiv 打开”：点名字去 pixiv 上的主页。 */}
        <Tip label="在 pixiv 打开主页">
          <button type="button" className="pc-artist-name" onClick={onPixiv}>
            <span className="pc-artist-name-text">{artist.name}</span>
            <ExternalLink size={14} aria-hidden="true" />
          </button>
        </Tip>
        <FollowToggle artist={artist} quiet={false} />
        {artist.followed && (
          <Menu.Root>
            <Tip label="这位画师的新作自动收进哪个图库">
              <Menu.Trigger className="k-btn is-quiet pc-wide-only pc-lib-chip">
                收进「{artist.library}」 <ChevronDown size={14} />
              </Menu.Trigger>
            </Tip>
            <MenuPopup width={200} label="新作收进">
              {LIBRARIES.map((name) => (
                <MenuCheckboxItem key={name} checked={artist.library === name} onCheckedChange={() => setLibrary(name)}>{name}</MenuCheckboxItem>
              ))}
            </MenuPopup>
          </Menu.Root>
        )}
      </div>
      <div className="pc-artistbar-end">
        <Segmented<"illust" | "manga">
          label="作品类型"
          value={kind}
          onChange={onKind}
          options={[
            { value: "illust", label: "插画" },
            { value: "manga", label: "漫画" },
          ]}
        />
        {artist.followed && (
        <Menu.Root>
          <Menu.Trigger className="k-icon-btn pc-narrow-only" aria-label="更多">
            <MoreHorizontal size={17} />
          </Menu.Trigger>
          <MenuPopup align="end" width={220}>
            {LIBRARIES.map((name) => (
                <MenuCheckboxItem key={name} checked={artist.library === name} onCheckedChange={() => setLibrary(name)}>新作收进「{name}」</MenuCheckboxItem>
              ))}
          </MenuPopup>
        </Menu.Root>
        )}
      </div>
    </PageSubbar>
  );
}

function ArtistPicker({ onArtist }: { onArtist: (a: Artist) => void }) {
  return (
    <div className="pc-artist-picker">
      <p className="pc-hint">原型里的画师页只做了顶栏。选一位画师进去看：</p>
      <div className="pc-artist-grid">
        {artistList.map((a) => (
          <button key={a.id} type="button" className="k-btn" onClick={() => onArtist(a)}>
            <span className="pc-avatar" aria-hidden="true">{a.name.slice(0, 1)}</span>
            {a.name}
          </button>
        ))}
      </div>
    </div>
  );
}


// ---------- 「我的收藏」顶栏：全部 / 没收进图库的；同步到图库 ----------
function BookmarksBar({ view, onView, onSync, onLibrary }: { view: "all" | "missing"; onView: (v: "all" | "missing") => void; onSync: (on: boolean) => void; onLibrary: (name: string) => void }) {
  useVersion();
  return (
    <PageSubbar className="pw-subbar pc-bmbar">
      <Segmented<"all" | "missing">
        label="显示"
        value={view}
        onChange={onView}
        options={[
          { value: "all", label: "全部" },
          { value: "missing", label: "未收进图库" },
        ]}
      />
      <div className="pc-artistbar-end">
        <label className="pc-sync">
          <Switch checked={bookmarkSync.on} onCheckedChange={onSync} label="同步到图库" />
          <span>同步到图库</span>
        </label>
        {bookmarkSync.on && (
          <Menu.Root>
            <Tip label="同步的收藏收进哪个图库">
              <Menu.Trigger className="k-btn is-quiet pc-lib-chip">
                收进「{bookmarkSync.library}」 <ChevronDown size={14} />
              </Menu.Trigger>
            </Tip>
            <MenuPopup align="end" width={200} label="收进">
              {LIBRARIES.map((name) => (
                <MenuCheckboxItem key={name} checked={bookmarkSync.library === name} onCheckedChange={() => onLibrary(name)}>{name}</MenuCheckboxItem>
              ))}
            </MenuPopup>
          </Menu.Root>
        )}
      </div>
    </PageSubbar>
  );
}

/** 打开同步时问一次：以前的收藏要不要也收进来（后端已有：只收以后 / 最近几件 / 全部）。 */
function SyncDialog({ onClose, onConfirm }: { onClose: () => void; onConfirm: (old: "newOnly" | "recent" | "all", count: number) => void }) {
  const [value, setValue] = useState<{ backlog: "newOnly" | "recent" | "all"; recentCount: string }>({ backlog: "newOnly", recentCount: "5" });
  const old = works.filter((w) => w.bookmarked && canCollect(w) && !allIn(w)).length;
  return (
    <DialogShell
      open
      onOpenChange={(o) => !o && onClose()}
      purpose="form"
      title="同步 pixiv 收藏"
      description={`以后在 pixiv 上收藏的，会自动收进「${bookmarkSync.library}」。`}
      footer={
        <DialogFooter>
          <button type="button" className="k-btn" onClick={onClose}>取消</button>
          <button type="button" className="k-btn is-primary" onClick={() => onConfirm(value.backlog, Number(value.recentCount) || 0)}>打开同步</button>
        </DialogFooter>
      }
    >
      <BacklogCards
        name="bookmark-backlog"
        label={`以前的收藏（还有 ${old} 件没收进图库）`}
        value={value}
        onChange={(v) => setValue(v as typeof value)}
        labels={{ newOnly: "不收，只收以后的", recent: "最近", recentUnit: "件", recentLabel: "件数", all: `全部 ${old} 件` }}
      />
    </DialogShell>
  );
}

// ---------- 榜单顶栏：日榜 / 周榜 / 月榜；这个榜要不要每天自动收 ----------
const RANKINGS: { value: "day" | "week" | "month"; label: string }[] = [
  { value: "day", label: "日榜" },
  { value: "week", label: "周榜" },
  { value: "month", label: "月榜" },
];
function RankingBar({ period, r18, onPeriod, onR18, onAuto }: { period: "day" | "week" | "month"; r18: boolean; onPeriod: (p: "day" | "week" | "month") => void; onR18: (on: boolean) => void; onAuto: (on: boolean) => void }) {
  useVersion();
  const name = `${r18 ? "R-18 " : ""}${RANKINGS.find((r) => r.value === period)!.label}`;
  const key = `${r18 ? "r18-" : ""}${period}`;
  return (
    <PageSubbar className="pw-subbar pc-bmbar">
      <Segmented<"day" | "week" | "month"> label="榜单周期" value={period} onChange={onPeriod} options={RANKINGS.map((r) => (r18 && r.value === "month" ? { ...r, disabled: true, tip: "pixiv 没有 R-18 月榜" } : r))} />
      {/* R-18 榜：安全模式开着时不出现（正式程序里由安全模式决定）。pixiv 只有 R-18 日榜、周榜。 */}
      <Segmented<"all" | "r18">
        label="分级"
        value={r18 ? "r18" : "all"}
        onChange={(v) => onR18(v === "r18")}
        options={[
          { value: "all", label: "全年龄" },
          { value: "r18", label: "R-18" },
        ]}
      />
      <div className="pc-artistbar-end">
        {/* 和「我的收藏」同一个说法：同步到图库。 */}
        <Tip label={`${name}更新时，把前 50 名收进「${DEFAULT_LIBRARY}」`}>
          <label className="pc-sync">
            <Switch checked={!!rankingAuto[key]} onCheckedChange={onAuto} label="同步到图库" />
            <span>同步到图库</span>
          </label>
        </Tip>
      </div>
    </PageSubbar>
  );
}
