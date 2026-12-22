import { type ReactNode, useId, useState } from "react";
import { Tip } from "./Tip";

/**
 * 读取或写入失败后的“原因 + 重试”只从这里画（design/ui-system/components.md「原因与重试」），两档：
 * - `inline`：还有别的内容在，只是这一段没成。原因在前、最多两行，小按钮跟在右边；放不下时按钮自己折到下一行左对齐。
 * - `block`：整页或整栏都没读出来。原因居中写全，下面一个标准按钮；占满并居中在所在的区域里。
 *
 * 间距、对齐与折行都归组件，不收 `className`；离边多远由放它的区域的内边距定。整块是 `role="alert"`，外面不再套一层。
 * 两行放不下的原因，鼠标悬停有全文，键盘走到按钮时原处展开；读屏读到的一直是全文。
 */
export function RetryNotice({
  variant,
  lead,
  reason,
  label,
  busy = false,
  onRetry,
}: {
  variant: "inline" | "block";
  /** 原因上面的一行：哪些做成了、哪些没有（“图库已恢复，偏好设置未恢复”）。 */
  lead?: ReactNode;
  reason: string;
  /** 按钮上的字；重做的只是一部分时写明是哪一部分（“重试设置”）。 */
  label: string;
  busy?: boolean;
  onRetry?: () => void;
}) {
  const reasonId = useId();
  const [cut, setCut] = useState(false);
  return (
    <div className={`k-retry is-${variant}`} role="alert">
      {lead && <p className="k-list-desc is-warn k-retry-lead">{lead}</p>}
      <Tip label={cut ? reason : ""} align="start" focus={false}>
        <p
          id={reasonId}
          className="k-error-text k-retry-reason"
          onPointerEnter={(e) => setCut(e.currentTarget.scrollHeight > e.currentTarget.clientHeight)}
        >
          {reason}
        </p>
      </Tip>
      <button
        type="button"
        className={variant === "inline" ? "k-btn is-sm" : "k-btn"}
        aria-describedby={reasonId}
        disabled={busy}
        onClick={onRetry}
      >
        <span className="k-label">{label}</span>
      </button>
    </div>
  );
}
