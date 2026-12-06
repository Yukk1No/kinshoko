import { useCallback, useRef, useState } from "react";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { isLensChanged } from "../ipc";
import { workspaceSelection } from "../ipc/workspaceSelection";
import { cardsById, coversSelection, selectedImages } from "./imageSets";
import type { BrowserCard, BrowsePager, SelectAllCards, WallProps } from "./wallShared";

type SelectAllRequest = { isCurrent: () => boolean; picked?: ReadonlySet<string> };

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
  onSelectAllStart,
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
  onSelectAllStart: WallProps["onSelectAllStart"];
  selectAllSnapshot: WallProps["selectAllSnapshot"];
  onError: (error: unknown) => void;
}) {
  const [localSnapshot, setLocalSnapshot] = useState<SelectAllCards>(() => new Map());
  if (localSnapshot.size && !coversSelection(localSnapshot, selected)) setLocalSnapshot(new Map());
  const results = selectAllSnapshot?.cards ?? localSnapshot;
  const setResults = selectAllSnapshot?.setCards ?? setLocalSnapshot;
  const live = useRef({ selected, viewerOpen, onSelectionChange, setResults, results });
  live.current = { selected, viewerOpen, onSelectionChange, setResults, results };
  const pending = useRef<SelectAllRequest | null>(null);
  const pendingSelectAll = () => (pending.current?.isCurrent() ? pending.current : null);
  const canActOnSelection = useCallback(() => !pending.current?.isCurrent(), []);
  const select = (next: Set<string>) => {
    pending.current = null;
    if (results.size) {
      next = new Set(next);
      for (const card of cards) {
        if (!card.set || card.set.key === openSet) continue;
        if (next.has(card.id)) {
          for (const page of card.set.pages) {
            if (selected.has(page.id) || !selected.has(card.id)) next.add(page.id);
          }
        } else if (selected.has(card.id)) {
          for (const page of card.set.pages) next.delete(page.id);
        }
      }
      const loaded = cardsById(cards);
      setResults(
        new Map(
          [...next].flatMap((id) => {
            const card = results.get(id) ?? loaded.get(id);
            return card ? [[id, card]] : [];
          }),
        ),
      );
    }
    onSelectionChange(next);
  };
  const missingSelection = useCallback((page: BrowserCard[]) => {
    const { selected, results } = live.current;
    if (!selected.size || !results.size) return [];
    const loaded = cardsById(page);
    return [...selected].filter((id) => !loaded.has(id));
  }, []);
  const revalidate = useCallback((cards: BrowserCard[]) => {
    const { selected, results, setResults } = live.current;
    if (results.size) setResults(cardsById(selectedImages(cardsById(cards), selected)));
  }, []);

  const selectAll = (limitPrefetchWhile: (active: () => boolean) => (() => void) | undefined) => {
    pending.current = null;
    const pick = (picked: SelectAllCards) => {
      const ids = new Set(picked.keys());
      live.current.setResults(picked);
      live.current.onSelectionChange(ids);
      return ids;
    };
    if (!query.cursor) {
      pick(cardsById(cards));
      return true;
    }
    onSelectAllStart?.();
    const token = pager.token();
    const request: SelectAllRequest = {
      isCurrent: () =>
        pending.current === request &&
        pager.current(token) &&
        live.current.selected === selected &&
        !live.current.viewerOpen,
    };
    pending.current = request;
    const resumePrefetch = limitPrefetchWhile(request.isCurrent);
    const finish = () => {
      const accept = request.isCurrent();
      if (pending.current === request) pending.current = null;
      return accept;
    };
    void workspaceSelection({ ...query, limit: 4096, knownPlaceholders: [] }, safeMode, request.isCurrent)
      .then(
        (cards) => {
          if (!finish() || !cards) return;
          request.picked = pick(cards);
        },
        (error) => {
          if (finish() && !isLensChanged(error)) onError(error);
        },
      )
      .finally(resumePrefetch);
    return true;
  };

  const selectedCards = () =>
    results.size ? selectedImages(results, selected) : shown.filter((card) => selected.has(card.id));

  return {
    select,
    selectAll,
    canActOnSelection,
    pendingSelectAll,
    preserveTraySelection: results.size > 0,
    missingSelection,
    revalidate,
    actionCards: (cards: BrowserCard[]) => (results.size && selected.has(cards[0]?.id) ? selectedCards() : cards),
    selectedCards,
  };
}
