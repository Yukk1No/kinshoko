import { type KeyboardEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { escapeKey } from "../keymap/escape";
import { noOverlayOpen } from "../keymap/overlay";

/** 留给查找框的宽度不足这么多时，它收成一颗钮，顶栏仍是一行。 */
const FOLD_BELOW = 300;
/** 收起后导入按钮的箭头与几处间距跟着收，留给查找框的宽度变多：多出这么多才放回来，不来回跳。 */
const FOLD_SLACK = 40;
/** 查找钮连同它前面的间距：没有条件时只有放大镜，有条件时多出个数。 */
const findButton = (count: number) => (count ? 64 + 8 * String(count).length : 48);
/** 按颜色找的那颗钮，连同它前面的间距。 */
const COLOR_BUTTON = 50;

/** 纸签在查找框外面至少是 40 px 见方的一颗图标（--h-lg）。 */
const LEAD_BARE = 40;

export const searchFolds = (folded: boolean, room: number) => room < FOLD_BELOW + (folded ? FOLD_SLACK : 0);

const width = (el: HTMLElement | null) => el?.offsetWidth ?? 0;

/**
 * 主区很窄时查找框收成一颗钮（design/ui-system/main-window-material.md“顶栏”）：点它或按 Ctrl+F、/ 在原来那一行展开，
 * 盖住导入与详情面板开关，窗口按钮留着。按 Esc、点别处或把焦点移出去就收回；条件与打了一半的字都留着。
 */
export function useFoldedSearch(bar: RefObject<HTMLElement | null>, field: RefObject<HTMLInputElement | null>) {
  const [fold, setFold] = useState({ folded: false, finding: false, room: Infinity });
  const button = useRef<HTMLButtonElement>(null);
  /** 查找框两边占着的宽度；展开时那几颗按钮收着量不到，沿用展开前的。 */
  const taken = useRef(0);
  const toButton = useRef(false);
  const { folded, finding } = fold;

  // biome-ignore lint/correctness/useExhaustiveDependencies(folded): 收起或放回后两边占着的宽度变了，重新量
  useLayoutEffect(() => {
    const el = bar.current;
    const tools = el?.querySelector<HTMLElement>(":scope > .topbar-tools");
    if (!el || !tools) return;
    const measure = () => {
      if (el.clientWidth === 0) return;
      const style = getComputedStyle(el);
      const px = (value: string) => parseFloat(value) || 0;
      const gap = px(style.columnGap);
      if (!finding) {
        const pane = width(el.querySelector<HTMLElement>(":scope > .k-icon-btn"));
        // 右边一组向外伸出 8 px，盖住顶栏的右内边距。
        const outset = -px(getComputedStyle(tools).marginRight);
        taken.current = width(tools) - outset + gap + (pane ? pane + gap : 0);
      }
      // 与 .search 的右外边距同源。展开时按钮宽度沿用旧值，拖窗区仍跟随主区宽度变化。
      const drag = px(style.getPropertyValue("--topbar-drag"));
      const room = el.clientWidth - px(style.paddingLeft) - px(style.paddingRight) - taken.current - drag;
      // 纸签在宽顶栏里也是 .search 的子元素，换位时由纸签自己恢复焦点。
      const active = document.activeElement;
      const inSearch = !!el.querySelector(".search")?.contains(active) && !active?.closest(".search-lead");
      setFold((last) => {
        const next = searchFolds(last.folded, room);
        // 正在查找时窗口变窄：查找框直接是展开的，焦点不丢。
        const open = next && (last.folded ? last.finding : inSearch);
        return next === last.folded && open === last.finding && room === last.room
          ? last
          : { folded: next, finding: open, room };
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(tools);
    return () => observer.disconnect();
  }, [bar, finding, folded]);

  useLayoutEffect(() => {
    if (finding) field.current?.focus();
    else if (toButton.current) button.current?.focus();
    toButton.current = false;
  }, [finding, field]);

  const close = useCallback(() => setFold((last) => (last.finding ? { ...last, finding: false } : last)), []);
  useEffect(() => {
    if (!finding) return;
    const leave = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      // 查找框自己弹出的候选、菜单与浮层都算在查找里；它们开着时点别处只收浮层。
      if (!target || target.closest(".topbar > .search, .k-popup, .k-positioner") || !noOverlayOpen()) return;
      close();
    };
    document.addEventListener("pointerdown", leave, true);
    document.addEventListener("focusin", leave);
    return () => {
      document.removeEventListener("pointerdown", leave, true);
      document.removeEventListener("focusin", leave);
    };
  }, [finding, close]);

  return {
    folded,
    finding,
    button,
    /** 查找框收成钮时，前面的纸签最多占多宽。连一颗图标都放不下时是 0：整段让开，拖窗的空白不变窄。 */
    leadRoom: (count: number) => {
      const room = fold.room - findButton(count) - COLOR_BUTTON;
      return room < LEAD_BARE ? 0 : room;
    },
    /** Ctrl+F、/ 与查找钮：收着就先展开，再把焦点放进输入框。 */
    find: () => {
      if (folded && !finding) setFold((last) => ({ ...last, finding: true }));
      else field.current?.focus();
    },
    /** 顶栏里的 Esc：里层（打了一半的字、候选、菜单）先用；都没有时收回查找框，焦点回到查找钮。 */
    onKeyDown: (event: KeyboardEvent) => {
      if (!finding || !noOverlayOpen() || !escapeKey(event)) return;
      toButton.current = true;
      close();
    },
  };
}
