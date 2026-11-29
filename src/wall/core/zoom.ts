// Ctrl+wheel density zoom stepping (#111).

export const DENSITY_MIN = 140;
export const DENSITY_MAX = 420;
export const ZOOM_COMMIT_MS = 220;

/** Step density by `notches` (each notch multiplies/divides by 1.1 rounded to 10, clamped to 140-420). */
export function zoomDensity(value: number, notches: number): number {
  let v = value;
  for (let i = 0; i < Math.abs(notches); i++) {
    const next = notches > 0 ? v * 1.1 : v / 1.1;
    v = Math.min(DENSITY_MAX, Math.max(DENSITY_MIN, Math.round(next / 10) * 10));
  }
  return v;
}

const LINE_PX = 33;
const NOTCH_PX = 50;

/** Convert wheel events into discrete notches (positive = zoom in). */
export function createNotchCounter() {
  let acc = 0;
  return (e: { deltaY: number; deltaMode: number }): number => {
    const px = e.deltaMode === 0 ? e.deltaY : e.deltaMode === 1 ? e.deltaY * LINE_PX : Math.sign(e.deltaY) * NOTCH_PX;
    if (px === 0) return 0;
    if (Math.sign(px) !== Math.sign(acc)) acc = 0;
    acc += px;
    if (Math.abs(acc) < NOTCH_PX) return 0;
    const notches = -Math.sign(acc);
    acc = 0;
    return notches;
  };
}
