import { useRef, useState } from "react";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { isLensChanged, workspaceSelectAll } from "../ipc";
import { expandTray } from "./imageSets";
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
  onError: (error: unknown) => void;
}) {
  const [results, setResults] = useState<BrowserCard[]>([]);
  if (!selected.size && results.length) setResults([]);
  const live = useRef({ selected, openSet, viewerOpen, onSelectionChange });
  live.current = { selected, openSet, viewerOpen, onSelectionChange };
  const request = useRef(0);
  const select = (next: Set<string>) => {
    request.current += 1;
    onSelectionChange(next);
  };

  const selectAll = () => {
    if (!query.cursor) return false;
    const id = ++request.current;
    const token = pager.token();
    const current = () =>
      id === request.current && pager.current(token) && live.current.selected === selected && !live.current.viewerOpen;
    void workspaceSelectAll({ ...query, limit: PAGE, knownPlaceholders: [] }, safeMode).then(
      (cards) => {
        if (!current()) return;
        const all = expandTray(cards, live.current.openSet).shown;
        setResults(cards);
        live.current.onSelectionChange(new Set(all.map((card) => card.id)), all);
      },
      (error) => {
        if (current() && !isLensChanged(error)) onError(error);
      },
    );
    return true;
  };

  const completeSelection = (cards: BrowserCard[]) => {
    if (!results.length || cards.length >= selected.size) return cards;
    const seen = new Set(cards.map((card) => card.id));
    return [
      ...cards,
      ...expandTray(results, openSet).shown.filter((card) => selected.has(card.id) && !seen.has(card.id)),
    ];
  };

  return {
    select,
    selectAll,
    completeSelection,
    actionCards: (cards: BrowserCard[]) => (selected.has(cards[0]?.id) ? completeSelection(cards) : cards),
    selectedCards: () => completeSelection(shown.filter((card) => selected.has(card.id))),
  };
}
