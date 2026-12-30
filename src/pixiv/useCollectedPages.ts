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

function projectReceipts(value: Ledger | null) {
  const receipts = new Map<string, WorkReceipt>();
  if (value) {
    for (const [id, row] of value) {
      const receipt = workReceipt(row);
      if (receipt) receipts.set(id, receipt);
    }
  }
  return receipts;
}

type Projection = {
  pages: readonly HeldPage[];
  parts: Map<
    string,
    { snapshot: MirrorSnapshot<Ledger>; receipts: CollectedPages; state: ReturnType<typeof reading>["kind"] }
  >;
  sources: Map<string, HeldPage[]>;
  collected: CollectedPages;
  lookup: CollectLookup;
  error: unknown;
};

// A page owns its requested ids even when the ledger has no row for them.
// Rebuild source order on membership changes, otherwise arbitrate only dirty ids.
function project(
  pages: readonly HeldPage[],
  snapshots: readonly MirrorSnapshot<Ledger>[],
  previous: Projection | null,
): Projection {
  const stable = previous?.pages === pages ? previous : null;
  const sources = stable?.sources ?? new Map<string, HeldPage[]>();
  const parts: Projection["parts"] = new Map();
  const dirty = new Set<string>();
  let error: unknown = null;
  let receiptsChanged = !stable;
  let statesChanged = !stable;
  pages.forEach((page, i) => {
    const snapshot = snapshots[i];
    const old = previous?.parts.get(page.key);
    const part =
      old?.snapshot === snapshot
        ? old
        : {
            snapshot,
            receipts: old?.snapshot.value === snapshot.value ? old.receipts : projectReceipts(snapshot.value),
            state: reading(snapshot).kind,
          };
    parts.set(page.key, part);
    if (snapshot.value === null) error ??= snapshot.error;
    if (stable && part === old) return;
    receiptsChanged ||= part.receipts !== old?.receipts;
    statesChanged ||= part.state !== old?.state;
    for (const id of page.ids) {
      dirty.add(id);
      if (stable) continue;
      const owners = sources.get(id);
      if (!owners) sources.set(id, [page]);
      else if (owners.at(-1) !== page) owners.push(page);
    }
  });

  // Published maps and sets can still be read by a previous render.
  const collected = receiptsChanged ? new Map(stable?.collected) : null;
  const resolved = statesChanged ? new Set(stable?.lookup.resolved) : null;
  const unreadable = statesChanged ? new Set(stable?.lookup.unreadable) : null;
  for (const id of dirty) {
    let receipt: WorkReceipt | undefined;
    let ready = false;
    let failed = false;
    for (const page of sources.get(id)!) {
      const part = parts.get(page.key)!;
      receipt = part.receipts.get(id) ?? receipt;
      ready ||= part.state === "ready";
      failed ||= part.state === "failed";
    }
    if (receipt) collected?.set(id, receipt);
    else collected?.delete(id);
    if (ready) resolved?.add(id);
    else resolved?.delete(id);
    if (failed && !ready) unreadable?.add(id);
    else unreadable?.delete(id);
  }
  const lookup = resolved && unreadable ? { resolved, unreadable } : stable!.lookup;
  return { pages, parts, sources, collected: collected ?? stable!.collected, lookup, error };
}

/** 墙与查看器按页共用账本。等待写后重读的调用者不占用订阅。 */
export function useCollectedPages() {
  const held = useRef(new Map<string, HeldPage>());
  const [pages, setPages] = useState<HeldPage[]>([]);
  const keys = useMemo(() => pages.map((page) => page.key), [pages]);
  const snapshots = useBackendMirrors(collectedLedger, keys);
  const committed = useRef<Projection | null>(null);
  const ledger = useMemo(() => project(pages, snapshots, committed.current), [pages, snapshots]);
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
    };
  }, []);

  const track = useCallback((batches: readonly (readonly PixivWork[])[]) => {
    const active = held.current;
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
      setPages([...active.values()]);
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
      if (removed) setPages([...active.values()]);
    };
  }, []);

  const refresh = useCallback(async (ids: readonly string[]) => {
    const changed = new Set(ids);
    const waits: Promise<void>[] = [];
    for (const page of held.current.values()) {
      if (!page.ids.some((id) => changed.has(id))) continue;
      waits.push(new Promise<void>((resolve) => page.waiters.add(resolve)));
      collectedLedger.invalidate(page.key);
    }
    await Promise.all(waits);
  }, []);

  const { collected, lookup, error } = ledger;
  return { track, refresh, collected, lookup, error };
}
