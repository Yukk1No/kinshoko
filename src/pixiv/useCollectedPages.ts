import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

/** 各页的读取合成一份：显示用已接受的结果（重读中的旧结果照用），筛选只认读好了的。 */
function project(pages: readonly HeldPage[], snapshots: readonly MirrorSnapshot<Ledger>[]) {
  const collected = new Map<string, WorkReceipt>();
  const resolved = new Set<string>();
  const failed = new Set<string>();
  let error: unknown = null;
  pages.forEach((page, i) => {
    const snapshot = snapshots[i];
    if (!snapshot) return;
    if (snapshot.value) {
      for (const [id, row] of snapshot.value) {
        const receipt = workReceipt(row);
        if (receipt) collected.set(id, receipt);
      }
    }
    // 还没读成过、最近一次失败了：重试的这段时间也算同一次失败，读成了才算过去。
    if (snapshot.value === null && snapshot.error !== null) error ??= snapshot.error;
    const state = reading(snapshot);
    if (state.kind === "pending") return;
    const into = state.kind === "ready" ? resolved : failed;
    for (const id of page.ids) into.add(id);
  });
  const unreadable = new Set([...failed].filter((id) => !resolved.has(id)));
  const lookup: CollectLookup = { resolved, unreadable };
  return { collected: collected as CollectedPages, lookup, error };
}

/** 墙与查看器按页共用账本。等待写后重读的调用者不占用订阅。 */
export function useCollectedPages() {
  const held = useRef(new Map<string, HeldPage>());
  const [pages, setPages] = useState<HeldPage[]>([]);
  const keys = useMemo(() => pages.map((page) => page.key), [pages]);
  const snapshots = useBackendMirrors(collectedLedger, keys);
  const ledger = useMemo(() => project(pages, snapshots), [pages, snapshots]);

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

  return { track, refresh, ...ledger };
}
