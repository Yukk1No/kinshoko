// 尺子上的位置：颜色画在哪里、指针底下是什么颜色、框边拖到哪里算哪一档。只做几何，尺寸由组件量好传进来。
import type { ColorTolerance } from "../bindings/ColorTolerance";
import type { ColorSearch } from "./colorSearch";
import type { Mark, Marks } from "./mark";
import { clamp, lch } from "./oklab";
import { type Reach, reachOf, TOLERANCES } from "./reach";
import { BLEED, GREYS, type Lane, type Ridge, type Strip, washAt, washHex, xOf, yOf } from "./wash";

export type HueLane = { width: number; height: number; ridge: Strip; vivid: Strip; muted: Strip };
export type GreyLane = { width: number; height: number; ridge: Strip; steps: Strip };
export type RulerLayout = { hue: HueLane; grey: GreyLane };
export type Role = "hue" | "grey";

/** 指针底下的那一种。`own` 是正在找的第几种，还没找的是 -1；`side` 是指着哪一头的把手。 */
export type Peek = { hex: string; own: number; side: -1 | 0 | 1 };

/** 一种颜色在尺上占的一块；(x, y) 是它自己那一点。 */
export type Place = {
  role: Role;
  reach: Reach;
  left: number;
  width: number;
  top: number;
  height: number;
  x: number;
  y: number;
};

/** 框的位置，直接由找的范围算出来。 */
export function place(layout: RulerLayout, hex: string, tolerance: ColorTolerance): Place {
  const reach = reachOf(hex, tolerance);
  if (reach.band === "grey") {
    const { width, steps } = layout.grey;
    const w = width / 10;
    return {
      role: "grey",
      reach,
      left: (9 - reach.to) * w,
      width: (reach.to - reach.from + 1) * w,
      top: steps[0],
      height: steps[1],
      x: (9 - reach.at + 0.5) * w,
      y: steps[0] + steps[1] / 2,
    };
  }
  const { width: W, vivid, muted } = layout.hue;
  const lane = reach.band === "vivid" ? vivid : muted;
  const yAt = (L: number) => lane[0] + yOf(L, reach.band as Lane) * lane[1];
  const half = (reach.dh / 360) * W;
  const x = xOf(reach.h) * W;
  const top = reach.both ? vivid[0] : yAt(reach.L + reach.dL);
  const bottom = reach.both ? muted[0] + muted[1] : yAt(reach.L - reach.dL);
  return {
    role: "hue",
    reach,
    left: x - half,
    width: half * 2,
    top,
    height: Math.max(12, bottom - top),
    x,
    y: yAt(reach.L),
  };
}

/** 色相是一圈，框跨过两头时另一头接着画。值是要挪过去多少。 */
export function lapsOf(layout: RulerLayout, p: Place): number[] {
  if (p.role === "grey") return [0];
  const W = layout.hue.width;
  return [0, ...(p.left < 0 ? [W] : []), ...(p.left + p.width > W ? [-W] : [])];
}

/** 指针所在的颜色：和画色谱用的是同一个函数。x、y 从这条尺的左上角算起。 */
export function colorAt(layout: RulerLayout, role: Role, x: number, y: number): string {
  if (role === "grey") return GREYS[9 - clamp(Math.floor((x / layout.grey.width) * 10), 0, 9)];
  const { width, vivid, muted } = layout.hue;
  const low = y >= (vivid[0] + vivid[1] + muted[0]) / 2;
  const [top, height] = low ? muted : vivid;
  return washHex(low ? "muted" : "vivid", x / width, (y - top) / height);
}

/** 框边拖到哪里，落在哪一档。mid 是抓住的那个框的正中：按它算，拖过头也不会绕到色相另一头又变窄。 */
export function toleranceAt(layout: RulerLayout, hex: string, x: number, mid: number): ColorTolerance {
  const reach = reachOf(hex, "tight");
  if (reach.band === "grey") {
    const off = Math.abs(x / (layout.grey.width / 10) - (9 - reach.at + 0.5));
    return off < 1 ? "tight" : off < 2.5 ? "medium" : "broad";
  }
  const off = (Math.abs(x - mid) / layout.hue.width) * 360;
  const [a, m, z] = TOLERANCES.map((t) => (reachOf(hex, t) as { dh: number }).dh);
  return off < (a + m) / 2 ? "tight" : off < (m + z) / 2 ? "medium" : "broad";
}

