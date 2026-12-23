import { useEffect, useEffectEvent } from "react";
import { type KeymapAction, keymapRegistry } from "./registry";

/**
 * 在窗口层接入一组页面内快捷键。命中注册表时统一 `preventDefault`，再交给调用方；
 * `when` 在按键命中后现查，适合“对话框或菜单开着时不响应”这类瞬态条件。
 */
export function usePageKeymap<Action extends KeymapAction>(
  actions: readonly Action[],
  onAction: (action: Action, event: KeyboardEvent) => void,
  { disabled = false, when }: { disabled?: boolean; when?: () => boolean } = {},
) {
  const runAction = useEffectEvent(onAction);
  const allowed = useEffectEvent(() => when?.() !== false);
  useEffect(() => {
    if (disabled) return;
    const onKey = (event: KeyboardEvent) => {
      // 先认键再问条件：`when` 多半要在整页里找浮层，打字时每个键都找一遍会拖慢输入。
      const action = actions.find((candidate) => keymapRegistry.matches(candidate, event));
      if (!action || !allowed()) return;
      event.preventDefault();
      runAction(action, event);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [disabled, actions]);
}
