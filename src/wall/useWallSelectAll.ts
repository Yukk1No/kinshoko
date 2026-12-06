import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { FrozenSelection } from "../workspace/frozenSelection";
import { isLeafSelection, leafSelection } from "../workspace/localLeaves";
import { pagesOf } from "./imageSets";
import type { BrowserCard, BrowsePager, WallProps } from "./wallShared";

const idsOf = (cards: BrowserCard[]) => pagesOf(cards).map((card) => card.id);
type Request = { isCurrent: () => boolean; picked?: ReadonlySet<string> };

export function useWallSelectAll(o: {
  query: Pick<WorkspaceQuery, "scope" | "conditions" | "stackSets" | "cursor">;
  safeMode: boolean;
  pager: BrowsePager;
  selected: ReadonlySet<string>;
  cards: BrowserCard[];
  shown: BrowserCard[];
  total: number | null;
  visibleId: () => string | null;
  openSet: string | null;
  viewerOpen: boolean;
  onSelectionChange: WallProps["onSelectionChange"];
  onSelectAllStart: WallProps["onSelectAllStart"];
  frozenSelection?: FrozenSelection;
  onError: (error: unknown) => void;
}) {
  const [standalone] = useState(() => new FrozenSelection());
  const frozen = o.frozenSelection ?? standalone;
  frozen.onError = o.onError;
  const live = useRef(o);
  live.current = o;
  const windowStart = useRef(0);
  const windowIds = (cards: BrowserCard[]) => {
    if (cards.length <= 1500) return idsOf(cards);
    const id = live.current.visibleId();
    const row = id ? cards.findIndex((c) => c.id === id || c.set?.pages.some((p) => p.id === id)) : 0;
    windowStart.current = Math.max(0, Math.floor(row / 500) * 500 - 500);
    return idsOf(cards.slice(windowStart.current, windowStart.current + 1500));
  };
  const pending = useRef<Request | null>(null);
  const modifiers = useRef({ additive: false, range: false });
  const capture = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; target: EventTarget | null }) => {
    modifiers.current = {
      additive: e.ctrlKey || e.metaKey || (e.target instanceof Element && !!e.target.closest(".card-check")),
      range: e.shiftKey,
    };
  };
  useLayoutEffect(
    () => () => {
      pending.current = null;
      frozen.clear(live.current.safeMode);
    },
    [frozen],
  );
  const publish = (ids: Set<string>) => {
    if (!o.frozenSelection) live.current.onSelectionChange(ids);
  };

  const select = (next: Set<string>) => {
    pending.current = null;
    const value = frozen.snapshot();
    const { additive, range } = modifiers.current;
    if (value && (additive || range)) {
      const included: BrowserCard[] = [];
      const excluded: string[] = [];
      for (const card of o.shown) {
        if (next.has(card.id) === o.selected.has(card.id)) continue;
        const leaves = pagesOf([card]);
        if (next.has(card.id)) included.push(...leaves);
        else excluded.push(...leaves.map((p) => p.id));
      }
      if (range && !additive && (o.openSet || !value.originalRows)) {
        const rows = o.shown.filter((card) => next.has(card.id));
        const ids = rows.flatMap((card) => (card.set?.key === o.openSet ? [card.id] : idsOf([card])));
        void frozen.freeze(
          { ...value.query, cursor: null },
          o.safeMode,
          () => windowIds(live.current.cards),
          () => !live.current.viewerOpen,
          { seed: { kind: "ids", ids } },
        );
        return;
      }
      const changed =
        range && !additive
          ? {
              kind: "range" as const,
              revision: value.summary.revision,
              edit: "replace" as const,
              anchor: o.cards.findIndex((c) => next.has(c.id)),
              target: o.cards.findLastIndex((c) => next.has(c.id)),
            }
          : {
              kind: "sources" as const,
              excluded,
              included: included.map((c) => ({ contentId: c.id, imageId: c.imageId, libraryId: c.libraryId })),
            };
      void frozen
        .sync(windowIds(o.cards), o.safeMode, changed)
        .then(() => publish(frozen.snapshot()?.members ?? new Set()));
      return;
    }
    const wasLocalAll = isLeafSelection(o.selected);
    if (wasLocalAll && (additive || range)) {
      for (const card of o.cards) {
        if (!card.set || card.set.key === o.openSet) continue;
        if (o.selected.has(card.id) === next.has(card.id)) continue;
        for (const page of card.set.pages) {
          if (next.has(card.id)) next.add(page.id);
          else next.delete(page.id);
        }
      }
    }
    if (wasLocalAll && (additive || range)) leafSelection(next);
    frozen.clear(o.safeMode);
    o.onSelectionChange(next);
  };

  const selectAll = (limitWhile: (current: () => boolean) => (() => void) | undefined) => {
    const { query, safeMode, pager, cards } = live.current;
    pending.current = null;
    if (!query.cursor && (o.total ?? cards.length) <= 1500) {
      frozen.clear(safeMode);
      const ids = new Set(idsOf(cards));
      leafSelection(ids);
      o.onSelectionChange(ids);
      return true;
    }
    o.onSelectAllStart?.();
    const token = pager.token();
    const request: Request = {
      isCurrent: () => pending.current === request && pager.current(token) && !live.current.viewerOpen,
    };
    pending.current = request;
    const resume = limitWhile(request.isCurrent);
    void frozen
      .freeze(
        { ...query, knownPlaceholders: [], limit: 500 },
        safeMode,
        () => windowIds(live.current.cards),
        request.isCurrent,
        {
          expected: o.total ?? undefined,
          beforePublish: (members) => {
            request.picked = members;
          },
        },
      )
      .then(() => {
        if (pending.current !== request) return;
        request.picked = frozen.snapshot()?.members;
        pending.current = null;
        if (request.picked) publish(frozen.snapshot()!.members);
      })
      .finally(resume);
    return true;
  };
  const page = useCallback(
    (cards: BrowserCard[], append: boolean, all: BrowserCard[], more: string | null) => {
      const o = live.current;
      if (!frozen.snapshot() && !frozen.busy() && !append && more && o.selected.size) {
        const visible = new Set(windowIds(all));
        if ([...o.selected].some((id) => !visible.has(id))) {
          const ids = isLeafSelection(o.selected)
            ? [...o.selected]
            : idsOf(o.shown.filter((c) => o.selected.has(c.id)));
          const token = o.pager.token();
          void frozen.freeze(
            { ...o.query, cursor: null, limit: 500, knownPlaceholders: [] },
            o.safeMode,
            () => [...visible],
            () => o.pager.current(token) && !live.current.viewerOpen,
            { seed: { kind: "ids", ids } },
          );
        }
        return;
      }
      if (!frozen.snapshot()) return;
      void frozen
        .sync(
          all.length <= 1500 ? idsOf(cards) : windowIds(all),
          live.current.safeMode,
          append ? undefined : { kind: "reproject" },
          append && all.length <= 1500,
        )
        .then(() => {
          if (!live.current.frozenSelection) live.current.onSelectionChange(frozen.snapshot()?.members ?? new Set());
        });
    },
    [frozen],
  );
  const scroll = () => {
    if (!frozen.snapshot() || o.cards.length <= 1500) return;
    const before = windowStart.current;
    const ids = windowIds(o.cards);
    if (windowStart.current !== before) void frozen.sync(ids, o.safeMode);
  };
  const selectedCards = () =>
    (isLeafSelection(o.selected) ? pagesOf(o.cards) : o.shown).filter((c) => o.selected.has(c.id));
  return {
    capture,
    scroll,
    select,
    selectAll,
    page,
    selectedCards,
    frozen,
    canActOnSelection: useCallback(() => !(pending.current?.isCurrent() || frozen.busy()), [frozen]),
    pendingSelectAll: () => (pending.current?.isCurrent() ? pending.current : null),
    preserveTraySelection: !!frozen.snapshot() || isLeafSelection(o.selected),
    actionCards: (cards: BrowserCard[]) =>
      isLeafSelection(o.selected) && o.selected.has(cards[0]?.id) ? selectedCards() : cards,
  };
}
