// 样本后端的按颜色找图：每张样图有几种颜色、各占多少，张数和结果都从同一个 `find` 算，预告几张点下去就是几张。
// 正式的评分在核心（crates/kinshoko-core/src/library/palette）；这里只求动得起来，数字和正式程序不一样。
//
// `catalog=<地址>` 换成一份带真图的样本：[{ id, w, h, found: [[L, C, h, 占比]…], name?, tags? }]，图由提供它的服务器回。
// `times=20` 把所有张数放大，看“999+”；`pending=30` 当作还有这么多张旧图没算完颜色（和 `times` 相乘；右下角写进度，多了顶栏的入口打不开）。
import { emit } from "@tauri-apps/api/event";
import type { ColorCounts } from "../../../src/bindings/ColorCounts";
import type { ColorFilter } from "../../../src/bindings/ColorFilter";
import type { ColorPreview } from "../../../src/bindings/ColorPreview";
import type { ColorSpread } from "../../../src/bindings/ColorSpread";
import type { ColorTolerance } from "../../../src/bindings/ColorTolerance";
import type { PaletteCoverage } from "../../../src/bindings/PaletteCoverage";
import type { PaletteFillStatus } from "../../../src/bindings/PaletteFillStatus";
import type { WorkspaceCard } from "../../../src/bindings/WorkspaceCard";
import type { WorkspaceQuery } from "../../../src/bindings/WorkspaceQuery";
import { toHex } from "../../../src/colors/oklab";
import { type Reach, reachOf, stepOf } from "../../../src/colors/reach";
import { STATE_CHANGED_EVENT } from "../../../src/ipc/stateEvents";

/** [L, C, h, 占比]，OKLCH。 */
type Found = [number, number, number, number];
export type Sample = { card: WorkspaceCard; found: Found[]; name?: string; tags?: string[] };

const params = new URLSearchParams(location.search);
const times = Number(params.get("times") ?? 1);
let waiting = Number(params.get("pending") ?? 0);
/** `later=30`：最后这么多张先不在图库里，`importImages()` 时才导入，颜色都还没算。 */
const later = Number(params.get("later") ?? 0);
let imported = later === 0;
export const inLibrary = <T,>(all: T[]) => (imported ? all : all.slice(0, -later));
/** 途中导入：图库多出 `later` 张，等着算颜色。 */
export function importLater() {
  if (imported) return;
  imported = true;
  waiting = later;
}

/** 色块样张的颜色，同 vite.config.ts。 */
export function swatchColors(n: number): Found[] {
  const hue = (n * 47) % 360;
  const light = (38 + ((n * 29) % 40)) / 100;
  const chroma = n % 5 === 0 ? 0 : 0.03 + ((n * 13) % 9) / 100;
  return [
    [light, chroma, hue, 0.45],
    [Math.max(0.18, light - 0.22), chroma * 0.8, (hue + 28) % 360, 0.35],
    [Math.min(0.94, light + 0.24), chroma * 0.6, (hue + 340) % 360, 0.2],
  ];
}

const LEAST = { vivid: 0.012, muted: 0.035, grey: 0.07 };
const apartBy = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
function inReach(r: Reach, [L, C, h]: Found) {
  if (r.band === "grey") return C < 0.03 && stepOf(L) >= r.from && stepOf(L) <= r.to;
  if (C < 0.03 || Math.abs(L - r.L) > r.dL) return false;
  if (!r.both && (r.band === "muted" ? C >= 0.082 : C < 0.056)) return false;
  return apartBy(h, r.h) <= r.dh;
}
function amount({ found }: Sample, r: Reach) {
  const sum = found.reduce((all, one) => (inReach(r, one) ? all + one[3] : all), 0);
  return sum >= LEAST[r.band] ? sum : 0;
}
/** 几种都要有时，每种各认图里不同的一处。 */
function distinct({ found }: Sample, reaches: Reach[]) {
  const lists = reaches.map((r) => found.flatMap((one, i) => (inReach(r, one) ? [i] : [])));
  const taken = new Map<number, number>();
  const seat = (k: number, tried: Set<number>): boolean =>
    lists[k].some((i) => {
      if (tried.has(i)) return false;
      tried.add(i);
      const holder = taken.get(i);
      if (holder !== undefined && !seat(holder, tried)) return false;
      taken.set(i, k);
      return true;
    });
  return lists.every((_, k) => seat(k, new Set()));
}
export function find(pool: Sample[], { all, any, tolerance }: ColorFilter): Sample[] {
  const must = all.map((c) => reachOf(toHex(c), tolerance));
  const either = any.map((c) => reachOf(toHex(c), tolerance));
  const hits = pool.flatMap((sample) => {
    const got = must.map((r) => amount(sample, r));
    if (got.some((v) => !v) || (must.length > 1 && !distinct(sample, must))) return [];
    const best = either.length ? Math.max(...either.map((r) => amount(sample, r))) : 1;
    return best ? [{ sample, score: Math.min(1, ...got.map(Math.sqrt)) * Math.sqrt(best) }] : [];
  });
  return hits.sort((a, b) => b.score - a.score).map(({ sample }) => sample);
}

