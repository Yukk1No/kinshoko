import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ContextMenu } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Check, ChevronRight } from "kubai-icons-react/line";
import { CascadeController, menuDebugEnabled } from "./menu/cascade";
import { menuMotionVars } from "./menu/timing";

// 先翻边，再沿两轴平移。保留子菜单的左右方向，避免挡住父菜单的其他行。
const menuCollision = { side: "flip", align: "flip", fallbackAxisSide: "none" } as const;

// React 的 wheel 监听是被动的，须在浮层本身取消默认滚动。
function blockMenuWheel(event: WheelEvent) {
  event.preventDefault();
  event.stopPropagation();
}

/**
 * Shared Base UI menu parts with the project styling (design/ui-system/components.md, 菜单).
 * Popups render in a portal; `side`/`align` follow Base UI's positioner.
 *
 * 每棵菜单树有一个 CascadeController（src/ui/menu/cascade.ts）：子菜单悬停 220 ms 才打开，斜着朝子菜单移动时
 * 途经的行不高亮也不换子菜单（安全区），按钮打开的菜单在指针离开 360 ms 后整个关闭。键盘与读屏仍由 Base UI 负责。
 */

type Cascade = { ctrl: CascadeController; depth: number };
const CascadeContext = createContext<Cascade | null>(null);
/** 文件夹行的子菜单是否展开（FolderGlyph 读它）。 */
const SubmenuOpenContext = createContext(false);

const newController = () => {
  const ctrl = new CascadeController();
  ctrl.debug = menuDebugEnabled();
  return ctrl;
};

/**
 * 子菜单的位置：与父层重叠 8 px，首行与父层那一行对齐。浮层的描边 1 + 内边距 6；行在父层里离父层右边 7 px，
 * 所以子菜单相对行右边 −1 px 就是与父层重叠 8 px。标题行 20 px（11 px 字、14 px 行高、上 4 下 2）加行距 4。
 */
const SUBMENU_SIDE_OFFSET = -1;
const LEVEL_INSET = 1 + 6;
const TITLE_BLOCK = 20 + 4;

const NO_SUBSCRIBE = () => () => {};
const HOVER = 1,
  ACTIVE = 2,
  SKIPPED = 4;

/** 一行的标记与它在 cascade 状态里的高亮（悬停、展开、安全区里被跳过）。 */
function useRow(kind: "folder" | "plain") {
  const cascade = useContext(CascadeContext);
  const id = useId();
  const flags = useSyncExternalStore(cascade?.ctrl.subscribe ?? NO_SUBSCRIBE, () => {
    if (!cascade) return 0;
    const s = cascade.ctrl.getState();
    return (
      (s.hover[cascade.depth] === id ? HOVER : 0) |
      (s.open[cascade.depth] === id ? ACTIVE : 0) |
      (s.skipped === id ? SKIPPED : 0)
    );
  });
  return {
    id,
    cascade,
    open: (flags & ACTIVE) !== 0,
    props: {
      "data-k-row": id,
      "data-k-depth": cascade?.depth ?? 0,
      "data-k-kind": kind,
      "data-k-hover": flags & HOVER ? "" : undefined,
      "data-k-active": flags & ACTIVE ? "" : undefined,
      "data-k-skipped": flags & SKIPPED ? "" : undefined,
    },
  };
}

/** 菜单的一层浮层：向 controller 登记自己，并标出当前输入方式（指针时高亮跟 cascade 状态走，键盘时跟焦点走）。 */
function Level({
  cascade,
  title,
  className = "",
  style,
  label,
  children,
  ...props
}: Omit<ComponentProps<typeof BaseMenu.Popup>, "className" | "style"> & {
  cascade: Cascade;
  title?: string;
  className?: string;
  style?: CSSProperties;
  label?: string;
}) {
  const { ctrl, depth } = cascade;
  const input = useSyncExternalStore(ctrl.subscribe, () => ctrl.getState().input);
  const el = useRef<HTMLElement | null>(null);
  const ref = useCallback(
    (node: HTMLElement | null) => {
      const prev = el.current;
      prev?.removeEventListener("wheel", blockMenuWheel);
      node?.addEventListener("wheel", blockMenuWheel, { passive: false });
      el.current = node;
      ctrl.registerLevel(depth, node, prev);
    },
    [ctrl, depth],
  );
  return (
    <BaseMenu.Popup
      {...props}
      ref={ref}
      data-k-level={depth}
      data-k-input={input}
      className={`k-popup ${className}`}
      style={{ ...menuMotionVars, ...style }}
      aria-label={label}
    >
      {title && (
        <div className="k-section-label k-menu-title" aria-hidden="true">
          {title}
        </div>
      )}
      <div className="k-menu-list">{children}</div>
    </BaseMenu.Popup>
  );
}

