// Shared wall selection, double-click guard, keyboard navigation, tray interactions, and focus return.

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { KeyboardEvent, MouseEvent, MutableRefObject } from "react";
import { escapeKey, isImeComposing, keymapRegistry } from "../../keymap/registry";
import { isMenuKey, openMenuAt } from "../../ui/menuKey";
import type { Positions } from "./wallPages";
import {
  anchorSelection,
  clearSelection,
  clickSelection,
  emptySelectionModel,
  selectAllSelection,
  singleSelection,
  type SelectionModel,
} from "../../ui/selectionModel";
import type { Press } from "./doubleClick";
import { neighbour, type Direction, type Layout } from "./layout";
import { findWallItem } from "./motion";
import type { ItemInteractionHandlers } from "./itemNodeCache";
import type { TrayCloseSnapshot, WallItem, WallSelectionConfig, WallSuspension, WallTrayConfig } from "./types";
import { leftToChrome } from "./useWallHeader";
import { useWallDoubleClickGuard } from "./useWallDoubleClickGuard";
import type { ReflowState } from "./useWallReflow";
import type { ViewportState } from "./useWallViewport";

const ARROWS: Partial<Record<string, Direction>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

export type InteractionState = {
  selectionModel: SelectionModel;
  lastOpened: string | null;
  returnFocusToWall: boolean;
  returnTo: string | null;
  pendingClick: (Press & { id: string; opened: boolean }) | null;
  lastPress: Press | null;
  focusAfterTray: string | null;
  lastTrayHost: string | null;
};

export function createInteractionState(): InteractionState {
  return {
    selectionModel: emptySelectionModel,
    lastOpened: null,
    returnFocusToWall: false,
    returnTo: null,
    pendingClick: null,
    lastPress: null,
    focusAfterTray: null,
    lastTrayHost: null,
  };
}

