/**
 * 查找框最前面的纸签放得下什么（design/ui-system/main-window-material.md“顶栏”）：地方不够时依次收起条件、范围，名字留到最后。
 * 只算宽度，不碰 DOM；各段的自然宽度由 `src/workspace/SearchLead.tsx` 量。
 */
export type LeadPieces = {
  /** 两边留白、图标、箭头与它们的间距：无论收起什么都在。 */
  frame: number;
  name: number;
  /** 收图范围；没有可写的时为 0。 */
  scope: number;
  terms: number[];
  /** “3 个条件”。 */
  count: number;
};

export type LeadFit = {
  name: boolean;
  scope: boolean;
  /** 前几个条件照写，其余收进“+n”；0 时看 `count`。 */
  terms: number;
  /** 一个条件也写不下，改写“3 个条件”。 */
  count: boolean;
};

/** 名字与后面几段之间的细线与两边的空，和 search-lead.css 一致。 */
export const LEAD_SPLIT = 17;
/** 后面几段之间的空，和 search-lead.css 一致。 */
export const LEAD_GAP = 10;
/** “+n”先按这么宽留。 */
const REST = 24;
/** 名字比这还窄就只剩一两个字，不如只留图标。 */
const NAME_MIN = 44;

/** `state`：范围写的是“范围不可用”“未连接”，它比名字还要紧，条件不写。 */
export function fitLead(pieces: LeadPieces, room: number, state = false): LeadFit {
  const { frame, name, scope, terms, count } = pieces;
  const saved = (parts: number[]) => {
    const seen = parts.filter((width) => width > 0);
    return seen.length ? LEAD_SPLIT + seen.reduce((sum, width) => sum + width, 0) + LEAD_GAP * (seen.length - 1) : 0;
  };
  const short = Math.min(name, NAME_MIN);
  if (state) {
    const line = saved([scope]);
    return {
      name: frame + short + line <= room,
      scope: frame + line - LEAD_SPLIT <= room,
      terms: 0,
      count: false,
    };
  }
  const fits = (parts: number[]) => frame + name + saved(parts) <= room;
  if (fits([scope, ...terms])) return { name: true, scope: true, terms: terms.length, count: false };
  for (let shown = terms.length - 1; shown > 0; shown--)
    if (fits([scope, ...terms.slice(0, shown), REST])) return { name: true, scope: true, terms: shown, count: false };
  if (terms.length > 0 && fits([scope, count])) return { name: true, scope: true, terms: 0, count: true };
  return { name: frame + short <= room, scope: fits([scope]), terms: 0, count: false };
}
