import { type RefObject, useLayoutEffect, useState } from "react";

/** 收起到哪一档：0 全部放出；1 收起低可信与已排除；2 中、低可信与已排除都收起。 */
export type TagFold = 0 | 1 | 2;

/** 收起之后纸底至少还留这么多空。 */
export const BREATH = 8;

/** 最先放得下的一档；都放不下时用收得最多的。`need` 给出一档要占多高。 */
export function pickFold(levels: readonly TagFold[], need: (level: TagFold) => number, room: number): TagFold {
  return levels.find((level) => need(level) + BREATH <= room) ?? levels[levels.length - 1];
}

/** 有什么可以收：没有低可信和已排除就没有第一档，没有中可信就没有第二档。 */
export function foldLevels({ low, mid, excluded }: { low: number; mid: number; excluded: number }): TagFold[] {
  const levels: TagFold[] = [0];
  if (low + excluded > 0) levels.push(1);
  if (mid > 0) levels.push(2);
  return levels;
}

/** 正在写字、展开着文件信息时不重算，免得标签在手底下跳。 */
const HOLD = "textarea:focus, .k-tag-alias :focus, .insp-file-info[open]";

/**
 * 标签收多少由面板还有多少地方决定：放得下就全部放出，放不下先整档收低可信，再整档收中可信。
 * 三档都已经在页面里，样式按 `data-fold` 决定显示哪些；这里只改这个属性、量高度，挑最先放得下的一档。
 */
export function useTagFold(root: RefObject<HTMLElement | null>, levels: readonly TagFold[], content: unknown): TagFold {
  const [fold, setFold] = useState<TagFold>(0);
  const choices = levels.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: content 是换图或标签变化的信号，变了就重量一次。
  useLayoutEffect(() => {
    const box = root.current;
    const body = box?.closest<HTMLElement>(".insp-body");
    const panel = box?.closest<HTMLElement>(".selection");
    const allowed = choices.split(",").map(Number) as TagFold[];
    if (!box || !body || !panel || allowed.length === 1) {
      setFold(0);
      return;
    }
    const measure = () => {
      if (panel.querySelector(HOLD)) return;
      const { fold: before, open } = box.dataset;
      // 手动展开时先按收起算，收回去以后仍是合适的一档。
      delete box.dataset.open;
      const room = body.clientHeight - Number.parseFloat(getComputedStyle(body).paddingBottom);
      // 面板有余量时内容会撑到纸底，量的时候先收回自己的高度。
      panel.style.flex = "none";
      const top = body.getBoundingClientRect().top - body.scrollTop;
      const next = pickFold(
        allowed,
        (level) => {
          box.dataset.fold = String(level);
          return panel.getBoundingClientRect().bottom - top;
        },
        room,
      );
      panel.style.flex = "";
      if (before !== undefined) box.dataset.fold = before;
      if (open !== undefined) box.dataset.open = open;
      setFold(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    observer.observe(panel);
    // 写完备注离开时补量一次：写的时候面板高度变了也没有重算。
    const left = () => requestAnimationFrame(measure);
    panel.addEventListener("focusout", left);
    return () => {
      observer.disconnect();
      panel.removeEventListener("focusout", left);
    };
  }, [root, choices, content]);
  return levels.includes(fold) ? fold : 0;
}