/** 根层：有外层（Menu.Root）给的 controller 就用它，没有（右键菜单）就自己建一个，随浮层卸下而丢弃。 */
function useRootCascade(): Cascade {
  const outer = useContext(CascadeContext);
  const [own] = useState(() => (outer ? null : newController()));
  return useMemo(() => outer ?? { ctrl: own!, depth: 0 }, [outer, own]);
}

export function MenuPopup({
  children,
  width,
  side,
  align = "start",
  sideOffset = 6,
  anchor,
  collisionPadding,
  onContextMenu,
  debugOverlay = true,
  className = "",
  label,
  finalFocus,
}: {
  children: ReactNode;
  width?: number;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  anchor?: ComponentProps<typeof BaseMenu.Positioner>["anchor"];
  collisionPadding?: ComponentProps<typeof BaseMenu.Positioner>["collisionPadding"];
  onContextMenu?: ComponentProps<typeof BaseMenu.Popup>["onContextMenu"];
  debugOverlay?: boolean;
  className?: string;
  label?: string;
  /** 关上后焦点去哪里（Base UI 的 `finalFocus`）；缺省交回触发器。 */
  finalFocus?: ComponentProps<typeof BaseMenu.Popup>["finalFocus"];
}) {
  const cascade = useRootCascade();
  return (
    <CascadeContext value={cascade}>
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          className="k-positioner"
          sticky
          collisionAvoidance={menuCollision}
          side={side}
          sideOffset={sideOffset}
          align={align}
          anchor={anchor}
          collisionPadding={collisionPadding}
        >
          <Level
            cascade={cascade}
            className={className}
            style={width ? { width } : undefined}
            label={label}
            onContextMenu={onContextMenu}
            finalFocus={finalFocus}
          >
            {children}
          </Level>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
      {debugOverlay && cascade.ctrl.debug && <MenuDebugOverlay ctrl={cascade.ctrl} />}
    </CascadeContext>
  );
}

/** 勾选行、单选行左槽里的勾；左槽放了图标时移到行尾。 */
type RowCheck = typeof BaseMenu.RadioItemIndicator | typeof BaseMenu.CheckboxItemIndicator;

/**
 * 一行里的三列，各种行共用：左槽 20 px（图标；没有图标的勾选行是勾）→ 主文案 → 行尾。
 * 行尾依次是勾（左槽被图标占了时）、读数、快捷键、子菜单箭头，缺哪个就不占地方，调用方不再各写偏移。
 */
function RowBody({
  icon,
  check: Indicator,
  meta,
  kbd,
  arrow = false,
  children,
}: {
  icon?: ReactNode;
  check?: RowCheck;
  meta?: ReactNode;
  kbd?: string;
  arrow?: boolean;
  children: ReactNode;
}) {
  const check = Indicator && (
    <Indicator className={icon ? "k-item-check" : undefined}>
      <Check size={14} trigger="parent" strokeWidth={1.75} />
    </Indicator>
  );
  return (
    <>
      <span className="k-item-ind" aria-hidden="true">
        {icon ?? check}
      </span>
      <span className="k-item-label">{children}</span>
      {icon && check}
      {meta !== undefined && <span className="k-item-meta">{meta}</span>}
      {kbd && <kbd className="k-kbd">{kbd}</kbd>}
      {arrow && (
        <ChevronRight className="k-item-sub" size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
      )}
    </>
  );
}

/**
 * One menu row: leading icon in a 20 px column, optional shortcut as plain quiet text, danger rows in red.
 * A disabled row says why only on hover (`reason`), never as a sentence that widens the menu.
 */
