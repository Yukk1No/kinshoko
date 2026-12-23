import type { ReactNode } from "react";
import { WarnIcon } from "./WarnIcon";

/** 按下主按钮前要知道的一件事（例如导出会带上安全模式隐藏的图片）：一条柔和的琥珀底，单独成行，一屏至多一条。 */
export function RiskNote({ children }: { children: ReactNode }) {
  return (
    <p className="k-risk-note">
      <WarnIcon />
      <span>{children}</span>
    </p>
  );
}
