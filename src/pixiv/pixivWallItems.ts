import type { PixivWork } from "../bindings/PixivWork";
import type { WallItem, WallSectionInput } from "../wall/core";
import type { PageSize } from "./pageSizes";
import { pixivStackInset, stackable } from "./PixivStack";

/** 墙上的一段作品，例如关注的新作、推荐。段与段之间只留一点空隙，不放标题（#461 2026-11-18）。 */
export type WallSection = { key: string; works: PixivWork[] };

/** `page` 是托盘里的第几页（从 0 起）；不在托盘里的格子（单页作品、合着的一摞）为 null。 */
export type PixivWallItem = WallItem & { sectionKey: string; work: PixivWork; page: number | null };

/** 开着的托盘：哪一摞（格子 id），与打开时量好的各页尺寸。 */
export type OpenTray = { id: string; sizes: PageSize[] };

/** 托盘里各页的格子 id：第 1 页沿用这一摞的 id（共用墙的契约：托盘关上时选择与焦点落回这一摞）。 */
export const pageItemId = (hostId: string, page: number) => (page === 0 ? hostId : `${hostId}:p${page}`);

/** 把各段作品排成墙上的格子：开着托盘的那一摞展开成各页。`trayAt` 是托盘第 1 页在整面墙里的位置，没开时为 -1。 */
export function wallItems(
  sections: WallSection[],
  tray: OpenTray | null,
): { wallSections: WallSectionInput<PixivWallItem>[]; trayAt: number } {
  let flat = 0;
  let at = -1;
  const wallSections = sections.map((s) => ({
    key: s.key,
    items: s.works.flatMap((work): PixivWallItem[] => {
      const id = `${s.key}:${work.id}`;
      if (tray?.id === id && stackable(work) && tray.sizes.length === work.pages.length) {
        at = flat;
        flat += work.pages.length;
        return tray.sizes.map((size, page) => ({
          id: pageItemId(id, page),
          width: size.width,
          height: size.height,
          sectionKey: s.key,
          work,
          page,
        }));
      }
      flat += 1;
      return [
        {
          id,
          width: Math.max(1, work.width),
          height: Math.max(1, work.height),
          inset: stackable(work) ? (columnWidth: number) => pixivStackInset(work, columnWidth) : undefined,
          sectionKey: s.key,
          work,
          page: null,
        },
      ];
    }),
  }));
  return { wallSections, trayAt: at };
}

export function withoutExplicit(sections: WallSection[], hide: boolean): WallSection[] {
  return sections.map((s) => ({ key: s.key, works: hide ? s.works.filter((w) => !w.explicit) : s.works }));
}

export function dedupe(works: PixivWork[]): PixivWork[] {
  const seen = new Set<string>();
  return works.filter((work) => !seen.has(work.id) && !!seen.add(work.id));
}

/** 选择里去掉这一摞托盘里的页，留下它的封面。 */
export function withoutPages(selected: ReadonlySet<string>, hostId: string): ReadonlySet<string> {
  const prefix = `${hostId}:p`;
  const next = new Set([...selected].filter((id) => !id.startsWith(prefix)));
  return next.size === selected.size ? selected : next;
}

/** 合着的一摞代表整件作品。混选时仍按作品保留展开的页码。 */
export function wallSelection(items: readonly PixivWallItem[]) {
  const works = dedupe(items.map((item) => item.work));
  const pagesByWork = new Map<string, number[]>();
  for (const { work, page } of items) {
    if (page === null) continue;
    const pages = pagesByWork.get(work.id);
    if (pages) pages.push(page);
    else pagesByWork.set(work.id, [page]);
  }
  for (const item of items) if (item.page === null) pagesByWork.delete(item.work.id);
  const pages = works.length === 1 ? (pagesByWork.get(works[0].id) ?? null) : null;
  return { works, pages, pagesByWork };
}
