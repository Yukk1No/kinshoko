import { useCallback, useRef, useState } from "react";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { isLensChanged, workspaceSelectAll } from "../ipc";
import { cardsById, coversSelection, selectedImages } from "./imageSets";
import { PAGE, type BrowserCard, type BrowsePager, type SelectAllCards, type WallProps } from "./wallShared";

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
  const [localSnapshot, setLocalSnapshot] = useState<SelectAllCards>(() => new Map());
  if (localSnapshot.size && !coversSelection(localSnapshot, selected)) setLocalSnapshot(new Map());
  const results = selectAllSnapshot?.cards ?? localSnapshot;
  const setResults = selectAllSnapshot?.setCards ?? setLocalSnapshot;
  const live = useRef({ selected, viewerOpen, onSelectionChange, setResults, results });
  live.current = { selected, viewerOpen, onSelectionChange, setResults, results };
  const pending = useRef<(() => boolean) | null>(null);
  const canActOnSelection = useCallback(() => !pending.current?.(), []);
  const select = (next: Set<string>, closingTray = false) => {
    pending.current = null;
    if (results.size) {
      next = new Set(next);
      for (const card of cards) {
        if (!card.set || (!closingTray && card.set.key === openSet)) continue;
        if (next.has(card.id)) {
          for (const page of card.set.pages) {
            if (selected.has(page.id) || !selected.has(card.id)) next.add(page.id);
          }
        } else if (card.set.key !== openSet && selected.has(card.id)) {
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
  const needsValidation = useCallback((page: BrowserCard[]) => {
    const { selected, results } = live.current;
    if (!selected.size || !results.size) return false;
    const loaded = cardsById(page);
    return [...selected].some((id) => !loaded.has(id));
  }, []);
  const revalidate = useCallback((cards: BrowserCard[]) => {
    const { selected, results, setResults } = live.current;
    if (results.size) setResults(cardsById(selectedImages(cardsById(cards), selected)));
  }, []);

  const selectAll = () => {
    pending.current = null;
    const pick = (cards: BrowserCard[]) => {
      const picked = cardsById(cards);
      live.current.setResults(picked);
      live.current.onSelectionChange(new Set(picked.keys()));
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

  const selectedCards = () =>
    results.size ? selectedImages(results, selected) : shown.filter((card) => selected.has(card.id));

  return {
    select,
    selectAll,
    canActOnSelection,
    needsValidation,
    revalidate,
    actionCards: (cards: BrowserCard[]) => (results.size && selected.has(cards[0]?.id) ? selectedCards() : cards),
    selectedCards,
  };
}
