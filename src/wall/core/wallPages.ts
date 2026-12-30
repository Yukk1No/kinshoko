import type { LayoutInputItem } from "./layout";
import type { WallItem } from "./types";

// Only this concatenation certifies a prefix. Keep no chain of previous flat
// arrays alive. Copies, tray expansion and skipped renders lose the proof.
const append = Symbol("append");
type Page<T> = readonly T[] & {
  readonly [append]?: { readonly parent: WeakRef<readonly T[]>; readonly block: readonly T[] };
};

export function appendPage<T>(prefix: readonly T[], page: readonly T[]): T[] {
  const block = Object.freeze(page.slice());
  const items = prefix.concat(block);
  Object.defineProperty(items, append, { value: { parent: new WeakRef(prefix), block } });
  return items;
}

export function appendedBlock<T>(items: Page<T>, prefix: readonly T[]) {
  const addition = items[append];
  return addition?.parent.deref() === prefix ? addition.block : undefined;
}

type Mapped<T, U> = { source: readonly T[]; items: U[]; map: (item: T) => U };

export function mapPage<T, U>(source: readonly T[], map: (item: T) => U, previous?: Mapped<T, U>): Mapped<T, U> {
  const block = previous?.map === map && appendedBlock(source, previous.source);
  const items = previous && block ? appendPage(previous.items, block.map(map)) : source.map(map);
  return { source, items, map };
}

export type Positions = Pick<ReadonlyMap<string, number>, "get" | "has">;

type Projection = {
  items: readonly WallItem[];
  ids: string[];
  input: LayoutInputItem[];
  blocks: readonly ReadonlyMap<string, number>[];
  position: Positions;
};

const layoutItemCache = new WeakMap<WallItem, LayoutInputItem>();

function layoutItem(item: WallItem): LayoutInputItem {
  const cached = layoutItemCache.get(item);
  const { width: w, height: h, inset } = item;
  if (cached && cached.w === w && cached.h === h && cached.inset === inset) return cached;
  const next = { w, h, inset };
  layoutItemCache.set(item, next);
  return next;
}

// Latest block wins for duplicate ids, just like a full left-to-right Map.
// Each render owns its block list, including while an old reflow is in flight.
export function projectItems(items: readonly WallItem[], previous?: Projection): Projection {
  const addition = previous && appendedBlock(items, previous.items);
  const prefix = addition ? previous : undefined;
  const start = prefix?.items.length ?? 0;
  const block = new Map<string, number>();
  const tail: string[] = [];
  const sizes: LayoutInputItem[] = [];
  for (const item of addition ?? items) {
    const id = item.id;
    block.set(id, start + tail.length);
    tail.push(id);
    sizes.push(layoutItem(item));
  }
  const blocks = prefix ? [...prefix.blocks, block] : [block];
  const get = (id: string) => {
    for (let i = blocks.length - 1; i >= 0; i--) {
      const index = blocks[i].get(id);
      if (index !== undefined) return index;
    }
    return undefined;
  };
  return {
    items,
    blocks,
    position: { get, has: (id) => get(id) !== undefined },
    ids: prefix ? prefix.ids.concat(tail) : tail,
    input: prefix ? appendPage(prefix.input, sizes) : sizes,
  };
}
