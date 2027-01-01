// 教程里的那张画：做成一件，就往下画一点。线稿、明暗、铺色、完成四层叠着，只改各层的深浅。
import { useWorld } from "../world/store";

const LAYERS = ["1-line", "2-value", "3-color", "painting"] as const;
/** 做成 0 到 5 件时，明暗、铺色、完成三层各有多深。 */
const DEPTH: [number, number, number][] = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 0.62, 0],
  [1, 1, 0.35],
  [1, 1, 0.78],
  [1, 1, 1],
];
export function usePaintStage() {
  const { guide } = useWorld();
  return guide.status === "on" && (guide.finale || (guide.ending && !guide.solo)) ? 5 : guide.done.length;
}
export function Painting({ stage, className }: { stage: number; className?: string }) {
  const depth = DEPTH[Math.min(5, Math.max(0, stage))];
  return (
    <span className={className ? `g-art ${className}` : "g-art"} data-stage={stage} aria-hidden="true">
      <i style={{ maskImage: `url(./art/${LAYERS[0]}.webp)`, ...(stage < 0 && { opacity: 0 }) }} />
      {LAYERS.slice(1).map((name, index) => (
        <img key={name} src={`./art/${name}.webp`} alt="" draggable={false} style={{ opacity: depth[index] }} />
      ))}
    </span>
  );
}
