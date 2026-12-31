// Domain-agnostic interface types and constants for the shared masonry wall module.

import type { DragEvent, HTMLAttributes, KeyboardEvent, MouseEvent, ReactElement, ReactNode, Ref } from "react";
import type { Anchor, Box, Layout, SectionLayout, TrayBreak } from "./layout";
import type { MountWindow } from "./mountWindow";

export const DEFAULT_GAP = 8;
export const DEFAULT_PAD = 12;
export const DEFAULT_OVERSCAN = 700;
export const DEFAULT_TARGET = 240;
export const DEFAULT_CAP_RATIO = 2.6;
export const SCROLLING_MS = 150;
export const SAVE_ANCHOR_MS = 250;

/** An external overlay owns focus return. A wall viewer returns focus to its item. */
export type WallSuspension = boolean | "external";

/** Minimum item shape required by the shared wall. */
export type WallItem = {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly inset?: (columnWidth: number) => number;
};

/** Interrupted region within a wall section: either a tray of inner items or an expanded full-width band. */
export type WallSectionBreak =
  | TrayBreak
  | {
      kind: "band";
      at: number;
      height: number | ((viewportHeight: number) => number);
    };

export type WallSectionInput<T extends WallItem> = {
  readonly key: string;
  readonly items: readonly T[];
  readonly break?: WallSectionBreak | null;
};

/** Synchronized panel slide transition driving reflow timing from start to end width. */
export type WallSlide = {
  by: number;
  motion: Animation;
};

/** Caller-scheduled reflow curve (e.g. deferred layout transition after an async exit animation). */
export type ScheduledReflowInput = {
  delay: number;
  duration: number;
  easing: string;
  fill?: FillMode;
  expiresIn: number;
};

export type LayoutSnapshot = {
  boxes: Map<string, Box>;
  scrollTop: number;
};

export type TrayCloseSnapshot = {
  hostId: string;
  ghosts: { id: string; box: Box }[];
};

export type ContextTarget<T extends WallItem> =
  | { kind: "items"; items: T[]; point: { x: number; y: number } }
  | { kind: "blank"; point: { x: number; y: number } };

export type WallCardItemProps = {
  "data-wall-item": string;
  "aria-posinset"?: number;
  "aria-setsize"?: number;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
  onDragStart?: (e: DragEvent<HTMLElement>) => void;
};

export type WallCardRenderContext<T extends WallItem> = {
  item: T;
  index: number;
  box: Box;
  selected: boolean;
  /** 1-based index inside the active tray break, or 0 for regular items. */
  trayIndex: number;
  itemProps: WallCardItemProps;
  toggleSelect: () => void;
};

export type WallCardAdapter<T extends WallItem> = {
  renderCard: (ctx: WallCardRenderContext<T>) => ReactNode;
  /** Structural equality check beyond id/dimensions for node cache reuse (#713). */
  sameItem?: (a: T, b: T) => boolean;
  /** Additional cache key segment (e.g. tier, language, badge flags) that forces node rebuild on change. */
  renderKey?: (item: T, trayIndex: number) => string | number;
};

export type WallSelectionConfig<T extends WallItem> = {
  selected: ReadonlySet<string>;
  /** Total across all items when selected only contains the current window. */
  selectedCount?: number;
  onSelectionChange: (next: Set<string>) => void;
  /** Return true to handle a contiguous span before the local selection is expanded. */
  onSpan?: (first: number, last: number, edit: "replace" | "include" | "exclude" | "toggle") => boolean;
  /** Resolve the selection while tray items are still distinct. An outside click supplies its new selection. */
  onTrayCloseSelection?: (next?: Set<string>) => void;
  onSelectAll?: () => boolean;
  canActOnSelection?: () => boolean;
  onActivate: (item: T) => void;
  /** Map the last activated item id to a focus target id when `suspended` turns false. */
  resolveReturnTarget?: (lastActivatedId: string) => string | null;
  onContextTarget?: (target: ContextTarget<T>) => void;
  hasContextMenu?: boolean;
  onDragItems?: (items: T[], e: DragEvent) => void;
  onItemKeyDown?: (item: T, e: KeyboardEvent<HTMLElement>, resolveActionItems: (id: string) => T[]) => void;
  onWallKeyDown?: (e: KeyboardEvent<HTMLDivElement>, resolveActionItems: (id: string) => T[]) => void;
};

export type WallTrayConfig = {
  hostId: string;
  at: number;
  count: number;
  pad: number;
  className?: string;
  onClose: () => void;
  /** Selector for external regions (e.g. topbar) whose pointerdown closes the active tray. */
  closeOutsideSelector?: string;
};

export type WallViewportInfo = {
  layout: Layout;
  mount: MountWindow;
  scrollDirection: 1 | -1;
  viewportHeight: number;
  width: number;
};

