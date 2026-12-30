import { useCallback, useRef, useState } from "react";
import type { ColorFilter } from "../bindings/ColorFilter";
import { colorFilter, type ColorSearch, NO_COLORS } from "./colorSearch";

type Query = { search: ColorSearch; filter?: ColorFilter; key?: string };
export type ColorUpdate = ColorSearch | ((search: ColorSearch) => ColorSearch | null);
export type ColorView = ReturnType<typeof useColorSearch>;

/**
 * 正在按哪几种颜色找，以及用到哪一批色卡为止。放在图片页的错误边界外面（useWorkspaceView），出错重试后颜色还在；
 * 不写进查找条件，也不存盘：关掉应用就没有了，存智能文件夹时也不带。
 *
 * 色卡在后台慢慢算出来。第一个答案用的那一批记在 `version`，之后墙和所有张数都用同一批：预告几张，点下去就是几张，
 * 后台算着的时候墙也不会自己重排。正在看的地方补完了，图片页自己换到新的一批（`advance`，useWorkspaceColors）。
 */
export function useColorSearch() {
  const [query, setQuery] = useState<Query>({ search: NO_COLORS });
  // 同一帧里接着选色也从上一次提交算起。只换微调焦点时复用墙的条件，不重查。
  const current = useRef(query);
  const setSearch = useCallback((update: ColorUpdate) => {
    const prev = current.current;
    const search = typeof update === "function" ? update(prev.search) : update;
    if (!search) return null;
    if (search === prev.search) return false;
    const filter = colorFilter(search.list, search.tolerance);
    const key = JSON.stringify(filter);
    const changed = key !== prev.key;
    current.current = changed ? { search, filter, key } : { ...prev, search };
    setQuery(current.current);
    return changed;
  }, []);
  const [open, setOpen] = useState(false);
  /** 在图片墙上点一下取色。 */
  const [picking, setPicking] = useState(false);
  const [version, setVersion] = useState<number | null>(null);

  const adopt = useCallback((version: number) => setVersion((now) => now ?? version), []);

  return {
    search: query.search,
    setSearch,
    filter: query.filter,
    open,
    setOpen,
    picking: picking && open,
    setPicking,
    /** 正在按颜色找，或开着选色区。 */
    active: open || query.filter !== undefined,
    version,
    adopt,
    advance: setVersion,
  };
}
