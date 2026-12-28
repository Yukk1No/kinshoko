import { brush } from "./brush";
import { crayon } from "./crayon";
import { knife } from "./knife";
import { marker } from "./marker";
import { reseed } from "./pigment";
import type { Medium, Scene } from "./scene";
import { watercolor } from "./watercolor";
import { woodblock } from "./woodblock";

type Draw = (scene: Scene, out: Uint8ClampedArray) => void;
const DRAW: Record<Medium, Draw> = { watercolor, knife, brush, crayon, marker, woodblock };

/** 位图的宽高（设备像素）。 */
export const sizeOf = ({ width, height, scale }: Scene) => ({
  width: Math.round(width * scale),
  height: Math.round(height * scale),
});

/** 把一幅画进 `out`（RGBA，宽高见 `sizeOf`）。一幅要几十毫秒，只在后台线程里调用。 */
export function render(scene: Scene, out: Uint8ClampedArray) {
  reseed(scene.seed);
  DRAW[scene.medium](scene, out);
}
