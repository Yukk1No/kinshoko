import { use, useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useTranslation } from "react-i18next";
import { isNarrow } from "../shell/paneFit";
import { useToast } from "../ui/Toast";
import { overlayOpen } from "../keymap/overlay";
import type { WorkspaceInspectorState } from "./useWorkspaceInspector";
import type { WorkspaceProps } from "./workspaceProps";
import { SafeIntentContext } from "../shell/safeIntent";
import { type ColorSearch, NO_COLORS } from "../colors/colorSearch";
import type { SearchKeep } from "./useSearchTree";
import type { SearchInput } from "../bindings/SearchInput";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import type { FolderJump } from "../library/FolderDirectory";
import type { TagSearch } from "../library/tagSearch";
import { loadStoredAnchor, saveStoredAnchor } from "../wall/core";
import { focusWallCard } from "../wall/wallFocus";
import { wallAnchorKey } from "../wall/wallShared";
import { doubleClickSettings } from "../wall/doubleClick";
import type { Invalidate } from "./useBrowseResults";
import { leafSelection } from "./localLeaves";
import { useSearchReturn, type SearchSnapshot } from "./useSearchReturn";
import { withSubfolders } from "./useWorkspaceScope";

/** 墙记住的滚动位置。 */
type Anchor = NonNullable<ReturnType<typeof loadStoredAnchor>>;

/** 定位到的图离墙顶留出的空（布局单位），选中框不贴着顶栏。 */
const TARGET_HEADROOM = 12;

type PendingJump = {
  cardId: string;
  scope: string;
  search: string;
  colors: string;
  /** 定位时墙上是查找结果（要等条件解析成树）；为假时墙上没有查找条件。 */
  searched: boolean;
  /** 安全模式开关和它挡到哪一级。 */
  lens: string;
  /** 墙记位置用的存储项、跳转前的值、跳转时写进去的值；返回查找时为空（查找结果不记位置）。 */
  memory: { key: string; previous: Anchor | null; written: Anchor } | null;
};

/**
 * 详情面板点一个文件夹（#519）：浏览范围换到那个图库的那个文件夹，清掉查找条件、离开查看器，这张图仍选中。
 * 定位沿用图片墙记住滚动位置的做法：换范围前先把这张图记成那个范围的位置。
 * 点作者、角色、作品（Q94）：到全部图片按这个标签查找，同样离开查看器、这张图仍选中；查找结果不记位置，
 * 定位与“返回查找”同一条路。跳过去以后给一条带“返回”的轻提示，回到原来的范围（如智能文件夹）和查找。
 */
