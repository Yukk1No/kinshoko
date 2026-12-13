import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type SetStateAction,
} from "react";
import { isLeafSelection, leafSelection } from "./localLeaves";
import { FrozenSelection } from "./frozenSelection";

export function useWallChoice(safe: boolean) {
  const [owner] = useState(() => new FrozenSelection());
  const projection = useSyncExternalStore(owner.subscribe, owner.snapshot);
  const choiceVersion = useRef(0);
  const [{ ids, version }, publish] = useState(() => ({ ids: new Set<string>(), version: 0 }));
  const setSelected = useCallback(
    (next: SetStateAction<Set<string>>) => {
      const previous = owner.snapshot()?.members;
      owner.clear(safe);
      const version = ++choiceVersion.current;
      publish(({ ids }) => ({ ids: typeof next === "function" ? next(previous ?? ids) : next, version }));
    },
    [owner, safe],
  );
  const begin = () => {
    const version = ++choiceVersion.current;
    publish((previous) => ({ ...previous, version }));
  };
  useLayoutEffect(() => {
    if (projection && ids.size) publish((old) => ({ ...old, ids: new Set() }));
  }, [projection, ids.size]);
  const prune = (ids: Set<string>) => {
    if (!owner.snapshot())
      publish((current) =>
        current.version === version
          ? { ...current, ids: isLeafSelection(current.ids) ? leafSelection(ids) : ids }
          : current,
      );
  };
  return {
    owner,
    projection: projection?.safe === safe ? projection : null,
    selected: projection ? (projection.safe === safe ? projection.members : EMPTY) : ids,
    setSelected,
    choiceVersion,
    version,
    begin,
    prune,
  };
}

const EMPTY = new Set<string>();

export function useCurrentChoice(choice: ReturnType<typeof useWallChoice>, view: object) {
  const { selected, choiceVersion, version, setSelected, owner, projection } = choice;
  const frozenChoice = owner.choice;
  const activeSelection = useRef<{ selected: Set<string>; view: object } | null>(null);
  useLayoutEffect(() => {
    activeSelection.current = { selected, view };
    return () => {
      activeSelection.current = null;
    };
  }, [selected, view]);
  const selectionIsCurrent = (completed?: ReadonlySet<string>) => {
    const active = activeSelection.current;
    if (!active || choiceVersion.current !== version || active.view !== view) return false;
    if (projection) return !!owner.snapshot() && owner.choice === frozenChoice;
    if (owner.snapshot()) return false;
    const current = active.selected;
    if (current === selected) return true;
    if (!completed?.size && current.size !== selected.size) return false;
    const ids = current.values();
    for (const id of selected) {
      if (completed?.has(id) && !current.has(id)) continue;
      if (id !== ids.next().value) return false;
    }
    return ids.next().done === true;
  };
  const clearCurrentSelection = (completed?: ReadonlySet<string>) => {
    if (selectionIsCurrent(completed)) setSelected(new Set());
  };
  return { selectionIsCurrent, clearCurrentSelection };
}

/**
 * 选择动作的门：视角（范围、条件、安全模式等，按引用逐项比）一变就换一个门，进行中的动作不再作用于旧选择。
 * 预览另看内容修订：图库写入会改变能看到的引用，而画师的选择不变。
 */
export function useActionGate(canAct: () => boolean, view: readonly unknown[], revision: readonly unknown[]) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: 视角各项就是依赖，项数在调用处固定
  const actionGate = useMemo(() => ({ canAct, view: JSON.stringify(view) }), [canAct, ...view]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 修订各项就是依赖，项数在调用处固定
  const gateWithRevision = useMemo(
    () => ({ ...actionGate, previewRevision: JSON.stringify(revision) }),
    [actionGate, ...revision],
  );
  return { actionGate, gateWithRevision };
}