/** 方向键一点点挪：左右是色相，上下是深浅；黑白灰一格一格走。 */
export function nudged(hex: string, across: number, up: number): string {
  const { L, h } = lch(hex);
  const reach = reachOf(hex, "tight");
  if (reach.band === "grey") return GREYS[clamp(reach.at - across + up, 0, 9)];
  return washAt(reach.band, L + up * 0.03, (h + across * 4 + 360) % 360);
}

export type Frame = {
  position: number;
  wrapped: boolean;
  index: number;
  role: Role;
  left: number;
  top: number;
  width: number;
  height: number;
};
type Side = Marks & { list: Mark[]; detents: Mark[]; ridges: Ridge[] };
export type Drawing = { hue: Side; grey: Side; frames: Frame[] };

/** 尺上要画的全部：选中的几块、它们上方亮着的山、拖边界时另外两档的虚点，和一一对应、能按能拖的框。 */
export function drawing(layout: RulerLayout, search: ColorSearch, peek: Peek | null, pulling: boolean): Drawing {
  const empty = (): Side => ({ list: [], detents: [], ridges: [] });
  const out: Drawing = { hue: empty(), grey: empty(), frames: [] };
  const add = (p: Place, kind: Mark["kind"], seed: number, hex: string, more: Partial<Mark> = {}) => {
    const side = layout[p.role];
    const host = side.width;
    const lanes: Strip[] = p.role === "hue" ? [layout.hue.vivid, layout.hue.muted] : [layout.grey.steps];
    // 离一笔的上下边只差一点点时，就用那一笔自己的毛边
    const floor = lanes.find(([y, h]) => Math.abs(p.top + p.height - y - h) < 5);
    for (const dx of lapsOf(layout, p)) {
      const x = p.left + dx;
      const inside = p.x + dx >= 0 && p.x + dx <= host;
      const cramped = p.role === "grey" && host < 200;
      const mark: Mark = {
        x,
        y: p.top,
        w: p.width,
        h: floor ? floor[0] + floor[1] - p.top : p.height,
        kind,
        seed,
        hex,
        role: p.role,
        host,
        lanes,
        ...more,
        flushTop: lanes.some(([y]) => Math.abs(p.top - y) < 3.5),
        flushBottom: floor !== undefined,
        dot: inside && kind !== "ghost" && !cramped ? [p.x + dx, p.y] : null,
      };
      if (kind === "detent") {
        out[p.role].detents.push(mark);
        continue;
      }
      out[p.role].list.push(mark);
      const from = Math.max(-BLEED, x);
      const to = Math.min(host + BLEED, x + p.width);
      out[p.role].ridges.push({ x: from, y: -BLEED, w: to - from, h: side.ridge[1] + BLEED });
    }
  };
  search.list.forEach(({ hex }, index) => {
    const p = place(layout, hex, search.tolerance);
    const on = index === search.cur;
    if (on && pulling)
      TOLERANCES.forEach((tolerance, t) => {
        if (tolerance !== search.tolerance) add(place(layout, hex, tolerance), "detent", t + 5, hex);
      });
    const near = peek?.own === index;
    add(p, on ? "on" : "set", index * 3 + 1, hex, { near, hot: near ? peek.side : 0 });
    for (const dx of lapsOf(layout, p))
      out.frames.push({
        position: layout[p.role].width ? Math.round((1000 * p.x) / layout[p.role].width) / 10 : 0,
        wrapped: dx !== 0,
        index,
        role: p.role,
        left: p.left + dx,
        top: p.top,
        width: p.width,
        height: p.height,
      });
  });
  if (peek && peek.own < 0) add(place(layout, peek.hex, search.tolerance), "ghost", 40, peek.hex);
  // 正在微调的画在最后，叠着也看得全
  for (const side of [out.hue, out.grey]) side.list.sort((a, b) => Number(a.kind === "on") - Number(b.kind === "on"));
  return out;
}

/** 选中以外还剩几分颜料：还没选时整张足料；选了别处冲淡；指针回到色谱上要接着挑，颜料回来一半。 */
export const wetness = (chosen: number, peeking: boolean, pulling: boolean) =>
  chosen === 0 ? (peeking ? 0.55 : 1) : pulling ? 0.12 : peeking ? 0.42 : 0;

/** 预告的纸条放在哪里：贴着高亮的那一段，放不下就换到另一边。`offset` 是这条尺离整行左边多远。 */
export function tipLeft(p: Place, host: number, offset: number, tip: number, total: number): number {
  const right = offset + Math.min(host, p.left + p.width) + 6;
  const left = right + tip <= total ? right : offset + Math.max(0, p.left) - tip - 6;
  return clamp(left, 0, Math.max(0, total - tip));
}