export function MenuItem({
  icon,
  children,
  kbd,
  danger,
  reason,
  className = "",
  ...props
}: ComponentProps<typeof BaseMenu.Item> & {
  icon?: ReactNode;
  kbd?: string;
  danger?: boolean;
  reason?: string;
}) {
  const row = useRow("plain");
  return (
    <BaseMenu.Item
      data-kubai-trigger=""
      title={reason}
      {...props}
      {...row.props}
      className={`k-item${danger ? " is-danger" : ""} ${className}`}
    >
      <RowBody icon={icon} kbd={kbd}>
        {children}
      </RowBody>
    </BaseMenu.Item>
  );
}

/** 单选行与勾选行共有的可选部分。不给 `icon` 时勾在左槽；同一层的其他行带图标时给它图标，勾移到行尾。 */
type ChoiceRowProps = { icon?: ReactNode; meta?: ReactNode; kbd?: string; reason?: string };

/** A radio row: one value of a group (“适应窗口”). */
export function MenuRadioItem({
  children,
  icon,
  meta,
  kbd,
  reason,
  className = "",
  ...props
}: ComponentProps<typeof BaseMenu.RadioItem> & ChoiceRowProps) {
  const row = useRow("plain");
  return (
    <BaseMenu.RadioItem
      closeOnClick
      data-kubai-trigger=""
      title={reason}
      {...props}
      {...row.props}
      className={`k-item ${className}`}
    >
      <RowBody icon={icon} check={BaseMenu.RadioItemIndicator} meta={meta} kbd={kbd}>
        {children}
      </RowBody>
    </BaseMenu.RadioItem>
  );
}

/** A checkbox row (“锁定位置与大小”). */
export function MenuCheckboxItem({
  children,
  icon,
  meta,
  kbd,
  reason,
  className = "",
  ...props
}: ComponentProps<typeof BaseMenu.CheckboxItem> & ChoiceRowProps) {
  const row = useRow("plain");
  return (
    <BaseMenu.CheckboxItem
      closeOnClick
      data-kubai-trigger=""
      title={reason}
      {...props}
      {...row.props}
      className={`k-item ${className}`}
    >
      <RowBody icon={icon} check={BaseMenu.CheckboxItemIndicator} meta={meta} kbd={kbd}>
        {children}
      </RowBody>
    </BaseMenu.CheckboxItem>
  );
}

/**
 * A row that opens a nested menu (“放入文件夹 ▸”). The nested popup mounts only while open,
 * so lists it loads (folders, reference groups) are read when the artist reaches them.
 * 开合由 cascade 状态控制：指针悬停经延时与安全区决定，键盘与点击仍走 Base UI（经 requestOpen）。
 * 子菜单顶上是一个小标题（popupLabel，或字符串的 label）。
 */
export function MenuSubmenu({
  icon,
  label,
  children,
  disabled,
  meta,
  width,
  popupLabel,
  finalFocus,
}: {
  icon?: ReactNode;
  label: ReactNode;
  children: ReactNode;
  disabled?: boolean;
  meta?: ReactNode;
  width?: number;
  popupLabel?: string;
  /** 子菜单关上后焦点去哪里，同 MenuPopup。 */
  finalFocus?: ComponentProps<typeof BaseMenu.Popup>["finalFocus"];
}) {
  const row = useRow("folder");
  const parent = row.cascade!;
  const child = useMemo(() => ({ ctrl: parent.ctrl, depth: parent.depth + 1 }), [parent.ctrl, parent.depth]);
  const title = popupLabel ?? (typeof label === "string" ? label : undefined);
  return (
    <BaseMenu.SubmenuRoot
      disabled={disabled}
      open={row.open}
      onOpenChange={(next, details) => parent.ctrl.requestOpen(parent.depth, row.id, next, details.reason)}
    >
      <BaseMenu.SubmenuTrigger
        data-kubai-trigger=""
        {...row.props}
        className="k-item is-sub"
        disabled={disabled}
        openOnHover={false}
      >
        <SubmenuOpenContext value={row.open}>
          <RowBody icon={icon} meta={meta} arrow>
            {label}
          </RowBody>
        </SubmenuOpenContext>
      </BaseMenu.SubmenuTrigger>
      <CascadeContext value={child}>
        <BaseMenu.Portal>
          <BaseMenu.Positioner
            className="k-positioner"
            sticky
            collisionAvoidance={menuCollision}
            sideOffset={SUBMENU_SIDE_OFFSET}
            alignOffset={-(LEVEL_INSET + (title ? TITLE_BLOCK : 0))}
          >
            <Level
              cascade={child}
              className="is-submenu"
              title={title}
              label={popupLabel}
              style={width ? { width } : undefined}
              finalFocus={finalFocus}
            >
              {children}
            </Level>
          </BaseMenu.Positioner>
        </BaseMenu.Portal>
      </CascadeContext>
    </BaseMenu.SubmenuRoot>
  );
}

