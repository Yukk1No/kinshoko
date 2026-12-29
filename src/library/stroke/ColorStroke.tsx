import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useDevicePixelRatio } from "../../ui/devicePixelRatio";
import { useNight } from "../../ui/nightTheme";
import type { PaletteColor } from "../imagePalette";
import { grayOf, lightness } from "./lightness";
import { hitsOf, type Scene, STROKE_HEIGHT, strokeStyle } from "./scene";
import { orderStroke } from "./strokePainter";

/** 宽度停下来这么久才重画；拖动时把画好的那幅拉宽或压窄。 */
export const SETTLE = 150;
/** 还没量到宽度时，按钮按这个宽度排。 */
const NOMINAL = 280;
/** 没有在看哪一种颜色。 */
const NONE = -1;
/** 看明度时整笔换成灰的那一幅。 */
const VALUES = -2;

/** 停稳以后的宽度；第一次当场量。 */
function useSettledWidth(box: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setWidth(el.clientWidth);
    measure();
    let timer = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, SETTLE);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [box]);
  return width;
}

/** 此刻的日夜与纸色。纸色是令牌，画布用不了，读它的计算值；两样一起换，才不会多画一幅对不上的。 */
function useGround(box: RefObject<HTMLElement | null>) {
  const night = useNight();
  const [ground, setGround] = useState<Pick<Scene, "night" | "paper">>();
  useLayoutEffect(() => setGround({ night, paper: getComputedStyle(box.current!).color }), [box, night]);
  return ground;
}

type Props = {
  imageId: string;
  /** 排好次序的颜色；还没读到时是空的。 */
  colors: PaletteColor[];
  loading: boolean;
  /** 正在看第几种，没有时是 -1。 */
  active: number;
  /** 看明度：每种颜色换成同样明度的灰，下面多一把明度尺。看哪种颜色都不退淡别的，才能互相比。 */
  values?: boolean;
  onActive: (change: (now: number) => number) => void;
  onCopy: (color: string) => void;
  /** 颜料底下的找同色，按每段颜料的左右边界排（末尾多一个右边界）。看明度时让给明度尺。 */
  below?: (hits: number[]) => ReactNode;
};

/**
 * 一笔色卡：用这张图的画材把几种颜色一笔画出来，上面排着真正的按钮。
 * 平常一幅，看其中一种颜色时另有一幅，看明度时再有一幅灰的，各在自己的画布上交叉淡入；没画好之前留着原来那幅。
 */
export function ColorStroke({ imageId, colors, loading, active, values = false, onActive, onCopy, below }: Props) {
  const { t } = useTranslation("inspector");
  const box = useRef<HTMLDivElement>(null);
  const width = useSettledWidth(box);
  const scale = useDevicePixelRatio();
  const ground = useGround(box);
  const { medium, seed } = strokeStyle(imageId);
  const grays = useMemo(() => colors.map(({ hex, share }) => ({ hex: grayOf(hex), share })), [colors]);
  const layers = useMemo(() => {
    if (!ground || width === 0 || colors.length === 0) return [];
    const plain: Scene = { medium, seed, colors, width, height: STROKE_HEIGHT, scale, ...ground, focus: NONE };
    return [
      ...[NONE, ...colors.keys()].map((focus) => ({ layer: focus, scene: { ...plain, focus } })),
      { layer: VALUES, scene: { ...plain, colors: grays } },
    ];
  }, [medium, seed, colors, grays, width, scale, ground]);
  const [drawn, setDrawn] = useState<Record<number, Scene>>({});
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const onDrawn = useCallback((layer: number, scene: Scene, ok: boolean) => {
    if (ok) setDrawn((now) => ({ ...now, [layer]: scene }));
    setFailed((now) => ({ ...now, [layer]: !ok }));
  }, []);
  // 看过一种颜色，就把看其余几种的也画出来备着；先画正在看的那幅。
  const visited = colors.some((_, i) => drawn[i] !== undefined);
  const whole = values ? VALUES : NONE;
  const ready = values
    ? drawn[VALUES] !== undefined
    : layers.some(({ layer, scene }) => layer === active && drawn[active] === scene);
  const shown = !ready ? NONE : values ? VALUES : active;
  const hits = hitsOf(medium, colors, width || NOMINAL);
  const own = values ? grays : colors;
  const percent = (x: number) => `${(x / (width || NOMINAL)) * 100}%`;
  const stroke = (
    <div
      ref={box}
      className="insp-stroke"
      role="group"
      aria-label={t("hero.palette")}
      aria-busy={loading}
      data-medium={medium}
      data-values={values || undefined}
      data-flat={failed[whole] || undefined}
    >
      {layers.map(({ layer, scene }) => (
        <Coat
          key={layer}
          layer={layer}
          scene={scene}
          wanted={layer === NONE || (values ? layer === VALUES : layer !== VALUES && (visited || layer === active))}
          urgent={layer === (values ? VALUES : active)}
          on={layer === shown && drawn[shown] !== undefined}
          onDrawn={onDrawn}
        />
      ))}
      {colors.map(({ hex }, i) => {
        const color = hex.toUpperCase();
        const look = () => onActive(() => i);
        const leave = () => onActive((now) => (now === i ? NONE : now));
        return (
          <button
            // 看颜色时每种都不同，但不靠色值认：换成灰以后可能撞在一起
            key={i}
            type="button"
            aria-label={t("hero.copyColor", { color })}
            style={
              { left: percent(hits[i]), width: percent(hits[i + 1] - hits[i]), "--own": own[i].hex } as CSSProperties
            }
            onPointerEnter={look}
            onPointerLeave={leave}
            onFocus={look}
            onBlur={leave}
            onClick={() => onCopy(color)}
          />
        );
      })}
      {colors.length > 0 && <Ruler colors={colors} active={active} />}
    </div>
  );
  // 颜色还没读到、宽度还没量好时先占着这点高度，下面的标签不跳。
  const row = below && (colors.length > 0 && width > 0 ? below(hits) : null);
  return (
    <>
      {stroke}
      {below && (row ?? <div className="find-row" />)}
    </>
  );
}

/**
 * 明度尺：左黑右白十格，每种颜色按自己的明度落一个原来颜色的圆点，占比大的点大些。
 * 一直挂着，看明度时才淡入；叠在色卡下面的留白里，不占高度。
 */
function Ruler({ colors, active }: { colors: PaletteColor[]; active: number }) {
  return (
    <div className="insp-ruler" aria-hidden="true" data-look={active !== NONE || undefined}>
      {colors.map(({ hex, share }, i) => (
        <i
          key={i}
          data-on={i === active || undefined}
          style={
            {
              left: `${lightness(hex)}%`,
              "--own": hex,
              "--dot": `${Math.round(7 + 8 * Math.sqrt(share))}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

type CoatProps = {
  layer: number;
  scene: Scene;
  wanted: boolean;
  urgent: boolean;
  on: boolean;
  onDrawn: (layer: number, scene: Scene, ok: boolean) => void;
};

/** 一幅一张画布。新的一幅画好之前，画布上留着旧的。 */
function Coat({ layer, scene, wanted, urgent, on, onDrawn }: CoatProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (!wanted) return;
    return orderStroke(scene, urgent, (bitmap) => {
      const el = canvas.current!;
      if (bitmap) {
        el.width = bitmap.width;
        el.height = bitmap.height;
        el.getContext("2d")!.drawImage(bitmap, 0, 0);
      }
      onDrawn(layer, scene, bitmap !== null);
    });
  }, [layer, scene, wanted, urgent, onDrawn]);
  return <canvas ref={canvas} data-on={on || undefined} aria-hidden="true" />;
}
