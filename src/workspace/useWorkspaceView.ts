import { useCallback } from "react";
import { useSearchState } from "./useSearchTree";
import { readScope, useWorkspaceScope } from "./useWorkspaceScope";

// 只取窗口启动前的选择。工作区在同一个窗口重挂时，不把本次导航当成上次退出的位置。
const startupScope = readScope();

export type WorkspaceView = ReturnType<typeof useWorkspaceView>;

/**
 * 图片页正在看什么：浏览范围、查找条件与已解析好的条件树。放在图片页的错误边界外面（RecoverableWorkspace），
 * 出错重试后还在原来的范围与查找里，图片墙也不用先按无条件浏览一次。
 */
export function useWorkspaceView(safe: boolean, initialScope = startupScope) {
  const searchState = useSearchState(safe);
  const { search, setSearch } = searchState;
  const scope = useWorkspaceScope(safe, search.conditions.length > 0, initialScope);
  const { workspaceScope, selectWorkspaceScope } = scope;
  const showAll = useCallback(() => {
    selectWorkspaceScope({ kind: "all" });
    setSearch((prev) => ({ ...prev, conditions: [] }));
  }, [selectWorkspaceScope, setSearch]);
  return {
    ...scope,
    searchState,
    filtered: workspaceScope.kind !== "all" || search.conditions.length > 0,
    showAll,
  };
}
