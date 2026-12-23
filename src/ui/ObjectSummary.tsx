import type { ReactNode } from "react";
import { WarnIcon } from "./WarnIcon";

/**
 * 对象摘要块（design/ui-system/layout-rules.md“短事实成块”）：对话框在处理的那样东西（标签、图库、一批文件），
 * 一块底色里放图标、名称、一行事实（张数、体积、用在几个图库），需要时再一行警告。警告跟着它说的东西，放进块里。
 * 要提醒的风险不放进来，另用 `RiskNote`。`children` 放在事实下面，给“来自哪里”这类可展开的补充。
 */
export function ObjectSummary({
  icon,
  thumbs,
  compact = false,
  title,
  facts,
  warning,
  children,
}: {
  icon?: ReactNode;
  /** 真实缩略图的地址，最多叠三张；有图时不画图标。 */
  thumbs?: string[];
  /** 对象头：不垫底色，直接写在对话框的纸底上（保存、收藏、导入）。 */
  compact?: boolean;
  title: ReactNode;
  facts?: ReactNode;
  warning?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={`k-object-summary${compact ? " is-compact" : ""}`}>
      {thumbs?.length ? (
        <span className="k-object-stack" aria-hidden="true">
          {thumbs
            .slice(0, 3)
            .reverse()
            .map((src) => (
              <img key={src} src={src} alt="" draggable={false} />
            ))}
        </span>
      ) : (
        icon && (
          <span className="k-object-summary-icon" aria-hidden="true">
            {icon}
          </span>
        )
      )}
      <div className="k-object-summary-text">
        <div className="k-object-summary-title">{title}</div>
        {facts && <div className="k-list-desc">{facts}</div>}
        {children}
        {warning && (
          <p className="k-list-desc is-warn">
            <WarnIcon />
            {warning}
          </p>
        )}
      </div>
    </div>
  );
}
