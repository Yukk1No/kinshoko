import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { colorUnder, type Spot } from "../colors/eyedrop";
import { keymapRegistry } from "../keymap/registry";
import type { ViewerStage } from "./useViewerStage";

/** 按下到松开挪了这么多就是在拖画面，不取色。 */
const STILL = 4;

type Drop = Spot & {
  /** 点过，停在这里。 */
  held: boolean;
};
type Picture = { url: string; image: HTMLImageElement | null };

/**
 * 查看器的取色：开着时小牌跟着指针，点一下停住，展开成一张色样纸。
 * 读的是显示用的原图（`url`），与缩放到多大、有没有黑白预览都无关；左右翻转时取点跟着翻。
 */
export function useEyedropper({ url, stage, onFailed }: { url: string; stage: ViewerStage; onFailed: () => void }) {
  const [on, setOn] = useState(false);
  const [drop, setDrop] = useState<(Drop & { url: string }) | null>(null);
  const [picture, setPicture] = useState<Picture | null>(null);
  const failed = useRef(onFailed);
  failed.current = onFailed;

  useEffect(() => {
    setPicture(null);
    setDrop(null);
    if (!on) return;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => setPicture({ url, image });
    image.onerror = () => {
      setOn(false);
      failed.current();
    };
    image.src = url;
    return () => {
      image.onload = image.onerror = null;
      image.removeAttribute("src");
    };
  }, [on, url]);

  const image = on && picture?.url === url ? picture.image : null;
  // 换了一张图，上一张的取色点不算。
  const at = on && drop?.url === url ? drop : null;
  const hex = at && image ? colorUnder(image, at) : null;
  const { geometry, stageProps } = stage;
  const { left, top, width, height } = geometry.shown;

  const spotOf = (event: PointerEvent<HTMLDivElement>): Spot | null => {
    const point = geometry.stagePoint(event);
    const u = (point.x - left) / width;
    const v = (point.y - top) / height;
    if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return null;
    return { u: geometry.flipped ? 1 - u : u, v };
  };
  const place = (event: PointerEvent<HTMLDivElement>, held: boolean) => {
    const spot = spotOf(event);
    setDrop(spot && { ...spot, held, url });
  };
  const press = useRef<{ x: number; y: number } | null>(null);
  const toggle = () => {
    setDrop(null);
    setOn((now) => !now);
  };
  return {
    on,
    toggle,
    close: () => setOn(false),
    /** 退一层：先收起色样纸，再放下吸管。都没有时返回 false。 */
    back: () => {
      if (!on) return false;
      if (at?.held) setDrop(null);
      else setOn(false);
      return true;
    },
    /** 舞台上的手势：拖动照常挪画面，原地点一下取色。 */
    stage: on
      ? {
          ...stage,
          stageProps: {
            ...stageProps,
            onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
              press.current = event.button === 0 && !event.shiftKey ? { x: event.clientX, y: event.clientY } : null;
              stageProps.onPointerDown(event);
            },
            onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
              stageProps.onPointerMove(event);
              if (!at?.held && !event.buttons) place(event, false);
            },
            onPointerLeave: () => {
              if (!at?.held) setDrop(null);
            },
            onPointerUp: (event: PointerEvent<HTMLDivElement>) => {
              stageProps.onPointerUp(event);
              const from = press.current;
              press.current = null;
              if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) < STILL) place(event, true);
            },
          },
        }
      : stage,
    /** 停住时的按键：复制色号、找同色。焦点在按钮上时 Enter 归按钮。 */
    key: (event: KeyboardEvent<HTMLElement>, run: { copy: () => void; find: () => void }) => {
      if (!at?.held || !hex) return false;
      const action = keymapRegistry.match(event.nativeEvent, "dropper")?.action;
      if (action === "dropper.find" && event.target instanceof Element && event.target.closest("button")) return false;
      if (!action) return false;
      event.preventDefault();
      if (action === "dropper.copy") run.copy();
      else run.find();
      return true;
    },
    spot:
      at && image && hex
        ? {
            at,
            hex,
            image,
            held: at.held,
            x: left + (geometry.flipped ? 1 - at.u : at.u) * width,
            y: top + at.v * height,
          }
        : null,
  };
}

export type Eyedropper = ReturnType<typeof useEyedropper>;
