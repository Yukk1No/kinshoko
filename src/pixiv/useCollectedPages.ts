import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PixivWork } from "../bindings/PixivWork";
import type { MirrorSnapshot } from "../ipc/backendMirror";
import { useBackendMirrors } from "../ipc/useBackendMirror";
import { batchKey, collectedLedger, type Ledger, reading } from "./collectedLedger";
import { type WorkReceipt, workReceipt } from "./workState";

/** 作品 id → 账本里的这件作品（只有收进过图库的作品才在里面）。 */
export type CollectedPages = ReadonlyMap<string, WorkReceipt>;

/**
 * 已收标记读到哪了（#955）。没在 `resolved` 也没在 `unreadable` 里的作品还没读完（含正在重读），不知道收没收；
 * `resolved` 里的作品读过了，`collected` 里没有它就是一页也没收；`unreadable` 里的读失败了，界面按“未收”显示，不卡住。
 */
export type CollectLookup = { resolved: ReadonlySet<string>; unreadable: ReadonlySet<string> };

type HeldPage = {
  key: string;
  ids: string[];
  owners: number;
  waiters: Set<() => void>;
};

function settle(page: HeldPage) {
  for (const resolve of page.waiters) resolve();
  page.waiters.clear();
}

const cache = new WeakMap<Ledger, CollectedPages>();

function receipts(value: Ledger | null) {
  if (!value) return;
  const cached = cache.get(value);
  if (cached) return cached;
  const result = new Map<string, WorkReceipt>();
  for (const [id, row] of value) {
    const receipt = workReceipt(row);
    if (receipt) result.set(id, receipt);
  }
  cache.set(value, result);
  return result;
}

function indexPages(pages: HeldPage[]) {
  const sources = new Map<string, number[]>();
  pages.forEach(({ ids }, i) => {
    for (const id of ids) {
      const owners = sources.get(id);
      if (!owners) sources.set(id, [i]);
      else if (owners.at(-1) !== i) owners.push(i);
    }
  });
  return { pages, sources, keys: pages.map((page) => page.key) };
}

type Projection = {
  pages: HeldPage[];
  snapshots: readonly MirrorSnapshot<Ledger>[];
  collected: CollectedPages;
  lookup: CollectLookup;
  error: unknown;
};

function project(
  { pages, sources }: ReturnType<typeof indexPages>,
  snapshots: Projection["snapshots"],
  previous: Projection | null,
): Projection {
  const stable = previous?.pages === pages ? previous : null;
  const dirty = new Set<string>();
  let error: unknown = null;
  let receiptsChanged = !stable;
  let statesChanged = !stable;
  const states = snapshots.map((snapshot, i) => {
    if (snapshot.value === null) error ??= snapshot.error;
    const state = reading(snapshot).kind;
    const old = stable?.snapshots[i];
    if (old && old !== snapshot) {
      receiptsChanged ||= old.value !== snapshot.value;
      statesChanged ||= state !== reading(old).kind;
      for (const id of pages[i].ids) dirty.add(id);
    }
    return state;
  });

  // Published maps and sets can still be read by a previous render.
  const collected = receiptsChanged ? new Map(stable?.collected) : null;
  const resolved = statesChanged ? new Set(stable?.lookup.resolved) : null;
  const unreadable = statesChanged ? new Set(stable?.lookup.unreadable) : null;
  for (const id of stable ? dirty : sources.keys()) {
    let receipt: WorkReceipt | undefined;
    let ready = false;
    let failed = false;
    for (const i of sources.get(id)!) {
      if (collected) receipt = receipts(snapshots[i].value)?.get(id) ?? receipt;
      ready ||= states[i] === "ready";
      failed ||= states[i] === "failed";
    }
    if (receipt) collected?.set(id, receipt);
    else collected?.delete(id);
    if (ready) resolved?.add(id);
    else resolved?.delete(id);
    if (failed && !ready) unreadable?.add(id);
    else unreadable?.delete(id);
  }
  const lookup = resolved && unreadable ? { resolved, unreadable } : stable!.lookup;
  return { pages, snapshots, collected: collected ?? stable!.collected, lookup, error };
}

/** 墙与查看器按页共用账本。等待写后重读的调用者不占用订阅。 */
export function useCollectedPages() {
  const held = useRef(new Map<string, HeldPage>());
  const [index, setIndex] = useState(() => indexPages([]));
  const latest = useRef(index);
  const { pages, keys } = index;
  const snapshots = useBackendMirrors(collectedLedger, keys);
  const committed = useRef<Projection | null>(null);
  const ledger = useMemo(() => project(index, snapshots, committed.current), [index, snapshots]);
  useLayoutEffect(() => {
    committed.current = ledger;
  }, [ledger]);

  useEffect(() => {
    pages.forEach((page, i) => {
      if (page.waiters.size && !snapshots[i].refreshing && !collectedLedger.snapshot(page.key).refreshing) settle(page);
    });
  }, [pages, snapshots]);

  useEffect(() => {
    const active = held.current;
    return () => {
      for (const page of active.values()) settle(page);
      active.clear();
      latest.current = indexPages([]);
    };
  }, []);

  const track = useCallback((batches: readonly (readonly PixivWork[])[]) => {
    const active = held.current;
    const publish = () => {
      latest.current = indexPages([...active.values()]);
      setIndex(latest.current);
    };
    const mine = new Set<string>();
    let added = false;
    for (const works of batches) {
      if (!works.length) continue;
      const key = batchKey(works);
      if (mine.has(key)) continue;
      mine.add(key);
      const page = active.get(key);
      if (page) page.owners++;
      else {
        active.set(key, { key, ids: works.map((work) => work.id), owners: 1, waiters: new Set() });
        added = true;
      }
    }
    if (added) {
      publish();
      // 新页到来时重试其他墙上读失败的页。
      for (const key of active.keys()) {
        if (mine.has(key)) continue;
        const snapshot = collectedLedger.snapshot(key);
        if (snapshot.value === null && snapshot.error !== null && !snapshot.refreshing) collectedLedger.invalidate(key);
      }
    }
    return () => {
      let removed = false;
      for (const key of mine) {
        const page = active.get(key);
        if (!page || --page.owners > 0) continue;
        active.delete(key);
        settle(page);
        removed = true;
      }
      mine.clear();
      if (removed) publish();
    };
  }, []);

  const refresh = useCallback(async (ids: readonly string[]) => {
    const { pages, sources } = latest.current;
    const changed = new Set<number>();
    for (const id of ids) for (const i of sources.get(id) ?? []) changed.add(i);
    const waits: Promise<void>[] = [];
    for (const i of changed) {
      const page = pages[i];
      waits.push(new Promise<void>((resolve) => page.waiters.add(resolve)));
      collectedLedger.invalidate(page.key);
    }
    await Promise.all(waits);
  }, []);

  const { collected, lookup, error } = ledger;
  return { track, refresh, collected, lookup, error };
}
