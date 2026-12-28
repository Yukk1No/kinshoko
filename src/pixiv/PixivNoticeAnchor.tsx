import { useLayoutEffect, useRef } from "react";
import { useTaggingFeedback } from "../tagging/TaggingFeedbackProvider";
import { noticeAnchor, rowTopOf } from "../wall/noticeAnchor";
import { claimNotice, releaseNotice, writeNotice } from "../wall/WallFloats";
import { usePixivInspectorContext } from "./PixivInspector";

/** 右下角那一组（图片大小浮岛与打标圆钮）与单独升起或单独放的打标圆钮；让开时（`data-away`）不算。 */
const CORNERS = ".pw-density, .pw-tagging";

/**
 * 订阅页的页面级通知锚点（#959）：综合右下角那一组（图片大小浮岛，圆钮形变升起时连升起的滑条；打标圆钮，#175）、
 * 单独升到 Dock 上方的打标圆钮、罗盘 Dock（含上拉托盘），取最高的上沿让通知停在它上面；
 * 详情面板浮起时通知再让开它的左边界。没登录的空页没有 Dock，只看单独的打标圆钮。
 * 主窗口的打标反馈说订阅页是现在那一页时才接管定位；离开订阅页或卸载时交还，退场页的晚回调不抢写。
 */
export function PixivNoticeAnchor({ compass, active }: { compass: HTMLElement | null; active: boolean }) {
  const mark = useRef<HTMLSpanElement>(null);
  const inspector = usePixivInspectorContext();

  const panel = inspector?.panelFloating ? inspector.panelElement : null;
  const current = useTaggingFeedback("subscriptions")?.active ?? true;
  const on = active && current;

  useLayoutEffect(() => {
    const own = mark.current;
    const host = own?.closest(".pw-main") as HTMLElement | null;
    if (!on || !host) return;
    claimNotice("subscriptions");
    const observer = new ResizeObserver(() => measure());
    let controls: HTMLElement[] = [];
    const measure = () => {
      const box = host.getBoundingClientRect();
      if (box.width === 0) return;
      const corners = controls.filter((el) => !el.hasAttribute("data-away"));
      const rows = corners.map((corner) => rowTopOf(corner));
      if (compass) rows.push(rowTopOf(compass));
      const inset = corners.length > 0 ? Math.min(...corners.map(insetOf)) : 24;
      writeNotice(
        "subscriptions",
        noticeAnchor({
          host: box,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          inset,
          rowTop: Math.max(0, ...rows),
          rightBoundary: panel?.getBoundingClientRect().left,
        }),
      );
    };
    const parent = compass?.parentElement ?? host;
    const changes = new MutationObserver(measure);
    const bind = () => {
      changes.disconnect();
      observer.disconnect();
      observer.observe(host);
      if (compass) observer.observe(compass);
      if (panel) observer.observe(panel);
      controls = [...parent.querySelectorAll<HTMLElement>(CORNERS)];
      for (const el of controls) {
        observer.observe(el);
        changes.observe(el, { attributeFilter: ["data-rising", "data-away", "data-tier", "data-raised"] });
      }
      measure();
    };
    bind();
    const remounts = new MutationObserver((records) => {
      for (const { addedNodes, removedNodes } of records)
        if ([...addedNodes, ...removedNodes].some((el) => el instanceof Element && el.matches(CORNERS))) return bind();
    });
    remounts.observe(parent, { childList: true });
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      changes.disconnect();
      remounts.disconnect();
      window.removeEventListener("resize", measure);
      releaseNotice("subscriptions");
    };
  }, [compass, on, panel]);

  return <span ref={mark} hidden data-notice-anchor="" />;
}

/** 那一件离主区右边多远：通知的右边与它对齐。 */
function insetOf(corner: HTMLElement) {
  return Number.parseFloat(getComputedStyle(corner).right) || 0;
}
