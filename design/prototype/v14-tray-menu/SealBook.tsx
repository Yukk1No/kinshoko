import { useEffect, useRef } from "react";
import { OPEN_MS, SEAL_MS, clamp, sealBookSVG } from "../../../src/shell/sealbook";

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 封印书的图形与演出原样取自 src/shell/sealbook.ts（品牌不变项）；这里只按进度播放，同 src/shell/SealBookToggle.tsx。 */
export function SealBookIcon({ sealed }: { sealed: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const now = useRef(sealed ? 0 : 1);
  useEffect(() => {
    const from = now.current;
    const target = sealed ? 0 : 1;
    const draw = (p: number) => {
      now.current = p;
      if (svg.current) svg.current.innerHTML = sealBookSVG(p);
    };
    if (from === target || still()) {
      draw(target);
      return;
    }
    const ms = (sealed ? SEAL_MS : OPEN_MS) * Math.abs(target - from);
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(time) {
      const t = clamp((time - start) / ms);
      draw(from + (target - from) * t);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [sealed]);
  return <svg ref={svg} width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false" />;
}