export function colorReplies(samples: () => Sample[], inPlace: (query: WorkspaceQuery) => Sample[]) {
  const fill: PaletteFillStatus = { state: "idle", filled: 0, failed: 0, remaining: waiting, version: 1 };
  const late = () => new Set(samples().slice(-waiting || Infinity));
  /** 用到哪一批为止：第一批里没有还没算完的那几张。 */
  const at = (query: WorkspaceQuery) => {
    const pool = inPlace(query);
    const version = query.paletteVersion ?? fill.version;
    const missing = version >= 2 ? new Set<Sample>() : late();
    const ready = pool.filter((sample) => !missing.has(sample));
    const palettes: PaletteCoverage = {
      ready: ready.length * times,
      pending: (pool.length - ready.length) * times,
      version,
    };
    return { ready, palettes };
  };
  const push = () => emit(STATE_CHANGED_EVENT, { topics: ["palette-fill"] });
  const advance = async (remaining: number) => {
    fill.filled = waiting * times - remaining;
    fill.remaining = remaining;
    fill.state = remaining ? "running" : "completed";
    fill.version = remaining ? 1 : 2;
    await push();
  };
  // 截图和检查脚本用它推进后台补色；自己不会往前走，画面停得住。
  (window as unknown as { fillPalettes: typeof advance }).fillPalettes = advance;

  return {
    browse(query: WorkspaceQuery) {
      if (!query.colors) return null;
      const { ready, palettes } = at(query);
      const hits = find(ready, query.colors);
      return { cards: hits.map(({ card }) => card), total: hits.length * times, palettes };
    },
    replies: {
      color_counts: ({ query, filters }: { query: WorkspaceQuery; filters: ColorFilter[] }): ColorCounts => {
        const { ready, palettes } = at(query);
        return { counts: filters.map((filter) => find(ready, filter).length * times), palettes };
      },
      color_spread: ({ query }: { query: WorkspaceQuery }): ColorSpread => {
        const { ready, palettes } = at(query);
        const count = (least: number, fits: (one: Found) => boolean) =>
          ready.filter(({ found }) => found.reduce((sum, one) => (fits(one) ? sum + one[3] : sum), 0) >= least).length *
          times;
        return {
          hues: Array.from({ length: 90 }, (_, k) =>
            count(0.08, ([, C, h]) => C >= 0.03 && apartBy(h, (337 + 4 * k) % 360) <= 10),
          ),
          greys: Array.from({ length: 10 }, (_, s) => count(0.07, ([L, C]) => C < 0.03 && stepOf(L) === s)),
          palettes,
        };
      },
      color_preview: ({
        query,
        color,
        tolerance,
        limit,
      }: {
        query: WorkspaceQuery;
        color: [number, number, number];
        tolerance: ColorTolerance;
        limit: number;
      }): ColorPreview => {
        const { ready, palettes } = at(query);
        const hits = find(ready, { all: [color], any: [], tolerance });
        return { count: hits.length * times, cards: hits.slice(0, limit).map(({ card }) => card), palettes };
      },
      palette_fill_start: () => {
        if (fill.state === "idle") Object.assign(fill, { state: "running", remaining: waiting * times });
        return { ...fill };
      },
      palette_fill_cancel: () => null,
      palette_fill_status: () => ({ ...fill }),
    },
  };
}
