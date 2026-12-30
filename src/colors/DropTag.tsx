import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Dab } from "./Dab";
import { drawAround, type Spot } from "./eyedrop";
import { useColorName } from "./names";

/** 放大的一小块：画上原来的像素，正中一格就是取到的颜色。 */
export function Lens({
  image,
  spot,
  tall = false,
  flipped = false,
}: {
  image: HTMLImageElement;
  spot: Spot;
  tall?: boolean;
  flipped?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { u, v } = spot;
  useLayoutEffect(() => {
    if (canvas.current) drawAround(canvas.current, image, { u, v }, tall);
  }, [image, u, v, tall]);
  return (
    <span className="lens" data-flipped={flipped || undefined} aria-hidden="true">
      <canvas ref={canvas} />
      <i />
    </span>
  );
}

/** 跟着指针的小牌：左边放大的一小块，右边一笔颜料、色号和张数。看图和图片墙上取色用同一张。 */
export function DropTag({
  hex,
  image,
  spot,
  flipped,
  count,
}: {
  hex: string;
  image: HTMLImageElement;
  spot: Spot;
  flipped?: boolean;
  /** 还没数出来时是 null，不写。 */
  count: number | null;
}) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  return (
    <>
      <Lens image={image} spot={spot} flipped={flipped} />
      <div className="live-say">
        <p>
          <Dab hex={hex} width={22} height={14} />
          <b className="drop-hex">{hex.toUpperCase()}</b>
        </p>
        <p>
          <span className="drop-name">{nameOf(hex)}</span>
          {count !== null && (
            <span className="drop-n">{count ? t("dropper.same", { count }) : t("dropper.noSame")}</span>
          )}
        </p>
      </div>
    </>
  );
}
