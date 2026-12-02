import { Check } from "kubai-icons-react/line";
import type { MouseEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";

// 订阅墙卡片角上的东西（#955）：左下的图库角标，与叠在卡片角上的按钮（心形、收图箭头、托盘页的“只收这一页”）。

/**
 * 左下的图库角标：正在收时写“正在收”；收齐了是一个圆形的勾，悬停时写收进了哪个库；收了几页是“✓ 已收页 / 总页”。
 * 角标在卡片（选项）里面，不能聚焦；读屏从卡片的名字与详情面板读状态。
 */
export function CollectedBadge({
  busy,
  collected,
  total,
  all,
  libraries,
}: {
  busy: boolean;
  collected: number;
  total: number;
  all: boolean;
  libraries?: readonly string[];
}) {
  const { t } = useTranslation("subscriptions");
  if (busy) return <span className="pw-collected">{t("browse.collecting")}</span>;
  if (all) {
    const where = libraries?.length
      ? t("browse.collectedIn", { libraries: libraries.join(t("browse.libraryJoin")) })
      : t("browse.collectedInLibrary");
    return (
      <Tip label={where} side="top">
        <span className="pw-collected is-all" role="img" aria-label={t("browse.collected")}>
          <Check size={12} strokeWidth={2.5} trigger="none" />
        </span>
      </Tip>
    );
  }
  if (collected <= 0) return null;
  return (
    <span className="pw-collected">
      <Check size={12} strokeWidth={2.5} trigger="none" />
      {collected}/{total}
    </span>
  );
}

/**
 * 叠在卡片右下角的按钮：卡片的兄弟元素（选项里不放可聚焦的子元素），只给指针用，不进 Tab 顺序；键盘走右键菜单与详情面板。
 * `at` 是卡片右下角往里 8 px 的那一点，按钮的右下角对着它（收图箭头再往左让出一个心形，见 pixiv-card.css）。
 */
export function CornerButton({
  className,
  control,
  tip,
  label,
  at,
  disabled = false,
  onClick,
  children,
}: {
  className: string;
  /** 这一格的 id（`data-wall-control`）：点它不算点到墙的空白处，也不关托盘。 */
  control: string | undefined;
  tip: string;
  label: string;
  at: { left: number; top: number };
  disabled?: boolean;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <Tip label={tip} side="top" focus={false}>
      <button
        type="button"
        className={`pw-corner ${className}`}
        data-kubai-trigger
        data-wall-control={control}
        tabIndex={-1}
        aria-label={label}
        disabled={disabled}
        style={at}
        onClick={(e) => {
          e.stopPropagation();
          onClick(e);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {children}
      </button>
    </Tip>
  );
}

/** 按钮前面的那张卡片：中间可能隔着张数按钮与别的角上按钮。收好的图从它飞出去。 */
export function cardBefore(button: Element): Element | null {
  let node = button.previousElementSibling;
  while (node && !node.classList.contains("pw-card")) node = node.previousElementSibling;
  return node;
}
