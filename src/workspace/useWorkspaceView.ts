import { useCallback } from "react";
import { useSearchState } from "./useSearchTree";
import { useWorkspaceScope } from "./useWorkspaceScope";

export type WorkspaceView = ReturnType<typeof useWorkspaceView>;

/**
 * 图片页正在看什么：浏览范围、查找条件与已解析好的条件树。放在图片页的错误边界外面（RecoverableWorkspace），
 * 出错重试后还在原来的范围与查找里，图片墙也不用先按无条件浏览一次。
 */
export function useWorkspaceView(safe: boolean) {
  const { workspaceScope, setWorkspaceScope } = useWorkspaceScope();
  const searchState = useSearchState(safe);
  const { search, setSearch } = searchState;
  const showAll = useCallback(() => {
    setWorkspaceScope({ kind: "all" });
    setSearch((prev) => ({ ...prev, conditions: [] }));
  }, [setWorkspaceScope, setSearch]);
  return {
    workspaceScope,
    setWorkspaceScope,
    searchState,
    filtered: workspaceScope.kind !== "all" || search.conditions.length > 0,
    showAll,
  };
}
