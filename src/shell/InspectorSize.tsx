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

/** 名字下面紧贴的画幅与色卡块：自带紧贴头部的排版，调用方不需手写 `.insp-look`。 */
export function InspectorLook({ busy = false, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <div className="insp-look" aria-busy={busy || undefined} inert={busy || undefined}>
      {children}
    </div>
  );
}

/**
 * 名字下面的尺寸一行：画幅小框、宽 × 高、最接近的比例；`children` 接在后面。图库的图与订阅作品共用。
 * 宽高缺失但有 `children`（如托盘非第一页页数）时只渲染 `children`；两者皆无时不渲染。
 * `estimated`：只量过预览图，比例可信、像素数不是原图的，不写宽 × 高。
 */
export function InspectorSize({
  width,
  height,
  estimated = false,
  children,
}: {
  width?: number;
  height?: number;
  estimated?: boolean;
  children?: ReactNode;
}) {
  const sized = Boolean(width && height && width > 0 && height > 0);
  if (!sized && !children) return null;
  if (!sized) return <div className="insp-size">{children}</div>;
  const w = width as number;
  const h = height as number;
  const longest = Math.max(w, h);
  return (
    <div className="insp-size" data-long={(!estimated && longest >= 10_000) || undefined}>
      <span
        className="insp-frame"
        aria-hidden="true"
        style={{ width: (w / longest) * FRAME, height: (h / longest) * FRAME }}
      />
      {!estimated && (
        <span className="insp-dims">
          {w} × {h}
        </span>
      )}
      <span className="insp-ratio">{ratioName(w, h)}</span>
      {children}
    </div>
  );
}
