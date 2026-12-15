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

/** 此刻拿着键盘焦点的格子：格子本身，或格子上的按钮（来源、张数、页角的勾）。焦点不在墙上时为 null。 */
export function focusedWallItemId(root: ParentNode | null | undefined): string | null {
  const active = document.activeElement;
  if (!root || !(active instanceof HTMLElement) || !root.contains(active)) return null;
  return active.dataset.wallItem ?? active.dataset.wallControl ?? null;
}

/**
 * 移走一批格子后，每个被移走的格子把焦点交给谁（#181）：同一阅读顺序（墙上格子的先后）里它后面第一个留下的格子；
 * 后面没有了就交给前面最近的那个；全都移走时为 null。只列出 `order` 里被移走的格子。
 */
export function removalSuccessors(
  order: readonly string[],
  stays: (id: string) => boolean,
): Map<string, string | null> {
  const next = new Map<string, string | null>();
  let after: string | null = null;
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    if (stays(id)) after = id;
    else next.set(id, after);
  }
  let before: string | null = null;
  for (const id of order) {
    if (stays(id)) before = id;
    else if (next.get(id) === null) next.set(id, before);
  }
  return next;
}
