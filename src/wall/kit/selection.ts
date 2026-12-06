// Selection source contract shared by every wall: where the selected set lives is the source's business.

import { useMemo } from "react";
import type { WallItem } from "../core";

/**
 * Where a wall's selection lives. The wall only asks three things of it, so a selection held as an explicit
 * set of ids on the page and one held by a frozen handle somewhere else satisfy the same contract.
 *
 * `Self` is the concrete source type, so narrowing keeps whatever extra surface it carries (for example the
 * explicit id set the masonry wall renders from).
 */
export interface WallSelectionSource<Self> {
  /** How many items are selected, as the owner of the selection counts them. */
  readonly count: number;
  /** Whether the item with this id is selected. */
  has(id: string): boolean;
  /**
   * The same selection limited to items still on the wall. Returns itself when nothing was dropped, so a
   * caller that keys effects or props on its identity does not see a change.
   */
  narrow(onWall: (id: string) => boolean): Self;
}

/** A selection held on the page as the set of selected ids. */
export type ExplicitSelection = WallSelectionSource<ExplicitSelection> & {
  readonly ids: ReadonlySet<string>;
};

/** Wraps a set of ids as a selection source. The set is kept as is: the wrapper never copies it. */
export function explicitSelection(ids: ReadonlySet<string>): ExplicitSelection {
  const self: ExplicitSelection = {
    ids,
    count: ids.size,
    has: (id) => ids.has(id),
    narrow: (onWall) => {
      let dropped = false;
      for (const id of ids) {
        if (!onWall(id)) {
          dropped = true;
          break;
        }
      }
      if (!dropped) return self;
      return explicitSelection(new Set([...ids].filter(onWall)));
    },
  };
  return self;
}

export type WallSelectionSection<Item extends WallItem> = { readonly items: readonly Item[] };

export type WallSelection<Item extends WallItem, Source extends WallSelectionSource<Source>> = {
  /** The source narrowed to items still on the wall. */
  readonly source: Source;
  /** Selected items present on the wall, in wall order (sections first, then items). */
  readonly items: readonly Item[];
};

/**
 * Resolves a selection source against what is on the wall: items that left (a reload, a filter change, a tray
 * that closed) leave the selection, and the rest come back in wall order. `index` is the caller's id lookup
 * for items on the wall; passing it avoids building a second one.
 */
export function resolveWallSelection<Item extends WallItem, Source extends WallSelectionSource<Source>>(
  source: Source,
  sections: readonly WallSelectionSection<Item>[],
  index: ReadonlyMap<string, Item>,
): WallSelection<Item, Source> {
  const narrowed = source.narrow((id) => index.has(id));
  const items: Item[] = [];
  if (narrowed.count > 0) {
    for (const section of sections) {
      for (const item of section.items) if (narrowed.has(item.id)) items.push(item);
    }
  }
  return { source: narrowed, items };
}

/** Hook form of `resolveWallSelection`, recomputed only when the source, the sections or the index change. */
export function useWallSelection<Item extends WallItem, Source extends WallSelectionSource<Source>>(
  source: Source,
  sections: readonly WallSelectionSection<Item>[],
  index: ReadonlyMap<string, Item>,
): WallSelection<Item, Source> {
  return useMemo(() => resolveWallSelection(source, sections, index), [source, sections, index]);
}
