import { type RefObject, useLayoutEffect } from "react";

/** 内容比面板多出不到这么多（CSS 像素）时，由底部留白让出来，不滚动。 */
export const SNUG = 2;

/**
 * 详情面板的内容只多出零点几像素时（字的行高、窗口缩放都会带来小数），原生滚动仍能动 1 px，却没有滚动条。
 * 多出不到 `SNUG` 时把底部留白减去多出的部分，内容正好放下；再多就照常滚动。
 * 不能只吸收 1 px 以内：滚动条要多出 1 px 以上才出现，刚过 1 px 时又是能滚却没有滚动条。
 * 留白仍有 16 px 以上，不裁内容；只管详情面板，不改共用的滚动区。
 */
export function useSnugEnd(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const body = ref.current;
    if (!body) return;
    const fit = () => {
      // 先还原留白再量，内容变少后不会停在减过的值上。
      body.style.paddingBottom = "";
      const last = body.lastElementChild;
      if (!last) return;
      const pad = Number.parseFloat(getComputedStyle(body).paddingBottom);
      const end = last.getBoundingClientRect().bottom + body.scrollTop + pad;
      const over = end - body.getBoundingClientRect().bottom;
      if (over > 0 && over < SNUG) body.style.paddingBottom = `${pad - over}px`;
    };
    const sizes = new ResizeObserver(fit);
    // 量外框：留白变了不算尺寸变化，不会自己触发自己。
    sizes.observe(body, { box: "border-box" });
    for (const child of body.children) sizes.observe(child);
    const children = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) if (node instanceof Element) sizes.observe(node);
        for (const node of record.removedNodes) if (node instanceof Element) sizes.unobserve(node);
      }
      fit();
    });
    children.observe(body, { childList: true });
    return () => {
      sizes.disconnect();
      children.disconnect();
    };
  }, [ref]);
}
