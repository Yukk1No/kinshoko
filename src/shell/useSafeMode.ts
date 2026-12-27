import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { i18n } from "../i18n";
import { setSafeMode } from "../ipc";
import { errorText } from "../ipc/commandError";
import { usePageKeymap } from "../keymap/usePageKeymap";
import { acceptSafeMode, beginSafeModeWrite, SAFE_MODE_KEY, safeModeMirror } from "../state/settings";
import { useSafeModeSetting } from "./useShellSettings";
import { useToast } from "../ui/Toast";
import { INITIAL_SAFE_LENS, needsRecheck, reduceSafeLens, type SafeLensAction } from "./safeLens";
import { safeTiming } from "./safeTiming";

const SAFE_MODE_SHORTCUT = ["main.safeMode"] as const;

/** 主窗口的安全模式状态与切换（#60、#183），原样从 App.tsx 移出。 */
export function useSafeMode() {
  const toast = useToast();
  /**
   * 安全模式。读到设置之前按开启处理，不会先露出被封印的图。`safe` 是开关上显示的状态；
   * 查询资料库用 `lensSafe`：关闭时等后端确认才放开（#183，见 safeLens）。
   */
  const [safeState, setSafeState] = useState(INITIAL_SAFE_LENS);
  const safeStateRef = useRef(safeState);
  const applySafe = useCallback((action: SafeLensAction) => {
    safeStateRef.current = reduceSafeLens(safeStateRef.current, action);
    setSafeState(safeStateRef.current);
  }, []);
  const { shown: safe, lens: lensSafe } = safeState;
  /** 画师点过几次开关（见 safeIntent）。 */
  const [safeToggles, setSafeToggles] = useState(0);
  const setting = useSafeModeSetting();
  const { value, error } = setting;
  // 在这次渲染里就切换视角，避免子组件先按旧视角订阅一次。刷新标志变化不算新交付。
  const [seen, setSeen] = useState<typeof setting | null>(null);
  if (value !== seen?.value || error !== seen?.error) {
    setSeen(setting);
    // 镜像在重读失败时保留旧值，不能据此放开。
    setSafeState(reduceSafeLens(safeState, { kind: "external", on: error !== null || value?.on !== false }));
  }
  useLayoutEffect(() => {
    safeStateRef.current = safeState;
  }, [safeState]);

  const toggleSafe = useCallback(() => {
    // 不等后端：这一帧就开始遮蔽（或打开封印书）。
    const before = beginSafeModeWrite();
    applySafe({ kind: "toggle" });
    setSafeToggles((n) => n + 1);
    const next = safeStateRef.current.shown;
    safeTiming.toggled(next);
    setSafeMode(next).then(
      (on) => {
        safeTiming.mark("backend-confirmed");
        const current = safeModeMirror.snapshot(SAFE_MODE_KEY).value;
        // 写入期间若已收到相反的推送，不能用迟到的确认放开视角。
        const conflict = current !== before && current?.on !== on;
        applySafe(conflict ? { kind: "failed" } : { kind: "settled", on });
        if (safeStateRef.current.pending !== 0) return;
        if (conflict || needsRecheck(safeStateRef.current, on)) safeModeMirror.invalidate();
        else acceptSafeMode(on, current === before);
      },
      (e) => {
        applySafe({ kind: "failed" });
        toast.error(i18n.t("shell:safeMode.toggleFailed", { error: errorText(e) }));
        if (safeStateRef.current.pending === 0) safeModeMirror.invalidate();
      },
    );
  }, [toast, applySafe]);

  usePageKeymap(SAFE_MODE_SHORTCUT, toggleSafe);

  return { safe, lensSafe, acceptSafe: acceptSafeMode, toggleSafe, safeToggles };
}
