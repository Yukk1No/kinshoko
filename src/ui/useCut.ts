import { useState, type PointerEvent } from "react";
import { flushSync } from "react-dom";

/**
 * 文字被截断时才给悬停提示（`Tip`）：指针移进来的那一刻现量，返回“截断了没有”和挂在元素上的 `onPointerEnter`。
 * 量完当场提交：Base UI 靠紧跟着的 `mouseenter` 开始计时，等下一次渲染才启用就错过了，第一次悬停不弹。
 */
export function useCut(axis: "width" | "height"): [boolean, (event: PointerEvent<HTMLElement>) => void] {
  const [cut, setCut] = useState(false);
  const measure = ({ currentTarget: el }: PointerEvent<HTMLElement>) => {
    const next = axis === "width" ? el.scrollWidth > el.clientWidth : el.scrollHeight > el.clientHeight;
    if (next !== cut) flushSync(() => setCut(next));
  };
  return [cut, measure];
}
