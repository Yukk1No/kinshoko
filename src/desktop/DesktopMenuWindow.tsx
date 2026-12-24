import { closeDesktopMenu } from "../ipc";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { useDesktopMenu } from "./desktopMirrors";
import { DesktopMenuView } from "./PinMenu";

/**
 * 钉图菜单窗口的内容与它的错误边界。窗口置顶、透明、盖着整台显示器，菜单没画出来时画什么都会挡住桌面：
 * 出错就收起这一次菜单，下一次右键重新来过。
 */
export function DesktopMenuWindow() {
  const generation = useDesktopMenu().value?.open?.generation ?? null;
  return (
    <ErrorBoundary
      surface="desktop-menu"
      resetKey={generation}
      onCatch={() => {
        // 忽略失败：只在这次菜单已经关掉时被拒。
        if (generation !== null) void closeDesktopMenu(generation).catch(() => {});
      }}
      fallback={() => null}
    >
      <DesktopMenuView />
    </ErrorBoundary>
  );
}
