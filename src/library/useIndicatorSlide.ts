import { useLayoutEffect, useRef, type RefObject } from "react";
import { onFoldEnd } from "../ui/useFoldPresence";
import { animateSafe, mix, tokenMs } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";

// 选中的行多半标 `aria-current="page"`；是“当前的一项”而不是页面的标 `"true"`。
const SELECTED = ':is(.k-row, .lib-head-name):is([aria-current="page"], [aria-current="true"])';

type Point = { x: number; y: number };
type Flight = { animation: Animation; from: Point; to: Point };

// 只扣掉图库本身还没走完的位移，不改变滚动区的坐标系。
function shift(group: HTMLElement) {
  const transform = getComputedStyle(group).transform;
  return transform && transform !== "none" ? new DOMMatrixReadOnly(transform).m42 : 0;
}

function anchor(row: HTMLElement, base: DOMRect) {
  const rect = row.getBoundingClientRect();
  const scroll = row.closest(".side-scroll");
  const group = row.closest<HTMLElement>(".lib-group");
  return {
    row,
    scroll,
    scrollTop: scroll?.scrollTop ?? 0,
    x: rect.left - base.left,
    y: rect.top - base.top + 8 - (group ? shift(group) : 0),
  };
}

// 进度已经套用了弹簧曲线，包含回弹超出终点的那一段。
function position({ animation, from, to }: Flight): Point {
  const progress = animation.effect!.getComputedTiming().progress ?? 0;
  return { x: mix(from.x, to.x, progress), y: mix(from.y, to.y, progress) };
}
const frame = ({ x, y }: Point) => ({ transform: `translate(${x}px, ${y}px)` });

// 静止时短条跟着行滚动。滑动时借用根上的 ::after，跨目录也不会被子树裁切。
export function useIndicatorSlide(nav: RefObject<HTMLElement | null>) {
  const refresh = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    const root = nav.current!;
    let last: ReturnType<typeof anchor> | null = null;
    let flight: Flight | null = null;
    let tops = new Map<HTMLElement, number>();
    const flips = new Map<HTMLElement, Animation>();

    function settle() {
      const active = flight;
      flight = null;
      active?.animation.cancel();
      delete root.dataset.sliding;
    }

    function update(layout = false) {
      const row = root.querySelector<HTMLElement>(SELECTED);
      const was = last;
      const groups = root.querySelectorAll<HTMLElement>(".lib-group");
      if (!layout && row === was?.row && groups.length === tops.size) return;
      const next = new Map(Array.from(groups, (el) => [el, el.offsetTop] as const));
      const to = row && anchor(row, root.getBoundingClientRect());
      last = to;
      const style = getComputedStyle(root);
      const duration = tokenMs("--t-slow", style);
      const time = tokenMs("--t-indicator", style);
      const ease = style.getPropertyValue("--ease").trim();
      const spring = style.getPropertyValue("--spring").trim();
      const reduced = reducedNow();
      const previousTop = was?.scroll?.scrollTop ?? 0;
      // 所有终点一起读完再播放。手动展开结束只更新快照，避免重复滑动。
      const moves = [];
      if (!layout && duration && !reduced) {
        for (const [el, top] of next) {
          const old = tops.get(el);
          if (old !== undefined && old !== top) moves.push({ el, dy: old - top + (flips.has(el) ? shift(el) : 0) });
        }
      }
      tops = next;
      for (const { el, dy } of moves) {
        flips.get(el)?.cancel();
        flips.delete(el);
        const animation = animateSafe(
          el,
          [{ transform: `translateY(${dy}px)` }, { transform: "none" }],
          { duration, easing: ease },
          (ended) => {
            if (flips.get(el) === ended) flips.delete(el);
          },
        );
        if (animation) flips.set(el, animation);
      }
      if (!to || !was || reduced) return settle();
      if (row === was.row && (!flight || (flight.to.x === to.x && flight.to.y === to.y))) return;
      const from = flight ? position(flight) : { x: was.x, y: was.y + was.scrollTop - previousTop };
      settle();
      if (!time) return;
      root.dataset.sliding = "";
      const animation = animateSafe(
        root,
        [frame(from), frame(to)],
        { duration: time, easing: spring, pseudoElement: "::after", fill: "both" },
        (ended) => {
          if (flight?.animation === ended) settle();
        },
      );
      if (animation) flight = { animation, from, to };
    }
    refresh.current = update;
    const stop = onFoldEnd(root, () => update(true));
    // 切库后滚动范围可能缩短。若已按新 scrollTop 定位，迟到的 scroll 无需重播。
    const scrolled = () => {
      if (flight && last?.scroll && last.scrollTop !== last.scroll.scrollTop) update(true);
    };
    root.addEventListener("scroll", scrolled, true);
    return () => {
      stop();
      root.removeEventListener("scroll", scrolled, true);
      for (const animation of flips.values()) animation.cancel();
      settle();
    };
  }, [nav]);
  useLayoutEffect(() => refresh.current());
}
