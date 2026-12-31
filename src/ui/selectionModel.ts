export type SelectionModifiers = {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
};

export type SelectionModel = Readonly<{
  anchor: string | null;
}>;

export type SelectionResult = Readonly<{
  model: SelectionModel;
  selected: Set<string>;
}>;

export const emptySelectionModel: SelectionModel = { anchor: null };

export function anchorSelection(model: SelectionModel, id: string): SelectionModel {
  return model.anchor === id ? model : { anchor: id };
}

/** Select a single item whose membership has already been verified. */
export function singleSelection(model: SelectionModel, id: string): SelectionResult {
  return { model: anchorSelection(model, id), selected: new Set([id]) };
}

export function clickSelection(
  model: SelectionModel,
  ids: readonly string[],
  selected: ReadonlySet<string>,
  id: string,
  modifiers: SelectionModifiers = {},
): SelectionResult {
  const target = ids.indexOf(id);
  if (target < 0) return { model, selected: new Set(selected) };

  const additive = !!(modifiers.ctrlKey || modifiers.metaKey);
  const anchor = modifiers.shiftKey && model.anchor !== null ? ids.indexOf(model.anchor) : -1;
  if (anchor >= 0) {
    const [from, to] = [anchor, target].sort((a, b) => a - b);
    const next = additive ? new Set(selected) : new Set<string>();
    for (const x of ids.slice(from, to + 1)) next.add(x);
    return { model, selected: next };
  }

  if (additive) {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    return { model: anchorSelection(model, id), selected: next };
  }
  return singleSelection(model, id);
}

export function moveSelection(
  model: SelectionModel,
  ids: readonly string[],
  selected: ReadonlySet<string>,
  from: string,
  to: string,
  modifiers: SelectionModifiers = {},
): SelectionResult {
  const anchored =
    modifiers.shiftKey && (model.anchor === null || !ids.includes(model.anchor)) ? anchorSelection(model, from) : model;
  return clickSelection(anchored, ids, selected, to, modifiers);
}

export function selectAllSelection(model: SelectionModel, ids: readonly string[]): SelectionResult {
  return { model, selected: new Set(ids) };
}

export function clearSelection(model: SelectionModel): SelectionResult {
  return { model, selected: new Set() };
}
