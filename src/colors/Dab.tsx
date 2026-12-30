import { useLayoutEffect, useRef, useState } from "react";
import { useDevicePixelRatio } from "../ui/devicePixelRatio";
import { useNight } from "../ui/nightTheme";
import { paperOf } from "./paper";
import { canvasOf } from "./pixels";
import { BLEED, dab, washScale } from "./wash";

/** 一小块手涂的颜料。不写宽度时占满所在的格子。只是样子，名字由旁边的文字说。 */
export function Dab({
  hex,
  width,
  height,
  r,
  rough,
  className = "",
}: {
  hex: string;
  width?: number;
  height: number;
  r?: number;
  rough?: number;
  className?: string;
}) {
  const box = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const night = useNight();
  const scale = washScale(useDevicePixelRatio());
  const [measured, setMeasured] = useState(0);
  const w = width ?? measured;

  useLayoutEffect(() => {
    const el = box.current;
    if (width !== undefined || !el) return;
    const measure = () => setMeasured(Math.round(el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width]);

  // 每次提交都核对：纸色跟着所在的底走，换到另一只托盘里时没有别的信号。画过的同一块直接取回。
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !box.current || w === 0) return;
    const c = el.getContext("2d");
    if (!c) return;
    const image = dab(hex, w, height, { night, paper: paperOf(box.current), scale }, { rough, r });
    if (el.dataset.image === String(image.id)) return;
    el.dataset.image = String(image.id);
    el.width = image.width;
    el.height = image.height;
    el.style.width = `${w + BLEED * 2}px`;
    el.style.height = `${height + BLEED * 2}px`;
    c.drawImage(canvasOf(image), 0, 0);
  });

  return (
    <i ref={box} className={`dab ${className}`} style={{ width, height }} aria-hidden="true">
      <canvas ref={canvas} />
    </i>
  );
}