/** 文件夹的两种形状共用同一组路径命令，开合时路径直接变形（Chromium 支持过渡 CSS `d`）。 */
const FOLDER_PATHS = {
  back: {
    closed: "M3 19 L3 5.5 Q3 4 4.5 4 L9 4 L11 6 L19.5 6 Q21 6 21 7.5 L21 9",
    open: "M3 19 L3 5.5 Q3 4 4.5 4 L9 4 L11 6 L17.5 6 Q19 6 19 7.5 L19 10",
  },
  front: {
    closed: "M3 9 L21 9 L21 18.5 Q21 20 19.5 20 L4.5 20 Q3 20 3 18.5 Z",
    open: "M6 10 L22.5 10 L20.3 18.9 Q20 20 18.8 20 L4.5 20 Q3 20 3 18.5 Z",
  },
};

/** 文件夹行的图标：子菜单展开时是打开的文件夹，收起时合上。只在 MenuSubmenu 的 icon 里用。 */
export function FolderGlyph({ size = 18 }: { size?: number }) {
  const open = useContext(SubmenuOpenContext);
  const path = (part: keyof typeof FOLDER_PATHS) => {
    const d = FOLDER_PATHS[part][open ? "open" : "closed"];
    return <path className={`k-folder-${part}`} d={d} style={{ d: `path("${d}")` } as CSSProperties} />;
  };
  return (
    <svg
      className="k-folder"
      data-open={open || undefined}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {path("back")}
      {path("front")}
    </svg>
  );
}

export const MenuSeparator = () => <BaseMenu.Separator className="k-sep" />;
export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="k-section-label is-menu" role="presentation">
      {children}
    </div>
  );
}
/** A non-interactive hint row aligned with the items above it. */
export function MenuTip({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="k-item is-tip" role="note">
      <RowBody icon={icon}>{children}</RowBody>
    </div>
  );
}

type MenuAnchor = ComponentProps<typeof BaseMenu.Positioner>["anchor"];
type MenuControlProps = { label: string; onClose: () => void; children: ReactNode };
type DetachedMenuProps = MenuControlProps & {
  anchor: MenuAnchor;
  side: "top" | "bottom";
  align: "start" | "center" | "end";
  sideOffset: number;
  collisionPadding: number;
  preventContextMenu?: boolean;
  debugOverlay?: boolean;
};

/** 没有触发按钮、开合由调用方管的菜单壳：右键弹出的点或一个已有元素作为定位锚。 */
function DetachedMenu({ onClose, preventContextMenu, ...popup }: DetachedMenuProps) {
  return (
    <ContextMenu.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <MenuPopup {...popup} onContextMenu={preventContextMenu ? (e) => e.preventDefault() : undefined} />
    </ContextMenu.Root>
  );
}

/**
 * 一个从页面上某一点弹出、没有触发元素的菜单（钉图菜单窗口用它，#309）。主菜单和它的子菜单是一棵树，
 * 作为整体打开和关闭：在树里移动指针、焦点在主菜单与子菜单之间来回都不算离开；Esc、点在树外、
 * 焦点离开整棵树时调一次 `onClose`。
 *
 * 用 ContextMenu 的根而不是 Menu 的根：没有触发元素的 Menu 根不登记成菜单树的根节点，子菜单一打开
 * 或焦点一移进子菜单，它就当成别处的菜单把自己关掉。
 */
