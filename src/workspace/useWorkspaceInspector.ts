import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction, useMemo } from "react";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceCard as SourcesCard } from "../bindings/WorkspaceCard";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { useInspectorDrag } from "../shell/InspectorFrame";
import type { BrowserCard } from "../wall/Wall";
import { isLeafSelection, leafSelection } from "./localLeaves";
import { splitByLibrary, type LibraryShare } from "./splitByLibrary";
import { pagesOf, stackHolding, viewedPage } from "../wall/imageSets";
import type { SelectionSummary } from "../bindings/SelectionSummary";

export type InspectorContent = string | ReadonlySet<string>;

type IndexedCard = {
  card: BrowserCard;
  order: number;
  topLevel: boolean;
};

const EMPTY_CARDS: BrowserCard[] = [];

function lookupSelected(cardIndex: ReadonlyMap<string, IndexedCard>, selected: ReadonlySet<string>): BrowserCard[] {
  if (selected.size === 0) return EMPTY_CARDS;
  if (selected.size === 1) {
    const id = selected.values().next().value;
    const entry = id ? cardIndex.get(id) : undefined;
    return entry ? [entry.card] : EMPTY_CARDS;
  }
  const matched: IndexedCard[] = [];
  for (const id of selected) {
    const entry = cardIndex.get(id);
    if (entry) matched.push(entry);
  }
  if (matched.length > 1) matched.sort((a, b) => a.order - b.order);
  return matched.map((entry) => entry.card);
}

// A source is identified by one image. A wall selection can be read back in a
// different order while the same draft is open.
export function sameInspectorContent(previous: InspectorContent | null, next: InspectorContent): boolean {
  if (previous === next) return true;
  if (previous === null || typeof previous === "string" || typeof next === "string" || previous.size !== next.size)
    return false;
  for (const id of next) if (!previous.has(id)) return false;
  return true;
}

