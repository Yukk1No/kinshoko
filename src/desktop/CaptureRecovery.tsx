import { useEffect, useState } from "react";
import { cancelCapture, captureReady, frozenScreen } from "../ipc";
import { logFailure } from "../runLog";
import { RecoveryDialog } from "../ui/Recovery";

/** 进行中的这次框选；没有时为 null。 */
const currentToken = async () => (await frozenScreen())?.image.slice("screen/".length) ?? null;

/** 结束这一次框选，由原生端隐藏窗口。 */
async function leaveCapture() {
  const token = await currentToken();
  if (token) await cancelCapture(token);
}

/** 冻结的屏幕还没画出来就出错时，原生端还藏着窗口：请它显示，不然按了截图键什么也看不到。已经显示时没有变化。 */
async function showWindow() {
  const token = await currentToken();
  if (token) await captureReady(token);
}

/**
 * 框选界面没能显示：窗口置顶、盖着整台显示器，所以必须能离开。Esc、点遮罩、× 都取消这次框选；
 * 取消成功之后才重新挂载框选界面，等下一次。取消失败时这次框选还在，重新挂载只会再出一次错，所以留在这里，可以再取消。
 */
export function CaptureRecovery({ retry }: { retry: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => void showWindow().catch((e) => logFailure("showCapture", e)), []);
  const leave = () => {
    if (leaving) return;
    setLeaving(true);
    leaveCapture().then(retry, (e) => {
      logFailure("leaveCapture", e);
      setLeaving(false);
    });
  };
  return <RecoveryDialog open retry={retry} busy={leaving} onClose={leave} />;
}