export type WallScrollerProps = HTMLAttributes<HTMLDivElement> & {
  ref: (node: HTMLDivElement | null) => void;
  /** Marks the scroller so callers can tell whether an item shows in it (`visibleWallItem`). */
  "data-wall-scroller": "";
};

export type MasonryWallHandle = {
  scroller: () => HTMLDivElement | null;
  layout: () => Layout | null;
  layoutSnapshot: () => LayoutSnapshot;
  prepareReflow: (keepScheduled?: boolean) => void;
  scheduleReflow: (timing: ScheduledReflowInput | null) => void;
  beginRestore: () => void;
  restoring: () => boolean;
  getAnchor: () => Anchor | null;
  setAnchor: (next: Anchor | null) => void;
  visibleItemId: () => string | null;
  previewDensity: (value: number | null) => void;
  selectAll: () => void;
  scrollToSection: (key: string) => void;
  prepareTrayOpen: (hostId: string, memberIds: readonly string[]) => void;
  prepareTrayClose: (keepId?: string) => TrayCloseSnapshot | null;
};

export type MasonryWallProps<T extends WallItem> = {
  ref?: Ref<MasonryWallHandle>;
  /** Single-section items (cannot be combined with `sections`). */
  items?: readonly T[];
  /** Multi-section stream (cannot be combined with `items`). */
  sections?: readonly WallSectionInput<T>[];
  cardAdapter: WallCardAdapter<T>;
  /** Target column width before uiScale division. */
  density?: number;
  /** UI zoom factor (scales target, gap, pad by 1/uiScale). */
  uiScale?: number;
  gap?: number;
  pad?: number;
  capRatio?: number | null;
  /**
   * Leave the top-left cell empty at this height-to-width ratio (see `LayoutOptions.lead`), for something the caller draws there.
   * Single-section walls only. The items make room with the usual reflow motion. A wall already scrolled down keeps its
   * layout, so the pictures in view do not move.
   */
  lead?: number | null;
  overscan?: number;
  /** Fetch a distant landing's visible cards first, then fill its normal scroll buffer. */
  prioritizeScrollLanding?: boolean;
  /** Called during Ctrl+wheel preview; null clears preview. */
  onDensityPreview?: (value: number | null) => void;
  /** Called 220 ms after the last Ctrl+wheel notch. */
  onDensityCommit?: (value: number) => void;
  /** Hold width-driven reflow while an adjacent panel is dragging. */
  holdReflow?: boolean;
  /** Width reserved for the sidebar after the inspector yields space. Move the wall as a unit. */
  inset?: number;
  /** Synchronized panel slide transition driving reflow to end width. */
  settle?: WallSlide | null;
  animateReflow?: boolean;
  smoothWheel?: boolean;
  zoomable?: boolean;
  /** False stops anchor restoration even if the anchor item is not found yet. */
  hasMore?: boolean;
  /** The displayed set is complete, independent of whether paging is enabled. */
  complete?: boolean;
  /** Optional localStorage key to persist the single-section scroll anchor. */
  anchorStorageKey?: string | null;
  /** Map an anchor stored inside a tray back to its host item id before saving. */
  mapStoredAnchor?: (anchor: Anchor | null) => Anchor | null;
  suspended?: WallSuspension;
  /** Distance from canvas bottom (px) to trigger `onNearEnd`. */
  nearEndOffset?: number;
  onNearEnd?: () => void;
  onTopSectionChange?: (key: string) => void;
  selection?: WallSelectionConfig<T>;
  tray?: WallTrayConfig | null;
  /** Render custom break slot (used for `"band"` interrupted regions). */
  renderBreak?: (section: SectionLayout) => ReactNode;
  onViewportChange?: (info: WallViewportInfo) => void;
  onContainerKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  className?: string;
  /** Class of the scroll area frame around the scroller (`src/ui/ScrollArea.tsx`): its size in the parent layout. */
  scrollAreaClassName?: string;
  canvasClassName?: string;
  /** Data attributes on the canvas (the item list), for state that only styles change, so no card re-renders. */
  canvasData?: Readonly<Record<`data-${string}`, string | undefined>>;
  /** Role, label and multi-select state of the canvas (the item list); the header stays outside it. */
  role?: string;
  ariaLabel?: string;
  ariaMultiselectable?: boolean;
  empty?: ReactNode;
  /**
   * Chrome above the items, outside the item list. Its measured height is where the first section starts.
   * Wall clicks, context menus and keys that start inside it are left to it: they keep the selection and the tray.
   */
  header?: ReactNode;
  canvasAfterItems?: ReactNode;
  afterCanvas?: ReactNode;
  /** Must return one element that renders the props on the scrolling element: the scroll area wraps it. */
  renderScroller?: (props: WallScrollerProps, children: ReactNode) => ReactElement;
};
