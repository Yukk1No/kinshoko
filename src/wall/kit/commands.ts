// One action table per wall surface: the context menu, keyboard hints and floating bars all read the same rows.

import { useCallback, useMemo, useState } from "react";
import type { ContextTarget, WallItem } from "../core";

/**
 * One row of a wall's action table. A row names its action once; every surface that offers it (a context
 * menu, a dock, a key) decides visibility, availability and what to run from the same row, given the target
 * the action is about.
 *
 * Callers add their own presentation fields (a label, an icon, a tone) by extending this type; the kit stays
 * headless and hands the extended row back untouched.
 */
export type CommandSpec<Target> = {
  /** Stable id, used by docks and floating bars to dispatch by id. */
  readonly id: string;
  /** Rows of one group sit together; a change of group between two shown rows is where a separator goes. */
  readonly group?: string;
  /** The key chord hint shown beside the row, and the chord `dispatch` answers to. */
  readonly kbd?: string;
  /** Whether the row is offered for this target. Omitted means always. */
  readonly when?: (target: Target) => boolean;
  /** Whether the row is offered but cannot run right now. Omitted means never. */
  readonly disabled?: (target: Target) => boolean;
  /** Runs the action on the target. Anything read from the screen (an element to fly from) is read here. */
  readonly run: (target: Target) => void;
};

/** A row resolved against one target. */
export type ResolvedCommand<Spec> = {
  readonly spec: Spec;
  readonly disabled: boolean;
  /** This row starts a new group after an earlier shown row: draw a separator before it. */
  readonly separated: boolean;
  /** Runs the row on the target it was resolved against. Does nothing while disabled. */
  readonly run: () => void;
};

export type WallCommands<Spec> = {
  /** Rows offered for the target, in table order. */
  readonly commands: readonly ResolvedCommand<Spec>[];
  /** Runs the offered, enabled row with this id. Returns whether a row ran. */
  readonly run: (id: string) => boolean;
  /** Runs the offered, enabled row whose chord hint is this chord. Returns whether a row ran. */
  readonly dispatch: (chord: string) => boolean;
};

/** Resolves an action table against one target: which rows are offered, which are disabled, and where groups break. */
export function resolveCommands<Target, Spec extends CommandSpec<Target>>(
  specs: readonly Spec[],
  target: Target,
): WallCommands<Spec> {
  const commands: ResolvedCommand<Spec>[] = [];
  let lastGroup: string | undefined;
  for (const spec of specs) {
    if (spec.when && !spec.when(target)) continue;
    const disabled = spec.disabled?.(target) ?? false;
    const separated = commands.length > 0 && spec.group !== lastGroup;
    lastGroup = spec.group;
    commands.push({
      spec,
      disabled,
      separated,
      run: () => {
        if (!disabled) spec.run(target);
      },
    });
  }
  const runFirst = (match: (spec: Spec) => boolean) => {
    const found = commands.find((command) => !command.disabled && match(command.spec));
    if (!found) return false;
    found.run();
    return true;
  };
  return {
    commands,
    run: (id) => runFirst((spec) => spec.id === id),
    dispatch: (chord) => runFirst((spec) => spec.kbd === chord),
  };
}

/**
 * Hook form of `resolveCommands`. Callers that rebuild their table every render (rows closing over the
 * current props) get a fresh resolution each render, which is what they want; a stable table and target
 * resolve once.
 */
export function useWallCommands<Target, Spec extends CommandSpec<Target>>(
  specs: readonly Spec[],
  target: Target,
): WallCommands<Spec> {
  return useMemo(() => resolveCommands(specs, target), [specs, target]);
}

/**
 * The context menu's target, resolved once from the wall's right-click: `resolve` turns the wall's generic
 * target (some items, or blank space) into the caller's own target type, or `null` for no menu.
 *
 * `resolve` should be stable (a module-level function): the returned `onContextTarget` keeps its identity
 * while it is.
 */
export function useWallContextMenu<Item extends WallItem, Target>(
  resolve: (target: ContextTarget<Item>) => Target | null,
): {
  readonly target: Target | null;
  readonly onContextTarget: (target: ContextTarget<Item>) => void;
  readonly close: () => void;
} {
  const [target, setTarget] = useState<Target | null>(null);
  const onContextTarget = useCallback((next: ContextTarget<Item>) => setTarget(resolve(next)), [resolve]);
  const close = useCallback(() => setTarget(null), []);
  return { target, onContextTarget, close };
}
