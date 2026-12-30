import type { CSSProperties } from "react";
import { Dab } from "./Dab";
import { PRESETS } from "./naming";
import { clamp } from "./oklab";

/** 盘里的七格，照色相排一圈，都取自选色区的试色。朱红、蓝太跳，留在选色区。 */
const PANS = (["sakura", "skin", "warmYellow", "grass", "cyan", "sky", "greyPurple"] as const).map(
  (name) => PRESETS.find((one) => one.name === name)!.hex,
);

/** 第几格里有多少颜料：一格上满了才轮到下一格。 */
const wet = (share: number, i: number) => Math.round(clamp(share * PANS.length - i, 0, 1) * 100) / 100;

type PanProps = { i: number; amount: number; now?: boolean; width: number; height: number };

/** `now` 是正在上的那一格。 */
function Pan({ i, amount, now = false, width, height }: PanProps) {
  const brush = { hex: PANS[i], width, height, r: height * 0.45, rough: 0.8 };
  return (
    <i
      className="pan"
      data-now={now || undefined}
      data-full={amount === 1 || undefined}
      style={{ "--i": i, "--wet": amount } as CSSProperties}
    >
      <Dab {...brush} />
      <Dab {...brush} />
    </i>
  );
}

/**
 * 水彩盘：后台整理颜色走到哪了，一格格上色。没轮到的格子只有一层清水，轮到的颜料在水里化开。
 * `round` 时摆成一圈，放在写不下字的圆钮里。只是样子，剩几张由旁边的文字或名称说。
 */
export function Pans({ share, round = false }: { share: number; round?: boolean }) {
  const now = share < 1 ? Math.floor(share * PANS.length) : -1;
  return (
    <span className={round ? "pans is-round" : "pans"} aria-hidden="true">
      {PANS.map((hex, i) => (
        <Pan key={hex} i={i} now={i === now} amount={wet(share, i)} width={round ? 6 : 9} height={round ? 6 : 12} />
      ))}
    </span>
  );
}

/** 单独一格时至少有这么多颜料：刚开始、刚换到下一格时也看得出是一格颜料，不是一个淡印子。 */
const DAMP = 0.4;

/** 只放得下一格的地方：正在上的那一格。 */
export function OnePan({ share }: { share: number }) {
  const i = Math.min(PANS.length - 1, Math.floor(share * PANS.length));
  return (
    <span className="pans" aria-hidden="true">
      <Pan i={i} amount={Math.max(DAMP, wet(share, i))} width={8} height={8} />
    </span>
  );
}
