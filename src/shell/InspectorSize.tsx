import type { ReactNode } from "react";

const RATIOS = [
  [1, 1],
  [5, 4],
  [4, 3],
  [3, 2],
  [16, 9],
  [2, 1],
  [3, 1],
];

/** 最接近的常见比例：2480 × 3508 写 2:3。 */
export function ratioName(width: number, height: number): string {
  const ratio = Math.log(Math.max(width, height) / Math.min(width, height));
  const off = ([long, short]: number[]) => Math.abs(Math.log(long / short) - ratio);
  const [long, short] = RATIOS.reduce((best, one) => (off(one) < off(best) ? one : best));
  return width >= height ? `${long}:${short}` : `${short}:${long}`;
}

/** 画幅小框最长的一边。 */
const FRAME = 12;

/**
 * 名字下面的尺寸一行：画幅小框、宽 × 高、最接近的比例；`children` 接在后面。图库的图与订阅作品共用。
 * `estimated`：只量过预览图，比例可信、像素数不是原图的，不写宽 × 高。
 */
export function InspectorSize({
  width,
  height,
  estimated = false,
  children,
}: {
  width: number;
  height: number;
  estimated?: boolean;
  children?: ReactNode;
}) {
  const longest = Math.max(width, height);
  return (
    <div className="insp-size" data-long={(!estimated && longest >= 10_000) || undefined}>
      <span
        className="insp-frame"
        aria-hidden="true"
        style={{ width: (width / longest) * FRAME, height: (height / longest) * FRAME }}
      />
      {!estimated && (
        <span className="insp-dims">
          {width} × {height}
        </span>
      )}
      <span className="insp-ratio">{ratioName(width, height)}</span>
      {children}
    </div>
  );
}
