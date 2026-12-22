import type { ReactNode } from "react";
import { ChevronRight } from "kubai-icons-react/line";

/**
 * 少用的内容收在一行开关后面（“详情”“进阶选项”）。用原生 details / summary，键盘与读屏照浏览器的来；
 * 样子是 `.k-more`（settings.css）：行首细箭头，展开时转 90 度。
 */
export function Disclosure({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <details className="k-more">
      <summary data-kubai-trigger>
        <ChevronRight size={12} strokeWidth={2} trigger="parent" aria-hidden="true" />
        <span className="k-label">{label}</span>
      </summary>
      {children}
    </details>
  );
}
