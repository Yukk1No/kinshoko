import type { ReactNode } from "react";
import { ChevronRight } from "kubai-icons-react/line";

/**
 * 少用的内容收在一行开关后面（“详情”“进阶选项”）。用原生 details / summary，键盘与读屏照浏览器的来；
 * 样子是 `.k-more`（settings.css）：行首细箭头，展开时转 90 度。
 * `className` 只给展开的内容定字号与排版，不改开关的样子。
 */
export function Disclosure({
  label,
  className,
  children,
}: {
  label: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details className={className ? `k-more ${className}` : "k-more"}>
      <summary>
        <ChevronRight size={12} strokeWidth={2} trigger="none" aria-hidden="true" />
        <span className="k-label">{label}</span>
      </summary>
      {children}
    </details>
  );
}
