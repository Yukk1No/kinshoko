// Per-item rendered React node cache so unchanged items skip reconciliation (#109, #713).

import type { DragEvent, KeyboardEvent, MouseEvent, MutableRefObject, ReactNode } from "react";
import { sameBox, type Box } from "./layout";
import type { WallCardAdapter, WallCardItemProps, WallItem } from "./types";

export type CachedItemEntry<T extends WallItem> = {
  item: T;
  index: number;
  setSize: number | undefined;
  box: Box;
  selected: boolean;
  trayIndex: number;
  renderKey: string | number | undefined;
  node: ReactNode;
};

export type RenderedItemCache<T extends WallItem> = Map<string, CachedItemEntry<T>>;

export type ItemInteractionHandlers = {
  click: (id: string, e: MouseEvent<HTMLElement>) => void;
  itemKeyDown: (id: string, e: KeyboardEvent<HTMLElement>) => void;
  dragStart: (id: string, e: DragEvent<HTMLElement>) => void;
  toggle: (id: string) => void;
};

function defaultSameItem<T extends WallItem>(a: T, b: T): boolean {
  return a === b || (a.id === b.id && a.width === b.width && a.height === b.height);
}

/**
 * Resolve a cached ReactNode for `item` or invoke `adapter.renderCard` and store it in `nextCache`.
 * Interaction handlers read through `handlersRef.current` by id so reused nodes never trap stale closures.
 */
export function resolveCachedCardNode<T extends WallItem>({
  item,
  index,
  setSize,
  box,
  selected,
  trayIndex,
  adapter,
  prevCache,
  nextCache,
  handlersRef,
  interactive,
}: {
  item: T;
  index: number;
  setSize: number | undefined;
  box: Box;
  selected: boolean;
  trayIndex: number;
  adapter: WallCardAdapter<T>;
  prevCache: RenderedItemCache<T>;
  nextCache: RenderedItemCache<T>;
  handlersRef: MutableRefObject<ItemInteractionHandlers>;
  interactive: boolean;
}): ReactNode {
  const renderKey = adapter.renderKey?.(item, trayIndex);
  const same = adapter.sameItem ?? defaultSameItem;
  const kept = prevCache.get(item.id);
  if (
    kept &&
    kept.index === index &&
    kept.setSize === setSize &&
    same(kept.item, item) &&
    sameBox(kept.box, box) &&
    kept.selected === selected &&
    kept.trayIndex === trayIndex &&
    kept.renderKey === renderKey
  ) {
    nextCache.set(item.id, kept);
    return kept.node;
  }

  const id = item.id;
  const itemProps: WallCardItemProps = interactive
    ? {
        "data-wall-item": id,
        onClick: (e) => handlersRef.current.click(id, e),
        onKeyDown: (e) => handlersRef.current.itemKeyDown(id, e),
        onDragStart: (e) => handlersRef.current.dragStart(id, e),
      }
    : { "data-wall-item": id };

  if (setSize !== undefined) {
    itemProps["aria-posinset"] = index + 1;
    itemProps["aria-setsize"] = setSize;
  }

  const node = adapter.renderCard({
    item,
    index,
    box,
    selected,
    trayIndex,
    itemProps,
    toggleSelect: () => handlersRef.current.toggle(id),
  });

  nextCache.set(item.id, { item, index, setSize, box, selected, trayIndex, renderKey, node });
  return node;
}
