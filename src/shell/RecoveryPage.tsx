import type { ComponentProps } from "react";
import { type RecoveryAction, RecoveryNotice } from "../ui/Recovery";
import { PageFrame, PageTopbar } from "../ui/PageFrame";
import { recoveryText } from "../ui/recoveryText";
import { WinCtrls } from "../ui/WinCtrls";
import { SheetDesk } from "./WindowSheets";

const reload = (): RecoveryAction => ({
  label: recoveryText("renderReload"),
  onClick: () => window.location.reload(),
});

function Page({
  title,
  actions,
  frame,
}: ComponentProps<typeof RecoveryNotice> & Pick<ComponentProps<typeof SheetDesk>, "frame">) {
  return (
    <SheetDesk frame={frame}>
      <main className="app-main">
        <PageFrame>
          <PageTopbar className="topbar">
            <WinCtrls divider={false} />
          </PageTopbar>
          <RecoveryNotice title={title} actions={actions} />
        </PageFrame>
      </main>
    </SheetDesk>
  );
}

/**
 * 主窗口里一页没能显示：和图片页铺在同一块桌面上，顶栏留着窗口按钮与拖动区（主窗口没有系统标题栏）。
 * `frame` 与原来那一页相同，页面藏起或换页时跟着走。`onShowAll`：正按筛选浏览，筛选本身可能就是出错的原因。
 */
export function RecoveryPage({
  retry,
  onShowAll,
  frame,
}: {
  retry: () => void;
  onShowAll?: () => void;
  frame?: ComponentProps<typeof SheetDesk>["frame"];
}) {
  return (
    <Page
      frame={frame}
      title={recoveryText("renderPage")}
      actions={[
        { label: recoveryText("renderRetry"), onClick: retry },
        onShowAll ? { label: recoveryText("renderShowAll"), onClick: onShowAll } : reload(),
      ]}
    />
  );
}

/** 主窗口整个没能显示：没有图标轨，只剩这一张纸。 */
export function RecoveryWindow({ retry }: { retry: () => void }) {
  return (
    <div className="app app-shell is-recovery">
      <div className="app-column">
        <Page
          title={recoveryText("renderWindow")}
          actions={[reload(), { label: recoveryText("renderRetry"), onClick: retry }]}
        />
      </div>
    </div>
  );
}
