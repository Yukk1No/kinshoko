import { useEffect, useEffectEvent, useRef, useState } from "react";
import { onSafeModeSetting } from "../ipc";
import { errorText } from "../ipc/commandError";

/**
 * 设置里按安全模式视角做的读写（改显示名、改对应、确认旧名称）：只认最后一次。安全模式切换或卸下后，
 * 还没回来的结果与失败都作废，不会把旧视角的内容写回界面；`onLensChange` 里清掉调用方自己留着的旧视角内容。
 */
export function useLensAction(onLensChange: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  /** 作废还没回来的那次，并清掉忙碌与报错。 */
  const discard = () => {
    generation.current++;
    setBusy(false);
    setError(null);
  };
  const lensChanged = useEffectEvent(() => {
    discard();
    onLensChange();
  });
  useEffect(() => {
    const listening = onSafeModeSetting(() => lensChanged());
    return () => {
      generation.current++;
      // 忽略失败：收尾时取消监听；之后的事件不再处理。
      void listening.then((stop) => stop()).catch(() => {});
    };
  }, []);
  const run = async <T>(action: () => Promise<T>, accept: (result: T) => void) => {
    const request = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (request === generation.current) accept(result);
    } catch (reason) {
      if (request === generation.current) setError(errorText(reason));
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  return { busy, error, setError, run, discard };
}
