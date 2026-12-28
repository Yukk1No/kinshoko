import type { CaptureEntry } from "../bindings/CaptureEntry";
import { formatMoment } from "../i18n/format";
import { i18n } from "../i18n/instance";

/** 比这更瘦的截图在卡片里从顶上裁（`data-crop="tall"`），画幅夹紧的下限也是它。 */
export const TALL_BELOW = 0.85;

/** 截图的宽高比；样式表把它夹在 0.85 到 2.8（窄栏 2.4）之间当画幅。 */
export function captureRatio(entry: Pick<CaptureEntry, "width" | "height">): number {
  return entry.width > 0 && entry.height > 0 ? entry.width / entry.height : 1;
}

/** 卡片上的时间：当天只写时刻，其他天带日期，免得跨天的两张同是“09:05”分不清。 */
export const captureTime = (at: number) => formatMoment(at, { todayAsTime: true });

const dayStart = (at: number) => {
  const d = new Date(at);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** 分段头上的日子：“今天”“昨天”或日期。截图侧栏与参考组的按天分开共用。 */
export function dayLabel(at: number, now = Date.now()): string {
  const day = dayStart(at);
  const today = dayStart(now);
  if (day === today) return i18n.t("desktop:history.groupToday");
  const t = new Date(today);
  const yesterday = new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1).getTime();
  if (day === yesterday) return i18n.t("desktop:history.groupYesterday");
  return formatMoment(day, { now, time: false });
}

export type CaptureDay = { key: number; label: string | null; entries: CaptureEntry[] };

/**
 * 按截取的日子分段，顺序不变（后端给的从新到旧）。只有一天时不画分段头（`label` 为空）；
 * 跨天时写“今天”“昨天”或日期。
 */
export function captureDays(entries: readonly CaptureEntry[], now = Date.now()): CaptureDay[] {
  const days: CaptureDay[] = [];
  for (const entry of entries) {
    const key = dayStart(entry.createdAt);
    const last = days.at(-1);
    if (last && last.key === key) last.entries.push(entry);
    else days.push({ key, label: null, entries: [entry] });
  }
  if (days.length < 2) return days;
  return days.map((day) => ({ ...day, label: dayLabel(day.key, now) }));
}

/**
 * 屏幕上 `clientY` 那一行所在的一天（截图侧栏滚动区的位置气泡）。只看有分段头的天；在第一天上面时算第一天，
 * 全在同一天、没有分段头时为 null。
 */
export function dayAt(gallery: HTMLElement | null, clientY: number): string | null {
  // 画廊的直接子节点就是按顺序排好的一列日期段。只量二分途经的段，滚动、图片加载后不用维护旧坐标。
  const days = gallery?.children;
  if (!days?.length) return null;
  let first = 0;
  let end = days.length;
  while (first + 1 < end) {
    const mid = Math.floor((first + end) / 2);
    if (days[mid].getBoundingClientRect().top <= clientY) first = mid;
    else end = mid;
  }
  return days[first].getAttribute("aria-label");
}

/** 删掉 `removed` 之后焦点该去的那张：排在它们后面的第一张，没有就往前找；一张都不剩时为 null。 */
export function neighbourAfter(ids: readonly string[], removed: ReadonlySet<string>): string | null {
  const first = ids.findIndex((id) => removed.has(id));
  if (first < 0) return null;
  const after = ids.slice(first).find((id) => !removed.has(id));
  if (after) return after;
  return (
    ids
      .slice(0, first)
      .reverse()
      .find((id) => !removed.has(id)) ?? null
  );
}

/** 收藏回执里的实际位置，写成“图库 / 文件夹”。 */
export function placeLabel(parts: { library: string; folders: readonly string[] }): string {
  return i18n.t("common:saveDestination.label", {
    library: parts.library,
    folder: parts.folders.length > 0 ? parts.folders.join(" / ") : i18n.t("common:saveDestination.unassigned"),
  });
}