export function useFolderJump({
  workspaceScope,
  setWorkspaceScope,
  search,
  changeSearch,
  colors,
  changeColors,
  keep,
  invalidate,
  inspector,
  setSelected,
  setSources,
  openReference,
  section,
  onOpenBrowse,
  bodyWidth,
  onPaneOpen,
  host,
  safe,
  safeModeScope,
  hidden,
  status,
}: {
  workspaceScope: WorkspaceScope;
  setWorkspaceScope: (scope: WorkspaceScope) => void;
  search: SearchInput;
  changeSearch: (next: SetStateAction<SearchInput>) => void;
  /** 正在找的颜色：和查找条件一样，跳过去时清掉、返回时放回。 */
  colors: ColorSearch;
  changeColors: (next: ColorSearch) => void;
  keep: SearchKeep;
  invalidate: Invalidate;
  /** 详情面板正在整理的卡片在这里把图片编号换成墙上认的卡片编号。 */
  inspector: WorkspaceInspectorState;
  setSelected: Dispatch<SetStateAction<Set<string>>>;
  setSources: (card: null) => void;
  openReference: (card: null) => void;
  section: WorkspaceProps["section"];
  onOpenBrowse: () => void;
  bodyWidth: number;
  onPaneOpen: (open: boolean) => void;
  host: HTMLElement | null;
  safe: boolean;
  safeModeScope: WorkspaceProps["safeModeScope"];
  hidden: boolean;
  status: WorkspaceStatus | null;
}) {
  const { t } = useTranslation("workspace");
  const toast = useToast();
  const [target, setTarget] = useState<PendingJump | null>(null);
  const focusFrame = useRef(0);
  const focusMoved = useRef(false);
  const openedAt = useRef(Number.NEGATIVE_INFINITY);
  const returnActive = useRef(true);
  returnActive.current = !hidden && section === "browse";
  useEffect(() => () => cancelAnimationFrame(focusFrame.current), []);
  useEffect(() => {
    if (!target) return;
    cancelAnimationFrame(focusFrame.current);
    focusMoved.current = false;
    // 等结果或缩略图时画师已去了别处，即使随后失焦回到 body，也不再接管。
    const moved = () => {
      focusMoved.current = true;
    };
    document.addEventListener("focusin", moved);
    return () => document.removeEventListener("focusin", moved);
  }, [target]);
  const scope = JSON.stringify(workspaceScope);
  const lens = `${safe}/${safeModeScope}/${use(SafeIntentContext)}`;
  // 定位完成前画师换了范围、查找条件或安全模式：这次跳转作废。
  const stale =
    !!target &&
    (target.scope !== scope ||
      target.search !== JSON.stringify(search) ||
      target.colors !== JSON.stringify(colors.list) ||
      target.lens !== lens ||
      (target.memory === null && !returnActive.current));
  /** 没定位到就收场：记给墙的位置换回原来的；墙在那之后自己记过新位置的不动。 */
  const abandon = useCallback(() => {
    if (!target) return;
    const { memory } = target;
    if (memory && JSON.stringify(loadStoredAnchor(memory.key)) === JSON.stringify(memory.written)) {
      // 墙的存储没有“删掉”这个写法：原来没记过位置时直接删。
      if (memory.previous === null) localStorage.removeItem(memory.key);
      else saveStoredAnchor(memory.key, memory.previous);
    }
    setTarget(null);
  }, [target]);
  useEffect(() => {
    if (stale) abandon();
  }, [stale, abandon]);

  /** 回到跳转前的范围和查找，尽量定位到原来那张图。 */
  const restore = ({ search: before, colors: painted, scope: from, cardId, adopt }: SearchSnapshot) => {
    abandon();
    openReference(null);
    setSources(null);
    changeSearch(before);
    changeColors(painted);
    adopt();
    // 墙的结果会换掉，先把焦点交给仍挂着的外框，免得提示退场时带走焦点。
    host?.focus({ preventScroll: true });
    setWorkspaceScope(from);
    invalidate({ kind: "scopeChanged" });
    setSelected(leafSelection(new Set([cardId])));
    setTarget({
      cardId,
      scope: JSON.stringify(from),
      search: JSON.stringify(before),
      colors: JSON.stringify(painted.list),
      searched: before.conditions.length > 0,
      lens,
      memory: null,
    });
  };
  const vocabularyKey = keep.vocabularyKey;
  /** 颜色留着的话，要找的那张图可能不在结果里。 */
  const noColors: ColorSearch = colors.list.length ? { ...NO_COLORS, tolerance: colors.tolerance } : colors;
  const offerReturn = useSearchReturn(
    { workspaceScope, search, colors, lens, vocabularyKey, section, hidden, status },
    restore,
  );

  /** 详情面板里这张图在墙上的卡片（整理中的卡片或选中的某一页）。 */
  const cardOf = (libraryId: string, imageId: string) => {
    const { inspected, selectedCards } = inspector;
    return [...(inspected ? [inspected] : []), ...selectedCards]
      .flatMap((c) => [c, ...(c.set?.pages ?? [])])
      .find((c) => c.sources?.some((s) => s.libraryId === libraryId && s.imageId === imageId));
  };

  const open: FolderJump["open"] = (libraryId, folderId, imageId) => {
    const { inspectorOpen, panelWidth } = inspector;
    const card = cardOf(libraryId, imageId);
    // 点过的那一行随即不再列出，下面的行顶到指针下面：连点的第二下不算数。
    if (!card || performance.now() - openedAt.current < doubleClickSettings().intervalMs) return;
    openedAt.current = performance.now();
    abandon();
    const next = withSubfolders({ kind: "library", libraryId, scope: { kind: "folder", id: folderId } });
    const key = wallAnchorKey(next);
    const previous = loadStoredAnchor(key);
    const written = { id: card.id, delta: -TARGET_HEADROOM };
    saveStoredAnchor(key, written);
    // 只按颜色找时没有要放回的树，照样给返回；什么都没在找就不给。
    const adopt = search.conditions.length > 0 ? keep.hold() : colors.list.length > 0 ? () => {} : null;
    openReference(null);
    setSources(null);
    const cleared = search.conditions.length ? { conditions: [], exact: search.exact } : search;
    if (cleared !== search) changeSearch(cleared);
    changeColors(noColors);
    setWorkspaceScope(next);
    invalidate({ kind: "scopeChanged" });
    // 只有从别处（截图页）跳过来才切页：切页会顺带打开侧栏。窗口窄时浮出的侧栏可能挡住目标图。
    if (section !== "browse") onOpenBrowse();
    if (isNarrow(bodyWidth, inspectorOpen ? panelWidth : 0)) onPaneOpen(false);
    // 放在上面的失效之后：它们会清掉选择。
    setSelected(leafSelection(new Set([card.id])));
    const memory = { key, previous, written };
    setTarget({
      cardId: card.id,
      scope: JSON.stringify(next),
      search: JSON.stringify(cleared),
      colors: "[]",
      searched: false,
      lens,
      memory,
    });
    // 从别的页面跳过来的不给返回：原来那一页回不去。
    // 条件还没解析出来时不给返回：拿不出对得上的结果。
    if (adopt && section === "browse")
      offerReturn(
        { search, colors, scope: workspaceScope, cardId: card.id, adopt },
        { workspaceScope: next, search: cleared, colors: noColors, lens, vocabularyKey, section, hidden, status },
      );
  };

  const searchTag: TagSearch = (libraryId, imageId, catalogIds) => {
    const card = cardOf(libraryId, imageId);
    if (!card || catalogIds.length === 0) return;
    const next: WorkspaceScope = { kind: "all" };
    const wanted: SearchInput = {
      conditions: [{ any: catalogIds.map((id) => ({ kind: "tag", id, dismissed: [] })), negate: false }],
      exact: search.exact,
    };
    openReference(null);
    setSources(null);
    abandon();
    // 已经在全部图片里查这个标签：不重新查，但照样选中并定位这张图（查看器里看的可能是一摞里的某一页，
    // 也可能是从来源按钮打开的另一张）。
    const moving =
      section !== "browse" ||
      colors.list.length > 0 ||
      JSON.stringify([workspaceScope, search]) !== JSON.stringify([next, wanted]);
    // 原来没有查找条件（比如在智能文件夹里）：返回时没有要放回的树。
    const adopt = search.conditions.length > 0 ? keep.hold() : () => {};
    if (moving) {
      changeSearch(wanted);
      changeColors(noColors);
      setWorkspaceScope(next);
      invalidate({ kind: "scopeChanged" });
      if (section !== "browse") onOpenBrowse();
      if (isNarrow(bodyWidth, inspector.inspectorOpen ? inspector.panelWidth : 0)) onPaneOpen(false);
    }
    // 放在上面的失效之后：它们会清掉选择。
    setSelected(leafSelection(new Set([card.id])));
    setTarget({
      cardId: card.id,
      scope: JSON.stringify(next),
      search: JSON.stringify(wanted),
      colors: "[]",
      searched: true,
      lens,
      memory: null,
    });
    // 和点文件夹一样：从别的页面跳过来、原来的条件还没解析出来时不给返回。
    if (moving && adopt && section === "browse")
      offerReturn(
        { search, colors, scope: workspaceScope, cardId: card.id, adopt },
        { workspaceScope: next, search: wanted, colors: noColors, lens, vocabularyKey, section, hidden, status },
        "tag",
      );
  };

  /** 看图取色点“找同色”：离开查看器，到整个图库里只找这一种颜色，给一条能退回来的提示。 */
  const searchColor = (hex: string, cardId: string, title: string) => {
    const next: WorkspaceScope = { kind: "all" };
    const cleared = search.conditions.length ? { conditions: [], exact: search.exact } : search;
    const wanted: ColorSearch = { list: [{ hex, any: false }], cur: 0, tolerance: colors.tolerance };
    openReference(null);
    setSources(null);
    abandon();
    const moving =
      JSON.stringify([workspaceScope, search.conditions, colors.list]) !== JSON.stringify([next, [], wanted.list]);
    if (!moving) return;
    const adopt = search.conditions.length > 0 ? keep.hold() : () => {};
    if (cleared !== search) changeSearch(cleared);
    changeColors(wanted);
    setWorkspaceScope(next);
    invalidate({ kind: "scopeChanged" });
    if (adopt)
      offerReturn(
        { search, colors, scope: workspaceScope, cardId, adopt },
        { workspaceScope: next, search: cleared, colors: wanted, lens, vocabularyKey, section, hidden, status },
        "color",
        title,
      );
  };

  const local = workspaceScope.kind === "library" ? workspaceScope.scope : null;
  const context: FolderJump = {
    current:
      workspaceScope.kind === "library" && (local?.kind === "folder" || local?.kind === "folderTree")
        ? { libraryId: workspaceScope.libraryId, folderId: local.id }
        : null,
    open,
  };

  return {
    context,
    searchTag,
    searchColor,
    // 查找结果里定位（返回查找、点标签查找）：要等条件按现在的查找解析成树，墙上才是查找结果；在那之前墙按
    // 旧条件读到的结果里没有这张图，不算没找到。
    reveal:
      target && !stale && (target.searched ? keep.current : keep.tree.conditions.length === 0) ? target.cardId : null,
    cancel: abandon,
    revealed: (found: boolean | null) => {
      if (!target) return;
      // 读取失败墙自己会说；这里只收场。
      if (found === null) return abandon();
      if (!found && !target.memory) {
        // 原图已不在查找结果里：查找照样回去了，不另说什么。
        setSelected(new Set());
        setTarget(null);
        return;
      }
      if (!found) {
        // 留着记给墙的位置的话，以后每次进这个文件夹都会为这张图翻到末页。
        abandon();
        setSelected(new Set());
        toast.error(t("folderMissing"));
        return;
      }
      // 离开查看器时选择可能收回到整摞：再选一次这一页。
      setSelected(leafSelection(new Set([target.cardId])));
      setTarget(null);
      // 点过的那一行已经不在了，焦点交给墙上的这张图（定位与重画之后）。
      const wall = host?.querySelector("[data-wall-scroller]");
      focusFrame.current = requestAnimationFrame(() => {
        focusFrame.current = requestAnimationFrame(() => {
          if (!returnActive.current || !wall?.isConnected || focusMoved.current || overlayOpen()) return;
          const owner = target.memory ? document.body : host;
          if (document.activeElement === owner) focusWallCard(host, { cardId: target.cardId });
        });
      });
    },
  };
}
