import { cancelCapture, frozenScreen } from "../ipc";
import { logFailure } from "../runLog";
import { RecoveryDialog } from "../ui/Recovery";

/** 结束这一次框选，由原生端隐藏窗口。 */
async function leaveCapture() {
  const screen = await frozenScreen();
  if (screen) await cancelCapture(screen.image.slice("screen/".length));
}

/**
 * 框选界面没能显示：窗口置顶、盖着整台显示器，所以必须能离开。Esc、点遮罩、× 都取消这次框选；
 * 取消之后再重新挂载框选界面，等下一次。
 */
export function CaptureRecovery({ retry }: { retry: () => void }) {
  return (
    <RecoveryDialog
      open
      retry={retry}
      onClose={() =>
        void leaveCapture()
          .catch((e) => logFailure("leaveCapture", e))
          .finally(retry)
      }
    />
  );
}
