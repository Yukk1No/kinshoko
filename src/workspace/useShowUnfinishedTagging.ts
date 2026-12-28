import { useEffect, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { SearchInput } from "../bindings/SearchInput";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";

/**
 * 筛出没有完成自动标签的图（#475）：回到全部图库，查找框里只留这一个条件块，画师可以去掉。
 * 返回右下角图标“查看这些图”用的函数；设置里的“查看”经 `request` 递增触发。
 */
export function useShowUnfinishedTagging({
  request,
  served,
  onOpenBrowse,
  changeSearch,
  setWorkspaceScope,
}: {
  request: number;
  /** 已经做过的那次请求，活得比图片页长：出错期间新来的，重试后补上。 */
  served: RefObject<number>;
  onOpenBrowse: () => void;
  changeSearch: Dispatch<SetStateAction<SearchInput>>;
  setWorkspaceScope: (scope: WorkspaceScope) => void;
}) {
  const show = () => {
    onOpenBrowse();
    setWorkspaceScope({ kind: "all" });
    changeSearch((prev) => ({ ...prev, conditions: [{ any: [{ kind: "taggingUnfinished" }], negate: false }] }));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在 request 递增时执行；show 每次渲染都是新函数，served 是图片页外面的 ref
  useEffect(() => {
    if (served.current === request) return;
    served.current = request;
    show();
  }, [request]);
  return show;
}
