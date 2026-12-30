import { useCallback, useEffect, useMemo, useState } from "react";
import type { ColorFilter } from "../bindings/ColorFilter";
import { colorFilter, type ColorSearch, NO_COLORS } from "./colorSearch";

export type ColorView = ReturnType<typeof useColorSearch>;

/**
 * 正在按哪几种颜色找，以及用到哪一批色卡为止。放在图片页的错误边界外面（useWorkspaceView），出错重试后颜色还在；
 * 不写进查找条件，也不存盘：关掉应用就没有了，存智能文件夹时也不带。
 *
 * 色卡在后台慢慢算出来。第一个答案用的那一批记在 `version`，之后墙和所有张数都用同一批：预告几张，点下去就是几张，
 * 后台算着的时候墙也不会自己重排。画师点了更新（`refresh`）才换成最新的一批，`turn` 让墙从头查一次。
 */
export function useColorSearch() {
  const [search, setSearch] = useState<ColorSearch>(NO_COLORS);
  const [open, setOpen] = useState(false);
  /** 在图片墙上点一下取色。 */
  const [picking, setPicking] = useState(false);
  const [palettes, setPalettes] = useState<{ version: number | null; turn: number }>({ version: null, turn: 0 });

  // 换一种来微调不算换条件：键不变，条件对象也不变。
  const filterKey = JSON.stringify(colorFilter(search.list, search.tolerance) ?? null);
  const filter = useMemo(() => (JSON.parse(filterKey) as ColorFilter | null) ?? undefined, [filterKey]);

  const adopt = useCallback(
    (version: number) => setPalettes((now) => (now.version === null ? { ...now, version } : now)),
    [],
  );
  const release = useCallback(() => setPalettes((now) => (now.version === null ? now : { ...now, version: null })), []);
  const refresh = useCallback(() => setPalettes((now) => ({ version: null, turn: now.turn + 1 })), []);

  // 不找颜色、选色区也收着时不必再守着旧的一批；下次找就用最新的。
  const active = open || filter !== undefined;
  useEffect(() => {
    if (!active) release();
  }, [active, release]);

  return {
    search,
    setSearch,
    filter,
    open,
    setOpen,
    picking: picking && open,
    setPicking,
    /** 正在按颜色找，或开着选色区。 */
    active,
    version: palettes.version,
    turn: palettes.turn,
    adopt,
    release,
    refresh,
  };
}
