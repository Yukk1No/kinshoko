import { useEffect, useRef, useState } from "react";
import type { ColorFilter } from "../bindings/ColorFilter";
import { isLensChanged } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { colorCountsKey, colorCountsMirror, type ColorPlace, colorSpreadKey, colorSpreadMirror } from "../state/colors";
import { NO_TREE } from "./colorSearch";
import type { Counts } from "./wash";

/** 张数从哪里数、用哪一批色卡。墙和所有预告共用一份，预告几张点下去就是几张。 */
export type ColorSource = {
  /** 正在看的地方：范围与查找条件。 */
  here: Omit<ColorPlace, "paletteVersion">;
  safe: boolean;
  version: number | null;
  /** 墙已经按颜色在查、还没回话时先等它：以墙用的那一批为准。 */
  ready: boolean;
  adopt: (version: number) => void;
  onError: (error: unknown) => void;
};

export const EVERYWHERE: ColorSource["here"] = {
  scope: { kind: "all" },
  conditions: NO_TREE,
  cursor: null,
  limit: 1,
  knownPlaceholders: [],
  stackSets: false,
};
/** 不管现在看着哪里，都数整个图库。 */
export const everywhere = (source: ColorSource): ColorSource => ({ ...source, here: EVERYWHERE });

export const placeOf = ({ here, version }: ColorSource): ColorPlace =>
  version === null ? here : { ...here, paletteVersion: version };

/** 第一个答案用的是哪一批，之后就都用哪一批。 */
export function useAdopt(palettes: { version: number } | null | undefined, adopt: (version: number) => void) {
  const version = palettes?.version;
  useEffect(() => {
    if (version !== undefined) adopt(version);
  }, [version, adopt]);
}

/** 每组条件各有几张，顺序同 `filters`；还没数出来时是 null，不拿上一组的张数顶替。 */
export function useColorCounts(source: ColorSource, filters: readonly ColorFilter[], enabled = true): number[] | null {
  const key = colorCountsKey(placeOf(source), filters, source.safe);
  const mirror = useBackendMirror(colorCountsMirror, key, enabled && source.ready && filters.length > 0);
  useAdopt(mirror.value?.palettes, source.adopt);
  useMirrorErrorReport(mirror.error, source.onError, isLensChanged);
  return mirror.value?.counts ?? null;
}

const NO_COUNTS: Counts = { hue: Array(90).fill(0), grey: Array(10).fill(0), most: 1, key: "" };

/** 色谱上面的山。换地方、换一批色卡时，新的读到以前留着原来的，山不会塌下去再长出来。 */
export function useColorSpread(source: ColorSource, enabled = true) {
  const mirror = useBackendMirror(
    colorSpreadMirror,
    colorSpreadKey(placeOf(source), source.safe),
    enabled && source.ready,
  );
  useAdopt(mirror.value?.palettes, source.adopt);
  useMirrorErrorReport(mirror.error, source.onError, isLensChanged);
  const last = useRef<Counts>(NO_COUNTS);
  if (mirror.value) {
    const { hues, greys } = mirror.value;
    const key = JSON.stringify([hues, greys]);
    if (key !== last.current.key) last.current = { hue: hues, grey: greys, most: Math.max(1, ...hues, ...greys), key };
  }
  return { counts: last.current, palettes: mirror.value?.palettes ?? null };
}

/** 停稳以后的值：指针划过色谱时不为路过的每一点都问一次后端。换成 null 立刻生效。 */
export function useSettled<T>(value: T | null, ms: number): T | null {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === null) return setSettled(null);
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return value === null ? null : settled;
}
