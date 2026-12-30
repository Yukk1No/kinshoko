import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { FrozenSelection } from "../workspace/frozenSelection";
import { isLeafSelection, leafSelection } from "../workspace/localLeaves";
import type { WallSelectionConfig, WallViewportInfo } from "./core/types";
import { visible } from "./core/layout";
import { memberWindow, sourceEdits, wallSpan } from "./selectionSpan";
import { pagesOf, selectedWallCards } from "./imageSets";
import type { BrowserCard, BrowsePager, WallProps } from "./wallShared";

const idsOf = (cards: BrowserCard[]) => pagesOf(cards).map((card) => card.id);
type Request = { isCurrent: () => boolean; picked?: ReadonlySet<string> };

export function useWallSelectAll(o: {
  query: Pick<WorkspaceQuery, "scope" | "conditions" | "stackSets" | "cursor" | "colors" | "paletteVersion">;
  safeMode: boolean;
  pager: BrowsePager;
  selected: ReadonlySet<string>;
  cards: BrowserCard[];
  shown: BrowserCard[];
  total: number | null;
  openSet: string | null;
  trayIds: ReadonlySet<string>;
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
  const windowIds = useCallback((cards: BrowserCard[]) => {
    return memberWindow(cards, live.current.openSet, windowStart.current);
  }, []);
  const pending = useRef<Request | null>(null);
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
    frozen.clear(o.safeMode);
    o.onSelectionChange(next);
  };

  const span: NonNullable<WallSelectionConfig<BrowserCard>["onSpan"]> = (a, b, edit) => {
    const value = frozen.snapshot();
    const part = wallSpan(o.cards, o.shown, o.openSet, a, b);
    if (!value && part.size + (edit === "replace" ? 0 : o.selected.size) <= 1500) {
      if (!isLeafSelection(o.selected)) return false;
      const next = edit === "replace" ? new Set<string>() : new Set(o.selected);
      const include = edit === "toggle" ? !next.has(o.shown[a].id) : edit !== "exclude";
      for (const card of part.leaves()) {
        if (include) next.add(card.id);
        else next.delete(card.id);
      }
      select(leafSelection(next));
      return true;
    }
    pending.current = null;
    const ids = () => windowIds(live.current.cards);
    const token = o.pager.token();
    const current = () => o.pager.current(token) && !live.current.viewerOpen;
    const query = { ...o.query, knownPlaceholders: [], limit: 500 };
    const publishMembers = () => {
      if (current()) publish(frozen.snapshot()?.members ?? new Set());
    };
    // Fresh wall rows can replace the entire selection even after a reorder.
    if ((!value || !value.originalRows) && edit === "replace" && !part.partial) {
      o.onSelectAllStart?.();
      void frozen
        .freeze(query, o.safeMode, ids, current, { seed: { kind: "range", anchor: part.anchor, target: part.target } })
        .then(publishMembers);
    } else if (value && value.originalRows && !part.partial && (edit !== "toggle" || o.shown[a].set)) {
      void frozen
        .sync(ids(), o.safeMode, (before) =>
          before.summary.handle !== value.summary.handle
            ? []
            : [
                {
                  kind: "range",
                  revision: before.summary.revision,
                  anchor: part.anchor,
                  target: part.target,
                  edit: edit === "toggle" ? (before.members.has(o.shown[a].id) ? "exclude" : "include") : edit,
                },
              ],
        )
        .then(publishMembers);
    } else if (!value || edit === "replace") {
      const old = o.selected;
      const retain = !value && edit !== "replace";
      function* existing() {
        if (!retain) return;
        for (const card of o.shown) {
          if (isLeafSelection(old) && card.set) {
            for (const leaf of card.set.pages) if (old.has(leaf.id)) yield leaf;
          } else if (old.has(card.id)) yield* card.set?.pages ?? [card];
        }
      }
      function* edits() {
        yield* sourceEdits(existing(), true);
        yield* sourceEdits(part.leaves(), edit !== "exclude" && (edit !== "toggle" || !old.has(o.shown[a].id)));
      }
      o.onSelectAllStart?.();
      void frozen
        .freeze(query, o.safeMode, ids, current, { seed: { kind: "ids", ids: [] }, extend: edits() })
        .then(publishMembers);
    } else {
      void frozen
        .sync(ids(), o.safeMode, (before) =>
          sourceEdits(part.leaves(), edit === "toggle" ? !before.members.has(o.shown[a].id) : edit === "include"),
        )
        .then(publishMembers);
    }
    return true;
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
          append && all.length <= 1500 && !o.openSet ? cards.map((c) => c.id) : windowIds(all),
          live.current.safeMode,
          append ? undefined : { kind: "reproject" },
          append && all.length <= 1500 && !o.openSet,
        )
        .then(() => {
          if (!live.current.frozenSelection) live.current.onSelectionChange(frozen.snapshot()?.members ?? new Set());
        });
    },
    [frozen, windowIds],
  );
  const syncMembers = useCallback(() => {
    if (!frozen.snapshot()) return;
    void frozen.sync(windowIds(live.current.cards), live.current.safeMode).then(() => {
      if (!live.current.frozenSelection) live.current.onSelectionChange(frozen.snapshot()?.members ?? new Set());
    });
  }, [frozen, windowIds]);
  const prevOpenSet = useRef(o.openSet);
  useLayoutEffect(() => {
    if (prevOpenSet.current === o.openSet) return;
    prevOpenSet.current = o.openSet;
    syncMembers();
  }, [o.openSet, syncMembers]);
  const viewport = useCallback(
    (info: WallViewportInfo) => {
      const index =
        live.current.shown.length <= 1500 ? 0 : (visible(info.layout, info.mount.top, info.mount.bottom)[0] ?? 0);
      const start = Math.max(0, Math.floor(index / 500) * 500 - 500);
      if (windowStart.current === start) return;
      windowStart.current = start;
      syncMembers();
    },
    [syncMembers],
  );
  const selectedCards = () => selectedWallCards(o.shown, o.selected);
  return {
    span,
    viewport,
    select,
    selectAll,
    page,
    selectedCards,
    frozen,
    canActOnSelection: useCallback(() => !(pending.current?.isCurrent() || frozen.busy()), [frozen]),
    pendingSelectAll: () => (pending.current?.isCurrent() ? pending.current : null),
    onTrayCloseSelection: (next?: Set<string>) => {
      if (!o.trayIds.size || frozen.snapshot() || isLeafSelection(o.selected)) {
        if (next) select(next);
        return;
      }
      const host = o.trayIds.values().next().value;
      const ids = next ?? o.selected;
      const kept = new Set([...ids].filter((id) => !o.trayIds.has(id) || id === host));
      if (host && kept.has(host)) {
        // The first page shares its ID with the closed stack. Resolve other selected stacks before marking leaves.
        select(leafSelection(new Set(idsOf(o.shown.filter((card) => kept.has(card.id))))));
      } else if (next || kept.size !== ids.size) select(kept);
    },
    actionCards: (cards: BrowserCard[]) =>
      isLeafSelection(o.selected) && o.selected.has(cards[0]?.id) ? selectedCards() : cards,
  };
}
