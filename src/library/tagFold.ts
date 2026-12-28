import { type RefObject, useLayoutEffect, useState } from "react";

/** 收起到哪一档：0 全部放出；1 收起低可信与已排除；2 中、低可信与已排除都收起。 */
export type TagFold = 0 | 1 | 2;

/** 收起之后纸底至少还留这么多空。 */
export const BREATH = 8;

/** 一档收法：`tight` 是各块之间收紧间距，`fold` 是标签收到哪一档。 */
export type Fit = { tight: boolean; fold: TagFold };

const ROOMY: Fit = { tight: false, fold: 0 };

/** 先收间距，再收标签：宽松间距只在标签全部放得出时用。 */
export function fitSteps(levels: readonly TagFold[]): Fit[] {
  return [ROOMY, ...levels.map((fold) => ({ tight: true, fold }))];
}

/** 最先放得下的一档；都放不下时用收得最多的。`need` 给出一档要占多高。 */
export function pickFit(steps: readonly Fit[], need: (step: Fit) => number, room: number): Fit {
  return steps.find((step) => need(step) + BREATH <= room) ?? steps[steps.length - 1];
}

/** 有什么可以收：没有低可信和已排除就没有第一档，没有中可信就没有第二档。 */
export function foldLevels({ low, mid, excluded }: { low: number; mid: number; excluded: number }): TagFold[] {
  const levels: TagFold[] = [0];
  if (low + excluded > 0) levels.push(1);
  if (mid > 0) levels.push(2);
  return levels;
}

/** 正在写字、展开着文件信息时标签不动，免得在手底下跳；放不下时只收紧间距。 */
const HOLD = "textarea:focus, .k-tag-alias :focus, .insp-file-info[open]";

/**
 * 间距与标签收多少由面板还有多少地方决定，不看窗口高度：放得下就用宽松间距、标签全部放出，放不下先收紧间距，
 * 再整档收低可信，最后整档收中可信。每一档都已经在页面里，样式按 `data-tight` 与 `data-fold` 决定；
 * 这里只改这两个属性、量高度，挑最先放得下的一档。`active` 是只选中一张。
 */
export function useTagFold(
  root: RefObject<HTMLElement | null>,
  active: boolean,
  levels: readonly TagFold[],
  content: unknown,
): Fit {
  const [fit, setFit] = useState<Fit>(ROOMY);
  const choices = levels.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: content 是换图或标签变化的信号，变了就重量一次。
  useLayoutEffect(() => {
    const box = root.current;
    const body = box?.closest<HTMLElement>(".insp-body");
    const panel = box?.closest<HTMLElement>(".selection");
    if (!active || !box || !body || !panel) {
      setFit(ROOMY);
      return;
    }
    const steps = fitSteps(choices.split(",").map(Number) as TagFold[]);
    const show = ({ tight, fold }: Fit) => {
      box.toggleAttribute("data-tight", tight);
      box.dataset.fold = String(fold);
    };
    const measure = () => {
      const { fold: before, open } = box.dataset;
      const now: Fit = { tight: box.dataset.tight !== undefined, fold: Number(before) as TagFold };
      const held = panel.querySelector(HOLD) !== null;
      if (held && now.tight) return;
      // 手动展开时先按收起算，收回去以后仍是合适的一档。
      delete box.dataset.open;
      const room = body.clientHeight - Number.parseFloat(getComputedStyle(body).paddingBottom);
      // 面板有余量时内容会撑到纸底，量的时候先收回自己的高度。
      panel.style.flex = "none";
      const top = body.getBoundingClientRect().top - body.scrollTop;
      const next = pickFit(
        held ? fitSteps([0]) : steps,
        (step) => {
          show(step);
          return panel.getBoundingClientRect().bottom - top;
        },
        room,
      );
      panel.style.flex = "";
      show(now);
      if (open !== undefined) box.dataset.open = open;
      setFit((old) => (old.tight === next.tight && old.fold === next.fold ? old : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    observer.observe(panel);
    // 写完备注离开时补量一次：写的时候标签没有重算。
    const left = () => requestAnimationFrame(measure);
    panel.addEventListener("focusout", left);
    // 展开、收起“文件与详情”后面板可能仍撑满纸底，尺寸不变。toggle 不冒泡，在捕获阶段接。
    panel.addEventListener("toggle", measure, true);
    return () => {
      observer.disconnect();
      panel.removeEventListener("focusout", left);
      panel.removeEventListener("toggle", measure, true);
    };
  }, [root, active, choices, content]);
  return levels.includes(fit.fold) ? fit : { ...fit, fold: 0 };
}
