import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SearchInput } from "../bindings/SearchInput";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import { isLensChanged } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { useUiLang } from "../i18n";
import { searchTreeKey, searchTreeMirror } from "../state/search";
import type { Invalidate } from "./useBrowseResults";

const EMPTY_TREE: ConditionTree = { conditions: [] };

export type SearchKeep = ReturnType<typeof useSearchTree>["keep"];

/** 查找条件与上一棵解析好的条件树。图片页出错重来时它们要还在，所以由图片页外面拿着（useWorkspaceView）。 */
export function useSearchState(safe: boolean) {
  const [search, setSearch] = useState<SearchInput>({ conditions: [], exact: false });
  const [tree, setTree] = useState<ConditionTree>(EMPTY_TREE);
  /** 条件树是在哪个视角下解析的：与当前不同时，搜索框不显示它展开的标签名（#76）。 */
  const [treeSafe, setTreeSafe] = useState(safe);
  /** 上面这棵树是按哪组条件解析的（查询键）。新条件还没解析到时，墙上仍是旧树的结果。 */
  const [treeKey, setTreeKey] = useState<string | null>(null);
  return { search, setSearch, tree, setTree, treeSafe, setTreeSafe, treeKey, setTreeKey };
}

/** 查找条件与它解析成的条件树。 */
export function useSearchTree({
  state,
  safe,
  status,
  vocabulary: termVersion,
  onError,
  setReloadKey,
  invalidate,
}: {
  state: ReturnType<typeof useSearchState>;
  safe: boolean;
  status: WorkspaceStatus | null;
  vocabulary: number;
  onError: (error: unknown) => void;
  setReloadKey: Dispatch<SetStateAction<number>>;
  invalidate: Invalidate;
}) {
  const lang = useUiLang();
  const { search, setSearch, tree, setTree, treeSafe, setTreeSafe, treeKey, setTreeKey } = state;
  /** 改查找条件：图片墙随之重新查。 */
  const changeSearch = useCallback(
    (next: SetStateAction<SearchInput>) => {
      setSearch(next);
      invalidate({ kind: "conditionsChanged" });
    },
    [invalidate, setSearch],
  );

  // 条件变化时由 Search 解析成条件树，图片墙按它浏览。新解析还没到达时保留上一棵同视角树，
  // 图片墙不切回“全部参考图”；安全模式在查询键里，旧视角的解析不能交付到新视角。
  const searching = search.conditions.length > 0;
  const providers = status?.libraries.filter((entry) => !entry.unavailable).map((entry) => entry.library.id) ?? [];
  const key = searchTreeKey(search, lang, safe, providers);
  const mirror = useBackendMirror(searchTreeMirror, key, searching);

  const reloaded = useRef<{ key: string; value: ConditionTree } | null>(null);
  useEffect(() => {
    if (!searching) {
      reloaded.current = null;
      setTree((prev) => (prev.conditions.length ? EMPTY_TREE : prev));
      setTreeKey(null);
      return;
    }
    if (mirror.value === null) return;
    setTree(mirror.value);
    setTreeKey(key);
    setTreeSafe(safe);
    const previous = reloaded.current;
    reloaded.current = { key, value: mirror.value };
    // 同一棵条件树的结果也可能变了（图片的标签变了），保持位置重新浏览。
    if (previous?.key === key && previous.value !== mirror.value) setReloadKey((k) => k + 1);
  }, [searching, mirror.value, key, safe, setReloadKey, setTree, setTreeKey, setTreeSafe]);

  useMirrorErrorReport(mirror.error, onError, isLensChanged);

  // 条件清空的这一次渲染就不再给旧树，图片墙不按旧条件多查一次。
  const shown = searching ? tree : EMPTY_TREE;
  /**
   * 给“返回查找”用（#519）。`hold` 留下当前条件解析出的树，还没解析到时给不出；返回的函数和恢复条件
   * 同批调用，图片墙不会先查一次无条件结果。`current`：给出的树就是按现在的条件解析的（点标签查找时，Q94）。
   */
  const keep = {
    tree: shown,
    current: searching && treeKey === key,
    vocabularyKey: termVersion,
    hold: () => {
      if (!searching || mirror.refreshing || mirror.error !== null || tree !== mirror.value) return null;
      const held = key;
      return () => {
        setTree(tree);
        setTreeKey(held);
      };
    },
  };
  const retry = useCallback(() => searchTreeMirror.invalidate(key), [key]);
  const retrySearch = searching && mirror.error !== null && !mirror.refreshing ? retry : null;
  return { search, changeSearch, tree: shown, treeSafe, searching, keep, retrySearch };
}
