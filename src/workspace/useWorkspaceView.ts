import { useCallback } from "react";
import { NO_COLORS } from "../colors/colorSearch";
import { useColorSearch } from "../colors/useColorSearch";
import { useSearchState } from "./useSearchTree";
import { readScope, useWorkspaceScope } from "./useWorkspaceScope";

// 只取窗口启动前的选择。工作区在同一个窗口重挂时，不把本次导航当成上次退出的位置。
const startupScope = readScope();

export type WorkspaceView = ReturnType<typeof useWorkspaceView>;

/**
 * 图片页正在看什么：浏览范围、查找条件、已解析好的条件树与临时的颜色条件。放在图片页的错误边界外面（RecoverableWorkspace），
 * 出错重试后还在原来的范围与查找里，图片墙也不用先按无条件浏览一次。
 */
export function useWorkspaceView(safe: boolean, initialScope = startupScope) {
  const searchState = useSearchState(safe);
  const { search, setSearch } = searchState;
  const colors = useColorSearch();
  const { filter, setSearch: setColors } = colors;
  const searching = search.conditions.length > 0 || filter !== undefined;
  const scope = useWorkspaceScope(safe, searching, initialScope);
  const { workspaceScope, selectWorkspaceScope } = scope;
  const showAll = useCallback(() => {
    selectWorkspaceScope({ kind: "all" });
    setSearch((prev) => ({ ...prev, conditions: [] }));
    setColors((prev) => ({ ...NO_COLORS, tolerance: prev.tolerance }));
  }, [selectWorkspaceScope, setSearch, setColors]);
  return {
    ...scope,
    searchState,
    colors,
    filtered: workspaceScope.kind !== "all" || searching,
    showAll,
  };
}
