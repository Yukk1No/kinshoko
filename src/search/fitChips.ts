import type { UiLang } from "../i18n";

/**
 * 查找框里放得下几个条件标签（#222）：`widths` 是各标签的宽度，`room` 是留给标签的宽度。
 * 全放得下就全显示；否则从末尾（最近加的）数起，在前面给“+n”（宽 `more`）留出位置。
 * 返回末尾显示的个数，其余收进“+n”。
 */
export function fitChips(widths: number[], room: number, { gap, more }: { gap: number; more: number }): number {
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(widths.length - 1, 0);
  if (total <= room) return widths.length;
  let used = more;
  let shown = 0;
  for (let i = widths.length - 1; i >= 0; i--) {
    used += gap + widths[i];
    if (used > room) break;
    shown++;
  }
  return shown;
}

/** 输入框至少留这么宽（#222），条件标签再多也不挤占（写几项任一的收起按钮在很窄时会让它更窄，见 search-bar.css）。与样式表里 `.search-field` 的 flex-basis 一致。 */
const INPUT_MIN = 80;
/** “+n”按钮的宽度上限，量之前先按它留位置。 */
const MORE_WIDTH = 40;
/** 写几项任一的收起按钮（#516）留这么宽：够写项数、含义和一两个名字，更窄时样式表再压缩它。 */
export const SUMMARY_WIDTH = 160;

/** 展开的按钮宽 20、前面一个 2 px 间距；收起时宽 0、负边距抵掉间距（#607）。 */
const TOOL_GAP = 2;
/** 条件块展开时右内边距从 8 收到 4。 */
const OPEN_PAD_SHRINK = 4;

/**
 * 条件块收起按钮时的宽度：指针停在一块上时它的按钮展开，量到的宽度要扣回去，
 * 否则这时重排会把别的块收进“+n”，指针一移开又放出来。
 */
function restWidth(li: HTMLElement): number {
  const open = [...li.querySelectorAll<HTMLElement>("button")].filter((b) => b.offsetWidth > 0);
  if (!open.length) return li.offsetWidth;
  return li.offsetWidth - open.reduce((sum, b) => sum + b.offsetWidth + TOOL_GAP, 0) + OPEN_PAD_SHRINK;
}

/** 最前面写着文件夹时，放大镜排在它后面，连同两边的外边距占这么宽（search-lead.css）。 */
export const LEAD_ICON = 20;
/** 这次的条件最多先占查找框这么多，其余让给最前面的纸签。 */
const CHIPS_SHARE = 0.4;
/** 但纸签至少先留这么宽，写得下名字；条件收进“+n”。 */
const LEAD_MIN = 120;
/** 再窄也留一颗图标（--h），知道现在在哪个文件夹里。 */
const LEAD_BARE = 32;
/** 还没有条件时输入框写着提示：先按它的整句留宽度，纸签少写一段，提示不截断。 */
const HINT: Record<UiLang, number> = { "zh-CN": 94, en: 122 };
/** 最前面写着文件夹、又已经有条件时，提示文字不写，没在打字的输入框先让到这么宽。 */
const INPUT_IDLE = 48;

/**
 * 顶栏上的颜色占多宽，连它前面的间距。写全的几块与角标都量得到（没用上的那一样只占位不显示）：
 * 写全放不下就换成角标，条件标签再照剩下的宽度排。
 */
export function colorRoom(search: HTMLElement | null, conditions: number): { brief: boolean; taken: number } {
  const list = search?.querySelector<HTMLElement>(":scope > .search-chips");
  const badge = list?.querySelector<HTMLElement>(":scope > .color-sum");
  if (!search || !list || !badge || search.clientWidth === 0) return { brief: false, taken: 0 };
  const px = (v: string) => parseFloat(v) || 0;
  const gap = px(getComputedStyle(list).columnGap);
  const full = [...list.querySelectorAll<HTMLElement>(":scope > .color-chip")].reduce(
    (sum, li) => sum + li.offsetWidth + gap,
    0,
  );
  const outer = (selector: string) => search.querySelector<HTMLElement>(selector)?.offsetWidth ?? 0;
  const style = getComputedStyle(search);
  const room =
    search.clientWidth -
    px(style.paddingLeft) -
    px(style.paddingRight) -
    outer(":scope > .search-extras") -
    outer(":scope > .k-exact") -
    (search.querySelector(":scope > .search-lead") ? LEAD_MIN + LEAD_ICON : 0) -
    (conditions ? MORE_WIDTH + gap : 0) -
    INPUT_IDLE -
    px(style.columnGap) * 4;
  const brief = full === 0 || full > room;
  return { brief, taken: brief ? badge.offsetWidth + gap : full };
}

