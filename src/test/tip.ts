import { fireEvent, waitFor } from "@testing-library/react";
import { flushEffects, hover } from "./hover";

/** 打开元素上的悬停提示（`Tip`），返回提示里的文字。先聚焦；聚焦不弹的（`focus={false}`）再模拟悬停。 */
export async function tipText(el: Element): Promise<string> {
  // 聚焦和悬停都靠 Base UI 在 effect 里挂上的监听，先让它们挂好（#926）。
  flushEffects();
  fireEvent.focus(el);
  hover(el);
  const tip = await waitFor(
    () => {
      const open = [...document.querySelectorAll<HTMLElement>(".k-tip")].at(-1);
      if (!open) throw new Error("提示没有打开");
      return open;
    },
    { timeout: 2000 },
  );
  return tip.textContent ?? "";
}
