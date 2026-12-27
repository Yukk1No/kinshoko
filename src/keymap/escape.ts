import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { coveredByOverlay } from "./overlay";
import { isImeComposing } from "./KeymapRegistry";

/**
 * “Esc 收起浮层或行内编辑”的共用守卫（#839 D-K1）。它不进快捷键声明表，设置页也不列。
 *
 * 传入控件时先让挡在控件上方的浮层处理，焦点可能还没移到浮层里。
 * 落到这一层的 Esc 一律停止冒泡：外层的对话框、页面快捷键都收不到，Esc 一次只收起一层。
 * 只有这一种情况返回 true，并阻止默认行为，调用方随后收起：
 * - 不是输入法选字时的 Esc（选字时的 Esc 属于输入法）；
 * - 里层还没处理过这次 Esc（`defaultPrevented` 为 false）。
 */
export function escapeKey(event: ReactKeyboardEvent | KeyboardEvent, control?: Element): boolean {
  if (event.key !== "Escape") return false;
  if (control && coveredByOverlay(control)) return false;
  event.stopPropagation();
  if (event.defaultPrevented) return false;
  if (isImeComposing("nativeEvent" in event ? event.nativeEvent : event)) return false;
  event.preventDefault();
  return true;
}
