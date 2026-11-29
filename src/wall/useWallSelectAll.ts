import { useCallback, useRef, useState } from "react";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { isLensChanged, workspaceSelectAll } from "../ipc";
import { expandTray, pagesOf, resolveSelectedCards, revalidateSelectedCards } from "./imageSets";
import { PAGE, type BrowserCard, type BrowsePager, type WallProps } from "./wallShared";

export function useWallSelectAll({
  query,
  safeMode,
  pager,
  selected,
  cards,
  shown,
  openSet,
  viewerOpen,
  onSelectionChange,
  selectAllSnapshot,
  onError,
}: {
  query: Pick<WorkspaceQuery, "scope" | "conditions" | "stackSets" | "cursor">;
  safeMode: boolean;
  pager: BrowsePager;
  selected: ReadonlySet<string>;
  cards: BrowserCard[];
  shown: BrowserCard[];
  openSet: string | null;
  viewerOpen: boolean;
  onSelectionChange: WallProps["onSelectionChange"];
  selectAllSnapshot: WallProps["selectAllSnapshot"];
  onError: (error: unknown) => void;
}) {
  const [localSnapshot, setLocalSnapshot] = useState<BrowserCard[]>([]);
  if (!selected.size && localSnapshot.length) setLocalSnapshot([]);
  const results = selectAllSnapshot?.cards ?? localSnapshot;
  const setResults = selectAllSnapshot?.setCards ?? setLocalSnapshot;
  const live = useRef({ selected, openSet, viewerOpen, onSelectionChange, setResults, results });
  live.current = { selected, openSet, viewerOpen, onSelectionChange, setResults, results };
  const pending = useRef<(() => boolean) | null>(null);
  const publishSnapshot = useCallback((cards: BrowserCard[]) => {
    live.current.setResults(cards);
  }, []);
  const select = (next: Set<string>, closingTray = false) => {
    pending.current = null;
    const remaining = results.filter((card) => selected.has(card.id) && next.has(card.id));
    const tray = !closingTray && openSet !== null ? cards.find((card) => card.set?.key === openSet) : undefined;
    const index = tray ? remaining.findIndex((card) => card.id === tray.id) : -1;
    if (tray?.set && index >= 0) {
      const picked = remaining[index];
      const membership = new Map((picked.set?.pages ?? [tray.set.pages[0]]).map((page) => [page.id, page]));
      let changed = false;
      for (const page of tray.set.pages) {
        if (selected.has(page.id) === next.has(page.id)) continue;
        if (next.has(page.id)) {
          if (membership.has(page.id)) continue;
          membership.set(page.id, page);
          changed = true;
        } else if (membership.delete(page.id)) changed = true;
      }
      if (changed) {
        const pages = tray.set.pages.flatMap(({ id }) => {
          const page = membership.get(id);
          membership.delete(id);
          return page ? [page] : [];
        });
        pages.push(...membership.values());
        const { set: _, ...cover } = picked;
        remaining[index] = pages.length > 1 ? { ...cover, set: { key: tray.set.key, pages } } : cover;
        publishSnapshot(remaining);
        onSelectionChange(next);
        return;
      }
    }
    if (remaining.length !== results.length) publishSnapshot(remaining);
    onSelectionChange(next);
  };
  const needsValidation = useCallback((page: BrowserCard[]) => {
    const { selected, results } = live.current;
    if (!selected.size || !results.length) return false;
    const loaded = new Set(pagesOf(page).map((card) => card.id));
    return pagesOf(results.filter((card) => selected.has(card.id))).some((card) => !loaded.has(card.id));
  }, []);
  const revalidate = useCallback(
    (cards: BrowserCard[]) => {
      const { selected, results } = live.current;
      if (results.length) publishSnapshot(revalidateSelectedCards(results, cards, selected));
    },
    [publishSnapshot],
  );

  const selectAll = () => {
    pending.current = null;
    const pick = (cards: BrowserCard[]) => {
      publishSnapshot(cards);
      const visible = expandTray(cards, live.current.openSet).shown;
      live.current.onSelectionChange(new Set(visible.map((card) => card.id)));
    };
    if (!query.cursor) {
      pick(cards);
      return true;
    }
    const token = pager.token();
    const current = () =>
      pending.current === current &&
      pager.current(token) &&
      live.current.selected === selected &&
      !live.current.viewerOpen;
    pending.current = current;
    const finish = () => {
      const accept = current();
      if (pending.current === current) pending.current = null;
      return accept;
    };
    void workspaceSelectAll({ ...query, limit: PAGE, knownPlaceholders: [] }, safeMode).then(
      (cards) => {
        if (!finish()) return;
        pick(cards);
      },
      (error) => {
        if (finish() && !isLensChanged(error)) onError(error);
      },
    );
    return true;
  };

  const completeSelection = (cards: BrowserCard[]) => resolveSelectedCards(cards, results, selected);

  return {
    select,
    selectAll,
    isSelectAllPending: () => pending.current?.() ?? false,
    needsValidation,
    revalidate,
    actionCards: (cards: BrowserCard[]) => (selected.has(cards[0]?.id) ? completeSelection(cards) : cards),
    selectedCards: () => completeSelection(shown.filter((card) => selected.has(card.id))),
  };
}
