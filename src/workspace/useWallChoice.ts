import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type SetStateAction } from "react";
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
