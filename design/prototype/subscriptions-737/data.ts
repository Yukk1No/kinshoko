// 原型的假数据与状态：pixiv 作品（不含任何真实图片，缩略图是按编号生成的色块）、收藏 / 收进图库的状态。
// 只在内存里，刷新页面就复原。
import { useSyncExternalStore } from "react";

export type Page = { id: string; w: number; h: number };
export type Work = {
  id: string;
  title: string;
  artist: Artist;
  tags: string[];
  pages: Page[];
  postedAt: string;
  /** 动图（ugoira）收不进图库，只能 pixiv 收藏。 */
  kind: "illust" | "manga" | "ugoira";
  /** pixiv 收藏（作品级） */
  bookmarked: boolean;
  /** 收进了哪个图库；一页都没收为 null */
  collected: string | null;
  /** 已收进图库的页（从 0 数）。多页作品可以只收几页。 */
  got: Set<number>;
};
export type Artist = { id: string; name: string; followed: boolean; /** 关注后新作自动收进的图库（只选图库，不选文件夹） */ library: string };

export const LIBRARIES = ["工作参考", "私人收藏"];

const artists: Artist[] = [
  { id: "a1", name: "Mika", followed: true, library: "工作参考" },
  { id: "a2", name: "灯里", followed: true, library: "工作参考" },
  { id: "a3", name: "nekoya", followed: false, library: "工作参考" },
  { id: "a4", name: "Sora", followed: true, library: "工作参考" },
  { id: "a5", name: "川原 蒼", followed: false, library: "工作参考" },
  { id: "a6", name: "pomu", followed: true, library: "私人收藏" },
];
const titles = ["放学后", "雨宿り", "夏の終わり", "练习", "制服", "光と影", "海辺", "落書き", "青", "夜の街", "花冠", "冬服まとめ", "ポーズ集", "手の練習", "猫", "朝", "秋色", "背景练习", "表情差分", "色彩研究"];
const shapes = [[3, 4], [4, 3], [2, 3], [1, 1], [3, 5], [16, 9], [4, 5], [9, 16], [3, 4], [5, 7]];
const tagPool = ["オリジナル", "女の子", "制服", "風景", "落書き", "ポニーテール", "創作", "背景", "手", "猫耳", "夕焼け", "漫画"];

/** 多页作品：这几件有 3–6 页。 */
const multi = new Map([[1, 4], [5, 3], [9, 6], [14, 3], [19, 5], [26, 4], [33, 3]]);
/** 已收进图库 / pixiv 收藏 的样本状态：四种组合都有（自动订阅会出现“收进了但没 pixiv 收藏”，「我的收藏」里会有“收藏了但没收进图库”）。 */
const collectedAt = new Map([[2, "工作参考"], [7, "工作参考"], [9, "工作参考"], [12, "私人收藏"], [14, "工作参考"], [21, "工作参考"]]);
/** 多页作品只收了其中几页。 */
const partly = new Map([[9, [0, 2]], [14, [0]]]);
/** 前几年在 pixiv 上收藏的、那时还没用这个程序：收藏了但没收进图库（16、22、25…）。 */
const bookmarkedAt = new Set([7, 14, 16, 21, 22, 25, 28, 31, 35, 38, 41, 44]);
/** 动图（单页）。 */
const ugoira = new Set([6, 30]);

let seed = 100;
export const works: Work[] = Array.from({ length: 48 }, (_, i) => {
  const [sw, sh] = shapes[(i * 7) % shapes.length];
  const count = multi.get(i) ?? 1;
  const pages = Array.from({ length: count }, (_, k) => {
    // 多页作品各页尺寸略有不同（漫画页大多同尺寸）。
    const [w, h] = k === 0 ? [sw, sh] : shapes[(i + k * 3) % shapes.length];
    const s = seed++;
    return { id: `p${s}-${w * 300}x${h * 300}`, w: w * 300, h: h * 300 };
  });
  const artist = artists[(i * 5) % artists.length];
  return {
    id: String(120400 + i * 37),
    title: titles[i % titles.length],
    artist,
    tags: [tagPool[i % tagPool.length], tagPool[(i * 3 + 1) % tagPool.length], tagPool[(i * 5 + 2) % tagPool.length]].filter((t, k, a) => a.indexOf(t) === k),
    pages,
    postedAt: `11月${27 - Math.floor(i / 4)}日`,
    kind: ugoira.has(i) ? "ugoira" : i % 9 === 4 ? "manga" : "illust",
    bookmarked: bookmarkedAt.has(i),
    collected: collectedAt.get(i) ?? null,
    got: new Set(collectedAt.has(i) ? (partly.get(i) ?? pages.map((_, k) => k)) : []),
  };
});

export const artistList = artists;
const byPage = new Map<string, { work: Work; page: number }>();
for (const work of works) work.pages.forEach((p, page) => byPage.set(p.id, { work, page }));
export const findPage = (id: string) => byPage.get(id) ?? null;
export const findWork = (id: string) => works.find((w) => w.id === id) ?? null;

// ---- 状态变化（收藏、收进图库、关注），界面订阅 version 重新渲染 ----
let version = 0;
const listeners = new Set<() => void>();
export function changed() {
  version += 1;
  for (const l of listeners) l();
}
export function useVersion() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
}

/** 失败演示（原型条里能关掉）：
 *  - pixiv：写 pixiv 收藏时“网络中断”，图照常收进图库；
 *  - collect：pixiv 收藏写上了，收图失败；
 *  - limited：pixiv 说请求太多，批量到这件就停下。
 *  expired：pixiv 登录失效，什么都写不了。 */
export const failing = {
  on: true,
  pixiv: new Set([works[3].id, works[10].id]),
  collect: new Set([works[11].id]),
  limited: new Set([works[18].id]),
  expired: false,
};

/** 正在写的作品（卡片角上转圈）。 */
export const busy = new Set<string>();

export const canCollect = (w: Work) => w.kind !== "ugoira";
export const allIn = (w: Work) => w.got.size === w.pages.length;
/** 还没收进图库的页。 */
export const missing = (w: Work) => w.pages.map((_, k) => k).filter((k) => !w.got.has(k));
/** pixiv 动作的延迟：批量时一件一件按顺序做。 */
export const STEP_MS = 450;

/** 「我的收藏」的同步开关：打开后 pixiv 上的收藏自动收进图库。 */
export const bookmarkSync = { on: false, library: "工作参考" };

/** 榜单的“自动收”开关：每个榜一个，打开后每天收前 50 名。 */
export const rankingAuto: Record<string, boolean> = { day: false, week: false, month: false };
