import { type MouseEvent, type PointerEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addColor, aloneFilter, type ColorSearch } from "./colorSearch";
import { DropTag } from "./DropTag";
import { colorUnder, type Spot } from "./eyedrop";
import { clamp } from "./oklab";
import { type ColorSource, useColorCounts, useSettled } from "./useColorCounts";

/** 指针停这么久才问张数。 */
const ASK = 60;

type Under = { image: HTMLImageElement; spot: Spot; hex: string; x: number; y: number };

/** 指针底下那张图和它的颜色；不在图上、图还没读完时是 null。 */
function under(event: MouseEvent | PointerEvent): Under | null {
  const image = (event.target as Element)
    .closest("[data-wall-item]")
    ?.querySelector<HTMLImageElement>("img[data-loaded]");
  if (!image) return null;
  const box = image.getBoundingClientRect();
  const spot = { u: (event.clientX - box.left) / box.width, v: (event.clientY - box.top) / box.height };
  if (!(spot.u >= 0 && spot.u < 1 && spot.v >= 0 && spot.v < 1)) return null;
  const hex = colorUnder(image, spot);
  return hex ? { image, spot, hex, x: event.clientX, y: event.clientY } : null;
}

/**
 * 在图片墙上点一下取色。开着时墙上的点按都交给它：不选图、不打开、也不拖走；滚轮照常滚。
 * 返回的 `props` 放在墙外面那一层，`lens` 是跟着指针的小牌。
 */
export function useWallPick({
  picking,
  onPicking,
  host,
  search,
  source,
  onChange,
  onFull,
}: {
  picking: boolean;
  onPicking: (picking: boolean) => void;
  host: HTMLElement | null;
  search: ColorSearch;
  source: ColorSource;
  onChange: (next: ColorSearch) => void;
  onFull: () => void;
}) {
  const [at, setAt] = useState<Under | null>(null);
  if (!picking && at) setAt(null);
  const shown = picking ? at : null;
  const settled = useSettled(shown?.hex ?? null, ASK);
  const { tolerance } = search;
  const filters = useMemo(() => (settled ? [aloneFilter(settled, tolerance)] : []), [settled, tolerance]);
  const counts = useColorCounts(source, filters, picking);
  const lens = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = lens.current;
    const box = host?.getBoundingClientRect();
    if (!el || !box || !shown) return;
    const [x, y] = [shown.x - box.left, shown.y - box.top];
    const { offsetWidth: w, offsetHeight: h } = el;
    el.style.left = `${x + 20 + w > box.width - 8 ? x - 20 - w : x + 20}px`;
    el.style.top = `${clamp(y - h / 2, 8, Math.max(8, box.height - h - 8))}px`;
  });
  const hold = (event: MouseEvent | PointerEvent) => {
    if ("button" in event && event.type === "pointerdown" && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const props = picking
    ? {
        "data-picking": "",
        onPointerMoveCapture: (event: PointerEvent) => setAt(under(event)),
        onPointerLeave: () => setAt(null),
        onScrollCapture: () => setAt(null),
        onPointerDownCapture: hold,
        onMouseDownCapture: hold,
        onDoubleClickCapture: hold,
        onClickCapture: (event: MouseEvent) => {
          hold(event);
          const found = under(event);
          if (!found) return;
          const next = addColor(search, found.hex);
          setAt(null);
          onPicking(false);
          if (next) onChange(next);
          else onFull();
        },
      }
    : {};
  return {
    props,
    lens: shown && (
      <div className="drop-live wall-lens" ref={lens} aria-hidden="true">
        <DropTag
          hex={shown.hex}
          image={shown.image}
          spot={shown.spot}
          count={settled === shown.hex ? (counts?.[0] ?? null) : null}
        />
      </div>
    ),
  };
}
