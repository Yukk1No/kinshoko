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
  shown,
  openSet,
  viewerOpen,
  onSelectionChange,
  onSelectAllCardsChange,
  onError,
}: {
  query: Pick<WorkspaceQuery, "scope" | "conditions" | "stackSets" | "cursor">;
  safeMode: boolean;
  pager: BrowsePager;
  selected: ReadonlySet<string>;
  shown: BrowserCard[];
  openSet: string | null;
  viewerOpen: boolean;
  onSelectionChange: WallProps["onSelectionChange"];
  onSelectAllCardsChange: WallProps["onSelectAllCardsChange"];
  onError: (error: unknown) => void;
}) {
  const [results, setResults] = useState<BrowserCard[]>([]);
  if (!selected.size && results.length) setResults([]);
  const live = useRef({ selected, openSet, viewerOpen, onSelectionChange, onSelectAllCardsChange, results });
  live.current = { selected, openSet, viewerOpen, onSelectionChange, onSelectAllCardsChange, results };
  const request = useRef(0);
  const publishSnapshot = useCallback((cards: BrowserCard[]) => {
    setResults(cards);
    live.current.onSelectAllCardsChange?.(cards);
  }, []);
  const select = (next: Set<string>) => {
    request.current += 1;
    const remaining = results.filter((card) => selected.has(card.id) && next.has(card.id));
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
    const id = ++request.current;
    const pick = (cards: BrowserCard[]) => {
      publishSnapshot(cards);
      live.current.onSelectionChange(new Set(cards.map((card) => card.id)));
    };
    if (!query.cursor) {
      pick(shown);
      return true;
    }
    const token = pager.token();
    const current = () =>
      id === request.current && pager.current(token) && live.current.selected === selected && !live.current.viewerOpen;
    void workspaceSelectAll({ ...query, limit: PAGE, knownPlaceholders: [] }, safeMode).then(
      (cards) => {
        if (!current()) return;
        pick(expandTray(cards, live.current.openSet).shown);
      },
      (error) => {
        if (current() && !isLensChanged(error)) onError(error);
      },
    );
    return true;
  };

  const picked = expandTray(results, openSet).shown;
  const completeSelection = (cards: BrowserCard[]) => resolveSelectedCards(cards, picked, selected);

  return {
    select,
    selectAll,
    needsValidation,
    revalidate,
    actionCards: (cards: BrowserCard[]) => (selected.has(cards[0]?.id) ? completeSelection(cards) : cards),
    selectedCards: () => completeSelection(shown.filter((card) => selected.has(card.id))),
  };
}
