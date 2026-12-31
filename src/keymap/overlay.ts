/**
 * 页面内快捷键用的“浮层开着”判断：任何对话框、提醒对话框或菜单开着都算，行内浮层
 * （查找框的相近标签、别名编辑）也算。比 `ui/modal.ts` 的 `modalOpen` 宽，那边有意不算行内浮层；
 * Base UI 的轻提示也用 dialog（错误提示用 alertdialog），但不接管页面按键，常驻提示也不该挡住快捷键。
 */
const OVERLAY = ':is([role="dialog"], [role="alertdialog"]):not(.k-toast), [role="menu"]';

function activeOverlay(overlay: Element): boolean {
  return !overlay.closest('.k-toast, [hidden], [inert], [aria-hidden="true"]');
}

export function overlayOpen(root: ParentNode = document): boolean {
  return Array.from(root.querySelectorAll(OVERLAY)).some(activeOverlay);
}

/** 给 `usePageKeymap` 的 `when`：没有浮层开着时才响应。按键时现查。 */
export const noOverlayOpen = () => !overlayOpen();

/** 菜单或对话框刚打开、焦点还没移走时，底下的控件要让出 Esc。包含控件的浮层不挡它。 */
export function coveredByOverlay(control: Element): boolean {
  return Array.from(control.ownerDocument.querySelectorAll(OVERLAY)).some(
    (overlay) => !overlay.contains(control) && activeOverlay(overlay),
  );
}
