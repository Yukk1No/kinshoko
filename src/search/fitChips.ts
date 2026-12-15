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

/** 查找框里末尾放得下几个条件标签；还没排版（宽度为 0）时全部显示。 */
export function chipsThatFit(search: HTMLElement | null, more = MORE_WIDTH): number {
  if (!search || search.clientWidth === 0) return Infinity;
  const px = (v: string) => parseFloat(v) || 0;
  const style = getComputedStyle(search);
  const gap = px(style.columnGap);
  const exact = search.querySelector<HTMLElement>(":scope > .k-exact")?.offsetWidth ?? 0;
  // 精确查找前面的张数与标签分组（#607）也占查找框的宽度。
  const extras = search.querySelector<HTMLElement>(":scope > .search-extras");
  // 条件前面只读的条件条（打开智能文件夹时）同样占宽度。
  const lead = search.querySelector<HTMLElement>(":scope > .search-lead");
  const tail = (extras ? extras.offsetWidth + gap : 0) + (lead ? lead.offsetWidth + gap : 0);
  const room = search.clientWidth - px(style.paddingLeft) - px(style.paddingRight) - exact - tail - INPUT_MIN - gap * 2;
  const list = search.querySelector<HTMLElement>(":scope > .search-chips");
  if (!list) return Infinity;
  const widths = [...list.querySelectorAll<HTMLElement>(":scope > .k-token.is-condition")].map(restWidth);
  return fitChips(widths, room, { gap: px(getComputedStyle(list).columnGap), more });
}
