/** 墙上还能接收焦点的格子：藏起来的图集原格与 inert 的墙都不算。 */
function activeWallCards(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("[data-wall-item]")].filter(
    (card) => card.closest("[data-away], [inert]") === null,
  );
}

/**
 * 把焦点还给墙上当前格。详情面板这类不搬动焦点的浮层收起时调用；
 * 没有当前格时是否退到第一格由调用方决定（图片页退到打开面板的按钮，订阅页没有这样的按钮）。
 */
export function focusWallCard(
  root: ParentNode | null,
  { fallbackFirst = false, cardId }: { fallbackFirst?: boolean; cardId?: string } = {},
) {
  if (!root) return false;
  const cards = activeWallCards(root);
  const target =
    cardId === undefined
      ? (cards.find((card) => card.getAttribute("aria-selected") === "true") ?? (fallbackFirst ? cards[0] : undefined))
      : cards.find((card) => card.dataset.wallItem === cardId);
  target?.focus({ preventScroll: true });
  return target !== undefined;
}