/** 详情面板（#98）：整理哪些图、是否打开、宽度与开合过渡。 */
export function useWorkspaceInspector({
  selected,
  setSelected,
  loadedCards,
  frozen,
  workspaceScope,
  sources,
  setSources,
  hidden,
  viewing,
  inspectorWidth,
  inspectorShown,
  onInspectorShown,
}: {
  selected: Set<string>;
  setSelected: Dispatch<SetStateAction<Set<string>>>;
  loadedCards: BrowserCard[];
  frozen?: SelectionSummary;
  workspaceScope: WorkspaceScope;
  sources: WorkspaceCard | null;
  setSources: Dispatch<SetStateAction<WorkspaceCard | null>>;
  hidden: boolean;
  viewing: BrowserCard | null;
  inspectorWidth?: number;
  /** 详情面板是否打开：只由画师亲手开合，选择图片不改变它，所以点图时图片墙不会重排。 */
  inspectorShown: boolean;
  onInspectorShown: (open: boolean) => void;
}) {
  // 详情面板（#98）：明确打开的多来源整理优先；否则显示当前选择的整理。开合与选择无关。
  // 详情面板整理哪个图库（ADR-0008，#113）：范围是某个图库时就是它；“全部图片”下选中的图都只有同一个图库的
  // 来源时是那个库。单选、多选都可以整理任何一个图库（#422）；单选一张有几份来源的图、定不下图库时，走下面的来源整理；
  // 多选定不下图库时面板内容留空，宽度不变，选择的反馈在多选悬浮栏。
  // 一摞收着的各页（#418）也算已读：查看器走到它们时，详情面板整理的是正在看的这一页。
  const cardIndex = useMemo(() => {
    const byId = new Map<string, IndexedCard>();
    let order = 0;
    for (const card of loadedCards) {
      if (!byId.has(card.id)) {
        byId.set(card.id, { card, order: order++, topLevel: true });
      }
      if (card.set) {
        for (const page of card.set.pages) {
          if (!byId.has(page.id)) {
            byId.set(page.id, { card: page as BrowserCard, order: order++, topLevel: false });
          }
        }
      }
    }
    return byId;
  }, [loadedCards]);
  // 墙上选中整摞时（#418）整理它的全部页：加标签、移文件夹、删除都作用于每一页，多选悬浮栏报的是张数。
  // 查看器开着时只整理正在看的这一页，即使它是封面。
  const previousView = useRef<BrowserCard | undefined>(undefined);
  const found = viewing ? cardIndex.get(viewing.id)?.card : undefined;
  if (found || previousView.current?.id !== viewing?.id) previousView.current = found;
  const viewed = previousView.current;
  const readCards = useMemo(() => {
    if (viewing) return viewed ? [viewedPage(viewed)] : EMPTY_CARDS;
    if (frozen) {
      if (frozen.count !== 1) return EMPTY_CARDS;
      const id = selected.values().next().value;
      const match = id ? cardIndex.get(id)?.card : undefined;
      return match ? [viewedPage(match)] : EMPTY_CARDS;
    }
    // A closed stack can be selected as a row or as individual selected leaves.
    const matched = lookupSelected(cardIndex, selected);
    if (matched.length === 0) return EMPTY_CARDS;
    const leafOnly = isLeafSelection(selected);
    const leaves = new Map<string, BrowserCard>();
    for (const card of matched) {
      for (const leaf of leafOnly ? [viewedPage(card)] : pagesOf([card])) leaves.set(leaf.id, leaf);
    }
    return [...leaves.values()];
  }, [viewing, viewed, frozen, selected, cardIndex]);
  // 列表重读期间选中的图暂时不在已读卡片里：沿用这组选择上次读到的卡片，面板不变空，等修剪选择后再定。
  const lastSelection = useRef<{ selected: ReadonlySet<string>; cards: BrowserCard[] } | null>(null);
  if (!viewing && readCards.length) lastSelection.current = { selected, cards: readCards };
  const selectedCards =
    frozen || viewing || readCards.length
      ? readCards
      : lastSelection.current && sameInspectorContent(lastSelection.current.selected, selected)
        ? lastSelection.current.cards
        : EMPTY_CARDS;
  const stack = useMemo(() => {
    if (viewing || frozen || sources || selected.size !== 1 || isLeafSelection(selected)) return undefined;
    const id = selected.values().next().value;
    if (!id) return undefined;
    const entry = cardIndex.get(id);
    return entry?.topLevel ? entry.card : undefined;
  }, [viewing, frozen, sources, selected, cardIndex]);
  const soleLibrary = selectedCards[0]?.sources?.length === 1 ? selectedCards[0].sources[0].libraryId : null;
  const selectionLibrary =
    "libraryId" in workspaceScope
      ? workspaceScope.libraryId
      : frozen
        ? frozen.soleLibrary
        : soleLibrary &&
            selectedCards.every((card) => card.sources?.length === 1 && card.sources[0].libraryId === soleLibrary)
          ? soleLibrary
          : null;
  const eligible = (frozen?.count ?? selected.size) > 0 && selectionLibrary !== null;
  // 选中一张在几个图库各有一份的图时，详情面板显示它的来源整理（卡片上的来源按钮同样可打开）。
  const selectedSourceCard =
    !eligible && (frozen?.count ?? selected.size) === 1
      ? (selectedCards.find((card) => card.sources?.length && card.libraryId && card.imageId) as
          | SourcesCard
          | undefined)
      : undefined;
  // 钉图菜单打开的那一份不是图片墙上代表这张图的那一份：详情跟着查看器正在看的这一份。
  const viewedCopy =
    viewing &&
    selected.size === 1 &&
    selectedCards[0]?.id === viewing.id &&
    viewing.libraryId !== selectedCards[0].libraryId
      ? (viewing as WorkspaceCard)
      : undefined;
  const inspected = sources ?? viewedCopy ?? selectedSourceCard ?? null;
  const inspectorContent = inspected !== null || eligible;
  // 详情面板整理的那个图库里的选中图。
  const panelIds = useMemo(() => {
    const ids: string[] = [];
    if (selectionLibrary === null) return ids;
    for (const card of selectedCards) {
      for (const source of card.sources ?? []) {
        if (source.libraryId === selectionLibrary && !source.unavailable) ids.push(source.imageId);
      }
    }
    return ids;
  }, [selectedCards, selectionLibrary]);
  // 选中的图不在同一个图库：按图库分开，画师挑一个留下。全选没有读到每张卡片，分不开，只说明原因。
  const total = frozen?.count ?? selected.size;
  const across = useMemo(() => {
    if (viewing || total < 2 || selectionLibrary !== null) return null;
    if (frozen) return { count: total, shares: [], several: 0 };
    if (selectedCards.length < 2) return null;
    const leaves = isLeafSelection(selected);
    const picked = leaves
      ? selectedCards.map((card) => ({ id: card.id, cards: [card] }))
      : lookupSelected(cardIndex, selected).map((card) => ({ id: card.id, cards: pagesOf([card]) }));
    return { count: selectedCards.length, ...splitByLibrary(picked) };
  }, [viewing, total, selectionLibrary, frozen, selectedCards, selected, cardIndex]);
  /** 只留这个图库的图。 */
  const keepShare = useCallback(
    (share: LibraryShare) => {
      const ids = new Set(share.ids);
      setSelected(isLeafSelection(selected) ? leafSelection(ids) : ids);
    },
    [selected, setSelected],
  );
  /** 来源整理是查看器为墙外那张图打开的（不是画师点来源按钮打开的）。 */
  const viewedSources = useRef(false);
  const viewingOutside = viewedSources.current && sources !== null;
  const inspectorOpen = inspectorShown && !hidden;
  /**
   * 查看器里的详情侧栏跟着正在看的图（#179）：打开或换图时选择改为这一张。不在图片墙上的图
   * （钉图菜单“在 Kinshoko 中打开”）走来源整理。
   */
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在打开查看器或换图时同步选择；墙上的卡片只在那一刻读
  useEffect(() => {
    if (!viewing) {
      // 离开查看器：为墙外那张图打开的来源整理随之收起。
      if (viewedSources.current) {
        viewedSources.current = false;
        setSources(null);
      }
      // 最后看的是收在一摞里的页（#418）：墙上看不见它，选择回到这一摞。
      setSelected((previous) => {
        const stack = previous.size === 1 ? stackHolding(loadedCards, previous.values().next().value!) : null;
        return stack ? new Set([stack]) : previous;
      });
      return;
    }
    viewedSources.current = false;
    if (!viewed) {
      if (viewing.libraryId && viewing.imageId && viewing.sources?.length) {
        viewedSources.current = true;
        setSources(viewing as WorkspaceCard);
      }
      return;
    }
    setSources(null);
    setSelected((previous) => (previous.size === 1 && previous.has(viewing.id) ? previous : new Set([viewing.id])));
  }, [viewing]);
  const [inspectorElement, setInspectorElement] = useState<HTMLElement | null>(null);
  // 拖动边缘时图片墙不逐帧重排，松手后重排一次（#157）。
  const rawDrag = useInspectorDrag(inspectorWidth);
  const drag = useMemo(
    () => ({ width: rawDrag.width, resizing: rawDrag.resizing, preview: rawDrag.preview }),
    [rawDrag.width, rawDrag.resizing, rawDrag.preview],
  );
  const panelWidth = drag.width;
  /** 收起面板。墙外那张图的来源整理留着：再打开时还是它，不露出图片墙上的选择。 */
  const closeInspector = useCallback(() => {
    if (!viewingOutside) setSources(null);
    onInspectorShown(false);
  }, [viewingOutside, setSources, onInspectorShown]);
  /** 卡片的来源按钮与右键“查看来源”：明确要看，面板随之打开并留着。 */
  const openSources = useCallback(
    (card: WorkspaceCard) => {
      setSources(card);
      onInspectorShown(true);
    },
    [setSources, onInspectorShown],
  );
  /** 来源整理自己要关闭（Esc、安全模式下改成成人分级）：明确打开的让位，选择打开的取消选择。 */
  const closeSources = useCallback(
    (clearSelection: () => void) => {
      if (viewingOutside) onInspectorShown(false);
      else if (sources) setSources(null);
      else clearSelection();
    },
    [viewingOutside, sources, setSources, onInspectorShown],
  );
  /** 顶栏按钮、I 键、查看器 dock 与右键菜单：显示或隐藏详情面板。 */
  const toggleInspector = useCallback(() => {
    if (inspectorOpen) closeInspector();
    else onInspectorShown(true);
  }, [inspectorOpen, closeInspector, onInspectorShown]);

  const imageSet = useMemo(
    () =>
      stack?.set && (selectionLibrary || stack.libraryId)
        ? { libraryId: selectionLibrary ?? stack.libraryId!, setKey: stack.set.key }
        : null,
    [stack, selectionLibrary],
  );

  return useMemo(
    () => ({
      frozen,
      selected,
      selectionLibrary,
      selectedCards,
      imageSet,
      eligible,
      inspected,
      inspectorContent,
      panelIds,
      across,
      keepShare,
      inspectorOpen,
      inspectorElement,
      setInspectorElement,
      drag,
      panelWidth,
      closeInspector,
      openSources,
      closeSources,
      toggleInspector,
    }),
    [
      frozen,
      selected,
      selectionLibrary,
      selectedCards,
      imageSet,
      eligible,
      inspected,
      inspectorContent,
      panelIds,
      across,
      keepShare,
      inspectorOpen,
      inspectorElement,
      drag,
      panelWidth,
      closeInspector,
      openSources,
      closeSources,
      toggleInspector,
    ],
  );
}

export type WorkspaceInspectorState = ReturnType<typeof useWorkspaceInspector>;