/** 输入框留多宽：正在打字，或最前面没有那一段、还没有条件时，照旧 80 px。 */
const inputRoom = (lead: boolean, chips: number, typing: boolean) =>
  lead && chips > 0 && !typing ? INPUT_IDLE : INPUT_MIN;

/** 最前面那一段（文件夹的名字、智能文件夹的纸签）最多占多宽；还没排版时不限。 */
export function leadRoom(search: HTMLElement | null, typing = false, lang: UiLang = "zh-CN", colors = 0): number {
  if (!search || search.clientWidth === 0) return Infinity;
  const px = (v: string) => parseFloat(v) || 0;
  const style = getComputedStyle(search);
  const gap = px(style.columnGap);
  const width = (selector: string) => search.querySelector<HTMLElement>(selector)?.offsetWidth ?? 0;
  const extras = width(":scope > .search-extras");
  const list = search.querySelector<HTMLElement>(":scope > .search-chips");
  const chips = [...(list?.querySelectorAll<HTMLElement>(":scope > .k-token.is-condition") ?? [])].map(restWidth);
  const free =
    search.clientWidth -
    // 左内边距随最前面有没有这一段而变，按有的时候算（右边与它同宽）。
    px(style.paddingRight) * 2 -
    width(":scope > .k-exact") -
    (extras ? extras + gap : 0) -
    LEAD_ICON -
    colors -
    inputRoom(true, chips.length + (colors ? 1 : 0), typing) -
    // 没有条件时条件那一排不占间距（search-bar.css）。
    gap * (chips.length ? 4 : 3);
  if (colors && chips.length === 0) return Math.max(free, LEAD_BARE);
  if (!list || chips.length === 0)
    return Math.max(free - (HINT[lang] - INPUT_MIN), Math.min(free, LEAD_MIN), LEAD_BARE);
  const wanted = chips.reduce((sum, w) => sum + w, 0) + px(getComputedStyle(list).columnGap) * (chips.length - 1);
  return Math.max(
    free - Math.min(wanted, search.clientWidth * CHIPS_SHARE),
    Math.min(free - MORE_WIDTH, LEAD_MIN),
    LEAD_BARE,
  );
}

/** 查找框里末尾放得下几个条件标签；还没排版（宽度为 0）时全部显示。 */
export function chipsThatFit(search: HTMLElement | null, more = MORE_WIDTH, typing = false, colors = 0): number {
  if (!search || search.clientWidth === 0) return Infinity;
  const px = (v: string) => parseFloat(v) || 0;
  const style = getComputedStyle(search);
  const gap = px(style.columnGap);
  const exact = search.querySelector<HTMLElement>(":scope > .k-exact")?.offsetWidth ?? 0;
  // 精确查找前面的张数与标签分组（#607）也占查找框的宽度。
  const extras = search.querySelector<HTMLElement>(":scope > .search-extras");
  const lead = search.querySelector<HTMLElement>(":scope > .search-lead");
  const tail = (extras ? extras.offsetWidth + gap : 0) + (lead ? lead.offsetWidth + gap + LEAD_ICON + gap : 0);
  const list = search.querySelector<HTMLElement>(":scope > .search-chips");
  if (!list) return Infinity;
  const widths = [...list.querySelectorAll<HTMLElement>(":scope > .k-token.is-condition")].map(restWidth);
  const input = inputRoom(!!lead, widths.length, typing);
  const room =
    search.clientWidth - px(style.paddingLeft) - px(style.paddingRight) - exact - tail - colors - input - gap * 2;
  return fitChips(widths, room, { gap: px(getComputedStyle(list).columnGap), more });
}