export function useWallInteractions<T extends WallItem>({
  scrollerRef,
  interactionRef,
  viewportRef,
  reflowRef,
  ids,
  items,
  position,
  layout,
  tray,
  trayIds,
  selection,
  suspended,
  margin,
  syncMount,
  prepareReflow,
  holdForDoubleClick,
  onContainerKeyDown,
}: {
  scrollerRef: MutableRefObject<HTMLDivElement | null>;
  interactionRef: MutableRefObject<InteractionState>;
  viewportRef: MutableRefObject<ViewportState>;
  reflowRef: MutableRefObject<ReflowState>;
  ids: string[];
  items: readonly T[];
  position: Positions;
  layout: Layout;
  tray: WallTrayConfig | null;
  trayIds: ReadonlySet<string>;
  selection: WallSelectionConfig<T> | undefined;
  suspended: WallSuspension;
  margin: number;
  syncMount: (el: HTMLElement) => boolean;
  prepareReflow: (keepScheduled?: boolean) => void;
  holdForDoubleClick: () => void;
  onContainerKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const hasSelection = !!selection;
  const openByIdRef = useRef<(id: string) => void>(() => {});

  useWallDoubleClickGuard({ enabled: hasSelection, interactionRef, openByIdRef });

  // Track last activated item while suspended (e.g. viewer steps) and return focus on close.
  const selected = selection?.selected;
  if (suspended === true && selected?.size === 1) {
    interactionRef.current.lastOpened = selected.values().next().value!;
  }
  const resolveReturnTargetRef = useRef(selection?.resolveReturnTarget);
  resolveReturnTargetRef.current = selection?.resolveReturnTarget;

  useLayoutEffect(() => {
    const state = interactionRef.current;
    if (suspended) viewportRef.current.smoothWheel?.stop();
    if (state.returnFocusToWall && !suspended && state.lastOpened) {
      state.returnTo = resolveReturnTargetRef.current?.(state.lastOpened) ?? state.lastOpened;
    }
    state.returnFocusToWall = suspended === true;
  }, [suspended, interactionRef, viewportRef]);

  // A virtual target may appear only in the commit scheduled by syncMount.
  const retryFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    const state = interactionRef.current;
    const retry = retryFocus.current;
    retryFocus.current = null;
    const id = state.returnTo ?? retry;
    state.returnTo = null;
    const el = scrollerRef.current;
    if (!id || !el || suspended || el.closest("[inert],[hidden]")) return;
    const i = position.get(id);
    const box = i === undefined ? undefined : layout.boxes[i];
    if (!box) return;
    if (retry === id) {
      const { activeElement, body } = el.ownerDocument;
      if (activeElement !== body && activeElement !== el) return;
    } else if (el.clientHeight > 0 && (box.y + box.h <= el.scrollTop || box.y >= el.scrollTop + el.clientHeight)) {
      el.scrollTop = Math.max(0, box.y - Math.max(0, (el.clientHeight - box.h) / 2));
      if (syncMount(el)) retryFocus.current = id;
    }
    const node = findWallItem(el, id);
    if (node) {
      retryFocus.current = null;
      node.focus({ preventScroll: true });
    }
  });

  const liveRef = useRef({
    ids,
    items,
    position,
    layout,
    tray,
    trayIds,
    selection,
    margin,
    onContainerKeyDown,
  });
  liveRef.current = {
    ids,
    items,
    position,
    layout,
    tray,
    trayIds,
    selection,
    margin,
    onContainerKeyDown,
  };

  const prepareTrayOpen = useCallback(
    (hostId: string, memberIds: readonly string[]) => {
      const { layout: curLayout, ids: curIds } = liveRef.current;
      const el = scrollerRef.current;
      const vp = viewportRef.current;
      const reflow = reflowRef.current;
      const state = interactionRef.current;
      prepareReflow();
      const index = curIds.indexOf(hostId);
      if (el && index >= 0) {
        vp.anchor = { id: hostId, delta: el.scrollTop - curLayout.boxes[index].y };
        vp.settledTop = null;
      }
      const hostNode = findWallItem(el, hostId);
      const cover = hostNode?.querySelector<HTMLElement>("[data-wall-cover]") ?? hostNode;
      const from = cover?.getBoundingClientRect();
      if (from && from.width > 0) {
        for (const id of memberIds) reflow.beforeReflow.set(id, from);
      }
      reflow.trayMotion = { flights: new Set(memberIds) };
      state.focusAfterTray = memberIds[0] ?? null;
    },
    [scrollerRef, viewportRef, reflowRef, interactionRef, prepareReflow],
  );

  const prepareTrayClose = useCallback(
    (keepId?: string): TrayCloseSnapshot | null => {
      const { layout: curLayout, ids: curIds, tray: curTray } = liveRef.current;
      const el = scrollerRef.current;
      if (!curTray || !el) return null;
      const vp = viewportRef.current;
      const reflow = reflowRef.current;
      const state = interactionRef.current;
      const pageIds = curIds.slice(curTray.at, curTray.at + curTray.count);
      const hostId = curTray.hostId;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement) {
        const focusedId = focused.dataset.wallItem ?? focused.dataset.wallControl;
        state.focusAfterTray = focusedId && pageIds.includes(focusedId) ? hostId : null;
      } else {
        state.focusAfterTray = null;
      }
      prepareReflow();
      reflow.trayMotion = { flights: new Set([hostId]) };
      const keepIndex = keepId === undefined ? -1 : curIds.indexOf(keepId);
      if (keepIndex >= 0) {
        vp.anchor = { id: keepId!, delta: el.scrollTop - curLayout.boxes[keepIndex].y };
      } else if (!vp.anchor || pageIds.includes(vp.anchor.id)) {
        const trayY = curLayout.breakBox?.y ?? 0;
        vp.anchor = { id: hostId, delta: Math.min(0, el.scrollTop - trayY) };
      }
      vp.settledTop = null;
      const ghosts: { id: string; box: (typeof curLayout.boxes)[number] }[] = [];
      for (let offset = 1; offset < curTray.count; offset++) {
        const idx = curTray.at + offset;
        const box = curLayout.boxes[idx];
        const id = curIds[idx];
        if (!box || !id) continue;
        if (box.y + box.h >= el.scrollTop && box.y <= el.scrollTop + el.clientHeight) {
          ghosts.push({ id, box });
        }
      }
      return { hostId, ghosts };
    },
    [scrollerRef, viewportRef, reflowRef, interactionRef, prepareReflow],
  );

  // Restore focus to first tray page on open or back to host item on close.
  const activeTrayHost = tray?.hostId ?? null;
  useLayoutEffect(() => {
    const state = interactionRef.current;
    const prev = state.lastTrayHost;
    state.lastTrayHost = activeTrayHost;
    if (prev === activeTrayHost) return;
    const target = state.focusAfterTray;
    state.focusAfterTray = null;
    const el = scrollerRef.current;
    if (target && el) findWallItem(el, target)?.focus({ preventScroll: true });
  }, [activeTrayHost, interactionRef, scrollerRef]);

  const withoutTray = useCallback((from: ReadonlySet<string>, keepHost: boolean) => {
    const { trayIds: curTrayIds, tray: curTray } = liveRef.current;
    return new Set([...from].filter((id) => !curTrayIds.has(id) || (keepHost && id === curTray?.hostId)));
  }, []);

  const selectById = useCallback(
    (id: string, e: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">, change?: (next: Set<string>) => void) => {
      const { ids: curIds, selection: sel } = liveRef.current;
      if (!sel) return;
      const apply = change ?? sel.onSelectionChange;
      const state = interactionRef.current;
      const { position } = liveRef.current;
      const target = position.get(id);
      const anchor =
        e.shiftKey && state.selectionModel.anchor !== null ? position.get(state.selectionModel.anchor) : undefined;
      const additive = e.ctrlKey || e.metaKey;
      if (
        target !== undefined &&
        (anchor !== undefined || additive) &&
        sel.onSpan?.(anchor ?? target, target, anchor === undefined ? "toggle" : additive ? "include" : "replace")
      ) {
        if (anchor === undefined) state.selectionModel = anchorSelection(state.selectionModel, id);
        return;
      }
      const next =
        target !== undefined && !e.shiftKey && !additive
          ? singleSelection(state.selectionModel, id)
          : clickSelection(state.selectionModel, curIds, sel.selected, id, e);
      state.selectionModel = next.model;
      apply(next.selected);
    },
    [interactionRef],
  );

  const pruneTray = useCallback(() => {
    const sel = liveRef.current.selection;
    if (!sel) return;
    if (sel.onTrayCloseSelection) return sel.onTrayCloseSelection();
    const next = withoutTray(sel.selected, true);
    if (next.size !== sel.selected.size) sel.onSelectionChange(next);
  }, [withoutTray]);

  const leaveTray = useCallback(
    (keepId?: string) => {
      const curTray = liveRef.current.tray;
      if (!curTray) return;
      pruneTray();
      prepareTrayClose(keepId);
      curTray.onClose();
    },
    [prepareTrayClose, pruneTray],
  );

  // External selector click (e.g. topbar) closes the tray when configured.
  const closeOutsideSelector = tray?.closeOutsideSelector;
  useEffect(() => {
    if (!activeTrayHost || !closeOutsideSelector) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(closeOutsideSelector)) leaveTray();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [activeTrayHost, closeOutsideSelector, leaveTray]);

  const dropTraySelection = useCallback(() => {
    const { selection: sel, trayIds: curTrayIds } = liveRef.current;
    if (!sel) return false;
    if (![...sel.selected].some((id) => curTrayIds.has(id))) return false;
    const tray = liveRef.current.tray;
    if (tray && sel.onSpan?.(tray.at, tray.at + tray.count - 1, "exclude")) return true;
    sel.onSelectionChange(withoutTray(sel.selected, false));
    return true;
  }, [withoutTray]);

  const actOn = useCallback(
    (id: string): T[] => {
      const { selection: sel, items: curItems, ids: curIds } = liveRef.current;
      if (!sel) return [];
      if (sel.selected.has(id)) return curItems.filter((item) => sel.selected.has(item.id));
      if (sel.canActOnSelection?.() === false) return [];
      const next = clickSelection(interactionRef.current.selectionModel, curIds, sel.selected, id);
      interactionRef.current.selectionModel = next.model;
      sel.onSelectionChange(next.selected);
      const index = liveRef.current.position.get(id);
      return index === undefined ? [] : [curItems[index]];
    },
    [interactionRef],
  );

  const reveal = (id: string) => {
    const { position: curPos, layout: curLayout, margin: curMargin } = liveRef.current;
    const el = scrollerRef.current;
    const i = curPos.get(id);
    const box = i === undefined ? undefined : curLayout.boxes[i];
    if (!el || !box) return;
    if (box.y < el.scrollTop + curMargin || box.h + 2 * curMargin > el.clientHeight) {
      el.scrollTop = Math.max(0, box.y - curMargin);
    } else if (box.y + box.h > el.scrollTop + el.clientHeight - curMargin) {
      el.scrollTop = box.y + box.h + curMargin - el.clientHeight;
    }
    syncMount(el);
    const node = findWallItem(el, id);
    if (node) node.focus({ preventScroll: true });
    else interactionRef.current.returnTo = id;
  };

  const activateById = (id: string) => {
    const { position, items, selection: sel } = liveRef.current;
    const index = position.get(id);
    const item = index === undefined ? undefined : items[index];
    if (!item || !sel) return;
    interactionRef.current.selectionModel = anchorSelection(interactionRef.current.selectionModel, id);
    interactionRef.current.lastOpened = id;
    sel.onActivate(item);
  };
  openByIdRef.current = activateById;

  /** Resolve the selection against the open tray, keeping the outside item in place on screen. */
  const selectOutsideTray = (id: string, e: Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">) => {
    const { selection: sel, tray: curTray, trayIds: curTrayIds } = liveRef.current;
    if (!sel || !curTray || !curTrayIds.size || curTrayIds.has(id)) return false;
    prepareTrayClose(id);
    interactionRef.current.lastPress = null;
    selectById(id, e, sel.onTrayCloseSelection ?? ((next) => sel.onSelectionChange(withoutTray(next, true))));
    curTray.onClose();
    return true;
  };

  const closingAfterUncheck = useRef<{ id: string; pages: ReadonlySet<string> } | null>(null);

  // An unselected focused item is an explicit single-item shortcut target.
  const focusRemainingSelection = (unchecked: string, closingPages?: ReadonlySet<string>) => {
    const el = scrollerRef.current;
    if (!el || !selected) return;
    const top = el.scrollTop;
    const bottom = top + el.clientHeight;
    for (const node of el.querySelectorAll<HTMLElement>("[data-wall-item]")) {
      const id = node.dataset.wallItem!;
      if (id === unchecked || !selected.has(id) || closingPages?.has(id)) continue;
      const index = position.get(id);
      const box = index === undefined ? undefined : layout.boxes[index];
      if (!box || box.y + box.h <= top || box.y >= bottom) continue;
      node.focus({ preventScroll: true });
      if (el.ownerDocument.activeElement === node) return;
    }
    el.focus({ preventScroll: true });
  };

  const finishTrayUncheck = () => {
    const pending = closingAfterUncheck.current;
    if (!pending || tray) return;
    closingAfterUncheck.current = null;
    focusRemainingSelection(pending.id, pending.pages);
  };

  const handlersRef = useRef<ItemInteractionHandlers>(null!);
  handlersRef.current = {
    click(id, e) {
      const { selection: sel } = liveRef.current;
      if (!sel) return;
      const state = interactionRef.current;
      if (selectOutsideTray(id, e)) return;
      const opens = !(e.ctrlKey || e.metaKey || e.shiftKey) && sel.selected.size === 1 && sel.selected.has(id);
      const at = state.lastPress ?? { at: performance.now(), x: e.clientX, y: e.clientY };
      state.lastPress = null;
      state.pendingClick = { ...at, id, opened: opens };
      holdForDoubleClick();
      if (opens) activateById(id);
      else selectById(id, e);
    },
    itemKeyDown(id, e) {
      if (e.defaultPrevented || isImeComposing(e.nativeEvent)) return;
      const { selection: sel, ids: curIds, items, layout: curLayout, position: curPos } = liveRef.current;
      const index = curPos.get(id);
      const item = index === undefined ? undefined : items[index];
      if (!sel || !item) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat) activateById(id);
        return;
      }
      if (e.key === " ") {
        e.preventDefault();
        if (!e.repeat) selectById(id, e);
        return;
      }
      if (isMenuKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        if (sel.hasContextMenu) openMenuAt(e.currentTarget);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const dir = ARROWS[e.key];
      if (dir) {
        e.preventDefault();
        const to = curIds[neighbour(curLayout, curPos.get(id) ?? -1, dir)];
        if (!to || to === id) return;
        const state = interactionRef.current;
        if (e.shiftKey && !curPos.has(state.selectionModel.anchor ?? ""))
          state.selectionModel = anchorSelection(state.selectionModel, id);
        selectById(to, e);
        reveal(to);
        return;
      }
      sel.onItemKeyDown?.(item, e, actOn);
    },
    dragStart(id, e) {
      const { selection: sel, items: curItems, ids: curIds } = liveRef.current;
      if (!sel || !sel.onDragItems) return;
      if (sel.canActOnSelection?.() === false) {
        e.preventDefault();
        return;
      }
      let draggedIds = [...sel.selected];
      if (!sel.selected.has(id)) {
        const next = clickSelection(interactionRef.current.selectionModel, curIds, sel.selected, id);
        interactionRef.current.selectionModel = next.model;
        draggedIds = [...next.selected];
        sel.onSelectionChange(next.selected);
      }
      const draggedSet = new Set(draggedIds);
      const draggedItems = curItems.filter((item) => draggedSet.has(item.id));
      sel.onDragItems(draggedItems, e);
    },
    toggle(id) {
      if (!selected) return;
      const keys = { ctrlKey: true, shiftKey: false, metaKey: false };
      const unchecking = selected.has(id);
      const closingTray = selectOutsideTray(id, keys);
      if (!closingTray) selectById(id, keys);
      if (!unchecking) {
        findWallItem(scrollerRef.current, id)?.focus({ preventScroll: true });
      } else if (closingTray) {
        // Wait for the new layout and scroll anchor. Skip even the first page, which shares the host id.
        interactionRef.current.focusAfterTray = null;
        closingAfterUncheck.current = { id, pages: trayIds };
      } else {
        focusRemainingSelection(id);
      }
    },
  };

  const selectAll = useCallback(() => {
    const { selection: sel, ids: curIds } = liveRef.current;
    if (!sel || sel.onSelectAll?.()) return;
    const next = selectAllSelection(interactionRef.current.selectionModel, curIds);
    interactionRef.current.selectionModel = next.model;
    sel.onSelectionChange(next.selected);
  }, [interactionRef]);

  const handleBlankClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      const { selection: sel, trayIds: curTrayIds } = liveRef.current;
      if (!sel || leftToChrome(e)) return;
      const target = e.target instanceof Element ? e.target : null;
      if (curTrayIds.size && !target?.closest("[data-wall-item], [data-wall-control], [data-wall-tray]")) {
        leaveTray();
      }
      if (e.ctrlKey || e.metaKey || e.shiftKey || !(sel.selectedCount ?? sel.selected.size)) return;
      if (target?.closest("[data-wall-item], [data-wall-control]")) return;
      const el = e.currentTarget;
      if (e.clientX - el.getBoundingClientRect().left >= el.clientWidth) return;
      const next = clearSelection(interactionRef.current.selectionModel);
      interactionRef.current.selectionModel = next.model;
      sel.onSelectionChange(next.selected);
    },
    [leaveTray, interactionRef],
  );

  const handleTrayBackgroundClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      dropTraySelection();
    },
    [dropTraySelection],
  );

  const handleContextMenuCapture = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      const sel = liveRef.current.selection;
      if (!sel?.hasContextMenu || !sel.onContextTarget || leftToChrome(e)) return;
      const point = { x: e.clientX, y: e.clientY };
      const node =
        e.target instanceof Element ? e.target.closest<HTMLElement>("[data-wall-item], [data-wall-control]") : null;
      const id = node?.dataset.wallItem ?? node?.dataset.wallControl;
      const acted = id ? actOn(id) : [];
      sel.onContextTarget(acted.length ? { kind: "items", items: acted, point } : { kind: "blank", point });
    },
    [actOn],
  );

  const handleWallKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const {
        selection: sel,
        tray: curTray,
        trayIds: curTrayIds,
        ids: curIds,
        onContainerKeyDown: onKey,
      } = liveRef.current;
      if (leftToChrome(e) || isImeComposing(e.nativeEvent)) return;
      if (!sel) {
        onKey?.(e);
        return;
      }
      const at =
        e.target instanceof Element ? e.target.closest<HTMLElement>("[data-wall-item], [data-wall-control]") : null;
      const unmodified = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
      // Buttons own their native activation keys. Let page shortcuts bubble from a focused badge.
      if (unmodified && at?.hasAttribute("data-wall-control") && (e.key === "Enter" || e.key === " ")) {
        e.stopPropagation();
        return;
      }
      const atId = at?.dataset.wallItem ?? at?.dataset.wallControl ?? "";
      const inTray = curTrayIds.size > 0 && curTrayIds.has(atId);
      if (unmodified && e.key === "Escape" && curTray && curTrayIds.size) {
        if (!escapeKey(e, e.currentTarget) || e.repeat) return;
        if (!dropTraySelection()) {
          prepareTrayClose();
          curTray.onClose();
        }
      } else if (keymapRegistry.matches("wall.selectAll", e.nativeEvent)) {
        e.preventDefault();
        if (inTray && curTray) {
          if (!sel.onSpan?.(curTray.at, curTray.at + curTray.count - 1, "replace"))
            sel.onSelectionChange(new Set(curIds.filter((id) => curTrayIds.has(id))));
        } else selectAll();
      } else if (isMenuKey(e) && e.target === e.currentTarget && sel.hasContextMenu) {
        e.preventDefault();
        openMenuAt(e.currentTarget);
      } else {
        sel.onWallKeyDown?.(e, actOn);
      }
    },
    [prepareTrayClose, selectAll, dropTraySelection, actOn],
  );

  return {
    handlersRef,
    finishTrayUncheck,
    selectAll,
    prepareTrayOpen,
    prepareTrayClose,
    handleBlankClick,
    handleTrayBackgroundClick,
    handleContextMenuCapture,
    handleWallKeyDown,
  };
}
