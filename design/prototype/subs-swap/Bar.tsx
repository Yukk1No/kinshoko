import { useState } from "react";
import { applyPose, pose, VARIANTS } from "./pose";

/** 点图标轨上的按钮（和画师自己点一样）。 */
const rail = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(".rail button")].find((b) => b.getAttribute("aria-label")?.startsWith(label))?.click();

/** 原型的切换条：换方案、慢放、日夜，以及换页、开关封印的快捷按钮。 */
export function Bar() {
  const [, redraw] = useState(0);
  const set = (change: () => void) => { change(); applyPose(); redraw((n) => n + 1); };
  const dark = pose.theme === "dark" || (pose.theme === null && matchMedia("(prefers-color-scheme: dark)").matches);
  return (
    <div className="proto-bar" role="toolbar" aria-label="原型方案">
      {VARIANTS.map((v) => (
        <button key={v.id} type="button" aria-pressed={pose.variant === v.id} onClick={() => set(() => { pose.variant = v.id; })}>
          {v.name}
        </button>
      ))}
      <span className="sep" />
      <button type="button" aria-pressed={pose.slow} onClick={() => set(() => { pose.slow = !pose.slow; })}>慢放</button>
      <button type="button" onClick={() => set(() => { pose.theme = dark ? "light" : "dark"; })}>{dark ? "日间" : "夜间"}</button>
      <span className="sep" />
      <button type="button" onClick={() => rail("订阅")}>去订阅页</button>
      <button type="button" onClick={() => rail("图片与文件夹")}>回图片页</button>
      <button type="button" onClick={() => rail("安全模式")}>开关封印</button>
    </div>
  );
}
