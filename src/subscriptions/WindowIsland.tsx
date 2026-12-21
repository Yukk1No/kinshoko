import type { ReactNode, Ref } from "react";
import { WinCtrls } from "../ui/WinCtrls";

/** 订阅页共用的右上角。登录前没有详情开关，查看器打开时把窗口按钮让给它。 */
export function WindowIsland({
  ref,
  viewerOpen = false,
  children,
}: {
  ref?: Ref<HTMLDivElement>;
  viewerOpen?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      ref={ref}
      className="pw-top-island pw-corner-island"
      data-away={viewerOpen || undefined}
      aria-hidden={viewerOpen || undefined}
      inert={viewerOpen}
    >
      {children}
      {!viewerOpen && <WinCtrls divider={!!children} />}
    </div>
  );
}
