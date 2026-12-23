import type { GroupMember } from "../bindings/GroupMember";
import type { MemberStatus } from "../bindings/MemberStatus";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import { localDay } from "./groupLabel";

/** 桌面上那组的一个成员：`index` 是它在参考组里的位置（从 1 起），读屏靠它分清同一图库的几张。 */
export type Entry = { member: GroupMember; status: MemberStatus; added: number; index: number };

/** 页面上的两块：白纸上的在桌面上，托盘里的不在。焦点回退按它找同一块里的下一张。 */
export type TileRegion = "pinned" | "closed";

export const isClosed = (e: Entry) => e.member.pinned === false;

export function entriesOf(view: ReferenceGroupView): Entry[] {
  return view.group.members.flatMap((member, i) => {
    const status = view.members[i];
    return status ? [{ member, status, added: member.addedAt ?? view.group.createdAt, index: i + 1 }] : [];
  });
}

export type MemberDay = { day: string; at: number; entries: Entry[] };

/** 成员按添加日期分段，早的在前；每段里照参考组里的先后。 */
export function memberDays(entries: Entry[]): MemberDay[] {
  const days = new Map<string, MemberDay>();
  for (const entry of entries) {
    const day = localDay(entry.added);
    const bucket = days.get(day) ?? { day, at: entry.added, entries: [] };
    bucket.entries.push(entry);
    days.set(day, bucket);
  }
  return [...days.values()].sort((a, b) => a.at - b.at);
}

/** 一组成员里参考组自带的截图有几张（移出它们时截图随之删除，提示里要说）。 */
export const captureCount = (entries: Entry[]) => entries.filter((e) => "captureFile" in e.member).length;

/** 名单里一组的封面：第一张看得见的图；都看不见时是小圆锁或警示图标；一张都没有时留白。 */
export type GroupCover = { kind: "picture"; entry: Entry } | { kind: "sealed" | "missing" | "empty" };

export function coverOf(view: ReferenceGroupView): GroupCover {
  const entries = entriesOf(view);
  if (entries.length === 0) return { kind: "empty" };
  const entry = entries.find(({ status: { state } }) => state.kind === "available" && !state.sealed);
  if (entry) return { kind: "picture", entry };
  return { kind: entries.some((e) => e.status.state.kind === "available") ? "sealed" : "missing" };
}
