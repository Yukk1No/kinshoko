// 图片四角的标记：图片墙、订阅墙、截图侧栏与回收站共用一种纸面材质和同一套分工（样式在 card-marks.css）。
// 左上是数量，左下是归属（所在图库、收了几页、钉住），右上是选择，右下是动作。勾只表示选中。
import type { ComponentPropsWithRef, ReactNode } from "react";
import { Check, Circle } from "kubai-icons-react/line";

export type MediaCardCorner = "topStart" | "topEnd" | "bottomStart" | "bottomEnd";
export type MediaCardCorners = Partial<Record<MediaCardCorner, ReactNode>>;

/** 槽位与共用墙认的角名（`data-wall-badge`）：格子换位、改宽时，角上的东西跟着自己那个角走。 */
const SLOTS = {
  topStart: "top-start",
  topEnd: "top-end",
  bottomStart: "bottom-start",
  bottomEnd: "bottom-end",
} as const;

/** 四角槽位，只渲染有内容的角。 */
export function CornerSlots({ corners, badges = false }: { corners: MediaCardCorners; badges?: boolean }) {
  return (Object.keys(SLOTS) as MediaCardCorner[]).map(
    (corner) =>
      corners[corner] && (
        <div
          key={corner}
          className={`k-media-corner is-${corner}`}
          data-wall-badge={badges ? SLOTS[corner] : undefined}
        >
          {corners[corner]}
        </div>
      ),
  );
}

/**
 * 共用墙上叠在一张卡片上的标记层：紧跟在卡片后面的兄弟元素，和封面一样大。卡片是选项，里面不放可聚焦的子元素，
 * 所以能点的标记都在这一层；层本身不接指针，点空处仍点到卡片。它也是尺寸容器：封面小到放不下时标记依次让位。
 */
export function CardMarks({
  left,
  top,
  width,
  height,
  inset = 0,
  corners,
}: {
  left: number;
  top: number;
  width: number;
  height: number;
  /** 叠成一摞时四周留出的纸边：标记贴着封面，不贴格子。 */
  inset?: number;
  corners: MediaCardCorners;
}) {
  return (
    <div
      className="k-marks"
      style={{
        left: `${left + inset}px`,
        top: `${top + inset}px`,
        width: `${width - inset * 2}px`,
        height: `${height - inset * 2}px`,
      }}
    >
      <CornerSlots corners={corners} badges />
    </div>
  );
}

const CHECK_ICON = <Check size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />;
const EMPTY_ICON = <Circle size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />;

/**
 * 右上的勾：点它增减选择，不打开图。悬停、多选或已选中时出现。只给指针用，不进 Tab 顺序：
 * 键盘在卡片上按 Space 选中。
 */
export function CardCheck({
  id,
  checked,
  label,
  onToggle,
  ...props
}: {
  /** 这一格的 id（`data-wall-control`）：点它不算点到墙的空白处。 */
  id: string | undefined;
  checked: boolean;
  label: string;
  onToggle: () => void;
} & Omit<ComponentPropsWithRef<"button">, "id" | "children">) {
  // `Tip` 把它当触发器时，传进来的属性与 ref 落到按钮上。
  return (
    <button
      {...props}
      type="button"
      role="checkbox"
      className="k-mark is-check card-check"
      data-wall-control={id}
      data-kubai-trigger=""
      aria-checked={checked}
      aria-label={label}
      tabIndex={-1}
      onClick={(e) => {
        props.onClick?.(e);
        e.stopPropagation();
        onToggle();
      }}
      onKeyDown={(e) => {
        props.onKeyDown?.(e);
        if (e.key === "Enter" || e.key === " ") e.stopPropagation();
      }}
    >
      {checked ? CHECK_ICON : EMPTY_ICON}
    </button>
  );
}