export function PointerMenu({
  point,
  label,
  onClose,
  children,
}: MenuControlProps & { point: { x: number; y: number } }) {
  const anchor: MenuAnchor = useMemo(
    () => ({
      getBoundingClientRect: () => DOMRect.fromRect({ x: point.x, y: point.y, width: 0, height: 0 }),
    }),
    [point.x, point.y],
  );
  return (
    <DetachedMenu
      anchor={anchor}
      label={label}
      side="bottom"
      align="start"
      sideOffset={2}
      collisionPadding={4}
      preventContextMenu
      onClose={onClose}
    >
      {children}
    </DetachedMenu>
  );
}

/**
 * 挂在一个已有元素上的菜单（如罗盘 Dock 上再点当前去处）：那个元素不是菜单的触发按钮，开合由调用方管。
 * 根用 ContextMenu，理由同 PointerMenu；关上后焦点交还给谁也由调用方在 `onClose` 里定。
 */
export function AnchoredMenu({
  anchor,
  label,
  side = "top",
  align = "center",
  sideOffset = 10,
  onClose,
  children,
}: MenuControlProps & {
  anchor: Element;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  sideOffset?: number;
}) {
  return (
    <DetachedMenu
      anchor={anchor}
      label={label}
      side={side}
      align={align}
      sideOffset={sideOffset}
      collisionPadding={8}
      debugOverlay={false}
      onClose={onClose}
    >
      {children}
    </DetachedMenu>
  );
}

/**
 * 按钮打开的菜单的根（替换 Base UI 的 Menu.Root，属性不变）：指针离开触发按钮、所有层与安全区 360 ms 后
 * 整个菜单关闭，及时回来就不关。右键菜单（ContextMenu.Root）不加这一条。
 */
function MenuRoot<Payload>(props: BaseMenu.Root.Props<Payload>) {
  const [ctrl] = useState(newController);
  const ownActions = useRef<BaseMenu.Root.Actions | null>(null);
  const actionsRef = props.actionsRef ?? ownActions;
  useEffect(() => {
    ctrl.closeAll = () => actionsRef.current?.close();
    return () => {
      ctrl.closeAll = null;
    };
  }, [ctrl, actionsRef]);
  const cascade = useMemo(() => ({ ctrl, depth: 0 }), [ctrl]);
  const { onOpenChange } = props;
  const openChange = useCallback(
    (open: boolean, details: BaseMenu.Root.ChangeEventDetails) => {
      if (open) {
        const target = details.event?.target;
        const anchor = target instanceof Element ? target.closest<HTMLElement>("[aria-haspopup]") : null;
        ctrl.openedFrom(anchor, details.event instanceof MouseEvent);
      }
      onOpenChange?.(open, details);
    },
    [ctrl, onOpenChange],
  );
  return (
    <CascadeContext value={cascade}>
      <BaseMenu.Root {...props} actionsRef={actionsRef} onOpenChange={openChange} />
    </CascadeContext>
  );
}

/** 安全区调试层：蓝色 16% 填充、蓝色虚线描边的三角形，父层里生效的那一段，以及正在走的计时。 */
function MenuDebugOverlay({ ctrl }: { ctrl: CascadeController }) {
  const debug = useSyncExternalStore(ctrl.subscribe, ctrl.getDebug);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!debug.timer) return;
    let frame = requestAnimationFrame(function loop() {
      tick();
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [debug.timer]);
  const { triangle, strip, timer } = debug;
  const left = timer ? Math.max(0, Math.round(timer.duration - (performance.now() - timer.startedAt))) : 0;
  return createPortal(
    <>
      <svg className="k-menu-debug" aria-hidden="true">
        {strip && (
          <rect
            className="k-menu-debug-strip"
            x={strip.left}
            y={strip.top}
            width={strip.right - strip.left}
            height={strip.bottom - strip.top}
          />
        )}
        {triangle && <polygon className="k-menu-debug-zone" points={triangle.map((p) => `${p.x},${p.y}`).join(" ")} />}
      </svg>
      {timer && (
        <div className="k-menu-debug-timer" aria-hidden="true">
          {timer.label} {left} / {timer.duration} ms
        </div>
      )}
    </>,
    document.body,
  );
}

/** Base UI 的 Menu，只把 Root 换成带离开即关的 MenuRoot；其余部件原样。 */
export const Menu: Omit<typeof BaseMenu, "Root"> & { Root: typeof MenuRoot } = { ...BaseMenu, Root: MenuRoot };
