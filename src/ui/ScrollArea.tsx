import {
  Children,
  cloneElement,
  type CSSProperties,
  type ReactElement,
  type Ref,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { attachScrollbar, remeasureScrollbar } from "./scroll/engine";

export { remeasureScrollbar };

const FORCED_QUERY = "(forced-colors: active)";

const forcedNow = () => window.matchMedia(FORCED_QUERY).matches;
function subscribeForced(onChange: () => void) {
  const query = window.matchMedia(FORCED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Windows 高对比度开着时为真：滚动区还原系统滚动条，不画自绘的。 */
function useForcedColors(): boolean {
  return useSyncExternalStore(subscribeForced, forcedNow);
}

function assign<T>(ref: Ref<T> | undefined, value: T) {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as { current: T }).current = value;
}

type Viewport = ReactElement<{ ref?: Ref<HTMLElement> }>;

/** 命中区沿右缘的深度（CSS 像素），与 scroll-area.css 的 `--k-bar-hit` 相同。自己排版的区域（图片墙）按它给右侧留位置。 */
export const SCROLL_BAR_HIT = 16;

/**
 * 滚动区（design/ui-system/scroll-area.md）：唯一的子元素是滚动的那个元素，保留它的类名、ref、
 * 角色与可聚焦；外面套一层定位用的外框，系统滚动条藏起，细滑块叠在外框右缘，不占宽度。
 *
 * - `className` 给外框：原来决定这块区域在父布局里多大的规则（flex、宽、百分比最高、边线）写在外框上。
 * - `lane="menu"`：下拉选择、组合框、速切托盘等列表浮层里用。溢出时列表右侧让出一条道，滑块居中，不压在行的高亮上。
 * - `lane="inset"`：滑块整个落在外层容器的内边距里（对话框正文），视口不让出宽度；伸出多远由外框的
 *   `--k-bar-reach` 定。
 * - `onBeforeScroll`：拖滑块、点轨道之前调用，让自己接管了滚轮的区域先停下（图片墙的平滑滚轮）。
 * - `bubble`：按日期、字母或类别分组的长列表用。拖滑块时，传入滑块中点的 clientY，返回那一行所在的组名，
 *   写在滑块旁的气泡里；返回 null 时不出气泡。
 */
export function ScrollArea({
  children,
  className,
  style,
  lane = "edge",
  onBeforeScroll,
  bubble,
}: {
  children: Viewport;
  className?: string;
  style?: CSSProperties;
  lane?: "edge" | "menu" | "inset";
  onBeforeScroll?: () => void;
  bubble?: (clientY: number) => string | null;
}) {
  const forced = useForcedColors();
  const child = Children.only(children);
  const outer = child.props.ref;
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const ref = useCallback(
    (node: HTMLElement | null) => {
      assign(outer, node);
      // 子组件没把标记传到根上（只转了 ref）时补上：藏起系统滚动条、高对比度还原它的规则都靠这个标记。
      if (node && !node.hasAttribute("data-k-scroll-viewport")) node.setAttribute("data-k-scroll-viewport", "");
      setViewport(node);
    },
    [outer],
  );
  const frame = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const before = useRef(onBeforeScroll);
  before.current = onBeforeScroll;
  const group = useRef(bubble);
  group.current = bubble;
  const grouped = bubble !== undefined;

  useLayoutEffect(() => {
    if (forced || !viewport || !frame.current || !bar.current || !thumb.current) return;
    return attachScrollbar({
      frame: frame.current,
      viewport,
      bar: bar.current,
      thumb: thumb.current,
      beforeScroll: () => before.current?.(),
      bubble: grouped && pill.current ? { el: pill.current, text: (y) => group.current?.(y) ?? null } : undefined,
    });
  }, [forced, viewport, grouped]);

  // 受控的 textarea 由外部换了值（换一张图、放弃修改）：没有 input 事件，属性也没变，观察器看不到。
  const value = (child.props as { value?: unknown }).value;
  useLayoutEffect(() => {
    if (viewport && value !== undefined) remeasureScrollbar(viewport);
  }, [viewport, value]);

  return (
    <div ref={frame} className={className ? `k-scroll ${className}` : "k-scroll"} style={style} data-lane={lane}>
      {cloneElement(child, { ref, "data-k-scroll-viewport": "" } as Partial<Viewport["props"]>)}
      {!forced && (
        <div ref={bar} className="k-scrollbar" aria-hidden="true">
          <div ref={thumb} className="k-scrollbar-thumb" />
          {grouped && <div ref={pill} className="k-scrollbar-bubble" />}
        </div>
      )}
    </div>
  );
}
