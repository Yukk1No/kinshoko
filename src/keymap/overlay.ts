/**
 * 页面内快捷键用的“浮层开着”判断：任何对话框、提醒对话框或菜单开着都算，行内浮层
 * （查找框的相近标签、别名编辑）也算。比 `ui/modal.ts` 的 `modalOpen` 宽，那边有意不算行内浮层；
 * 这里沿用 #744 迁移前各处的口径（#839 D-K3），要改口径另开一张单子。
 */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"]';

export function overlayOpen(root: ParentNode = document): boolean {
  return root.querySelector(OVERLAY) !== null;
}

/** 给 `usePageKeymap` 的 `when`：没有浮层开着时才响应。按键时现查。 */
export const noOverlayOpen = () => !overlayOpen();

/** 菜单或对话框刚打开、焦点还没移走时，底下的控件要让出 Esc。包含控件的浮层不挡它。 */
export function coveredByOverlay(control: Element): boolean {
  // Base UI 的轻提示也用 role="dialog"，它不接管底下控件的按键，错误提示还可能一直留在屏幕上。
  return Array.from(control.ownerDocument.querySelectorAll(OVERLAY)).some(
    (overlay) => !overlay.contains(control) && !overlay.closest('.k-toast, [hidden], [inert], [aria-hidden="true"]'),
  );
}
