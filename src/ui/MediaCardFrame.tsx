import type { HTMLAttributes, ReactNode } from "react";
import type { MediaCardCorners } from "./CardMarks";
import { CornerSlots } from "./CardMarks";

const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

/**
 * 媒体卡片骨架（#743）：只承担卡片底材、悬停/选中/焦点描边与四角槽位。
 * 它不管卡片在墙里的绝对定位，也不解析媒体内容；四角各管一件事，见 `CardMarks.tsx`。
 * `surface="sheet"`：卡片摆在纸（`--surface`）上而不是图片墙上，选中环与卡片之间的缝透出纸色。
 */
export function MediaCardFrame({
  selected = false,
  stacked = false,
  surface = "wall",
  layers,
  corners,
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  selected?: boolean;
  /** 多页/叠纸卡片：内容层悬停微抬，`layers` 放露出的纸边。 */
  stacked?: boolean;
  layers?: ReactNode;
  /** 卡片底下是什么：图片墙（默认）或侧栏的纸。 */
  surface?: "wall" | "sheet";
  corners?: MediaCardCorners;
}) {
  return (
    <div
      {...props}
      className={classes("k-media-card", stacked && "is-stack", className)}
      data-selected={selected || undefined}
      data-surface={surface === "sheet" ? "sheet" : undefined}
    >
      {stacked && layers}
      <div className="k-media-card-content">
        {children}
        {corners && <CornerSlots corners={corners} />}
      </div>
    </div>
  );
}
