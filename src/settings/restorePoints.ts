import type { ScopeItem } from "../bindings/ScopeItem";
import type { SnapshotSummary } from "../bindings/SnapshotSummary";
import type { Stamp } from "../bindings/Stamp";
import type { StoredReason } from "../bindings/StoredReason";

/** 一个图库在备份位置里最后一次能恢复到的时间；一份都没有时为 null。 */
export type RestorePoint = { library: ScopeItem; at: Stamp | null };

/** 最近一次备份没备份上的图库（例如所在的硬盘没插），以及它还能恢复到哪天。 */
export type MissedLibrary = RestorePoint & { reason: StoredReason };

const newestFirst = (snapshots: readonly SnapshotSummary[]) =>
  [...snapshots].sort((a, b) => b.createdAt.unixMs - a.createdAt.unixMs);

function lastContaining(sorted: readonly SnapshotSummary[], libraryId: string): Stamp | null {
  return sorted.find((s) => s.libraries.some((l) => l.id === libraryId))?.createdAt ?? null;
}

/** 最近一次备份跳过的图库，各自最后一次被备份上的时间。 */
export function missedLibraries(snapshots: readonly SnapshotSummary[]): MissedLibrary[] {
  const sorted = newestFirst(snapshots);
  const newest = sorted[0];
  if (newest === undefined) return [];
  return newest.skipped.map(({ library, reason }) => ({
    library,
    reason,
    at: lastContaining(sorted, library.id),
  }));
}

/**
 * 备份位置里出现过的每个图库最后能恢复到的时间，按出现的先后（新的备份在前）。
 * 每个图库都在最新一份里时返回空：那时按日期看就够了，不另列。
 */
export function restorePoints(snapshots: readonly SnapshotSummary[]): RestorePoint[] {
  const sorted = newestFirst(snapshots);
  const seen = new Map<string, RestorePoint>();
  for (const s of sorted) {
    for (const library of s.libraries) if (!seen.has(library.id)) seen.set(library.id, { library, at: s.createdAt });
    for (const { library } of s.skipped) if (!seen.has(library.id)) seen.set(library.id, { library, at: null });
  }
  for (const point of seen.values()) if (point.at === null) point.at = lastContaining(sorted, point.library.id);
  const newest = sorted[0]?.createdAt.unixMs;
  const points = [...seen.values()];
  return points.every((p) => p.at?.unixMs === newest) ? [] : points;
}
