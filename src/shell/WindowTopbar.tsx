import type { ComponentProps, ReactNode } from "react";
import { PageTopbar } from "../ui/PageFrame";
import { WinCtrls } from "../ui/WinCtrls";

/** 搜索与纸签保留为顶栏的直接子项。详情栏接管窗口按钮时，工具区仍留在右端。 */
export function WindowTopbar({
  children,
  tools,
  controls = true,
  divider = true,
  ...props
}: Omit<ComponentProps<typeof PageTopbar>, "className"> & {
  tools?: ReactNode;
  controls?: boolean;
  divider?: boolean;
}) {
  return (
    <PageTopbar {...props} className="topbar">
      {children}
      <div className="topbar-tools" data-tauri-drag-region>
        {tools}
        {controls && <WinCtrls divider={divider} />}
      </div>
    </PageTopbar>
  );
}
