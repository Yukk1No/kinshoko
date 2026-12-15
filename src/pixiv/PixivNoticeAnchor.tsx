import { useLayoutEffect, useRef } from "react";
import { useTaggingFeedback } from "../tagging/TaggingFeedbackProvider";
import { noticeAnchor, rowTopOf } from "../wall/noticeAnchor";
import { claimNotice, releaseNotice, writeNotice } from "../wall/WallFloats";
import { usePixivInspectorContext } from "./PixivInspector";

/** 右下角那一组（图片大小浮岛与打标圆钮）与单独升起或单独放的打标圆钮；让开时（`data-away`）不算。 */
const CORNERS = ".pw-density:not([data-away]), .pw-tagging:not([data-away])";

/**
 * 订阅页的页面级通知锚点（#959）：综合右下角那一组（图片大小浮岛，圆钮形变升起时连升起的滑条；打标圆钮，#175）、
 * 单独升到 Dock 上方的打标圆钮、罗盘 Dock（含上拉托盘）与查看器 Dock，取最高的上沿让通知停在它上面；
 * 详情面板浮起时通知再让开它的左边界。没登录的空页没有 Dock，只看单独的打标圆钮。
 * 主窗口的打标反馈说订阅页是现在那一页时才接管定位；离开订阅页或卸载时交还，退场页的晚回调不抢写。
 */
export function PixivNoticeAnchor({ compass, active }: { compass: HTMLElement | null; active: boolean }) {
  const mark = useRef<HTMLSpanElement>(null);
  const inspector = usePixivInspectorContext();
  const viewerOpen = inspector?.viewerOpen ?? false;
  const panel = inspector?.panelFloating ? inspector.panelElement : null;
  const current = useTaggingFeedback("subscriptions")?.active ?? true;
  const on = active && current;

  useLayoutEffect(() => {
    const own = mark.current;
    const host = own?.closest(".pw-main") as HTMLElement | null;
    if (!on || !host) return;
    claimNotice("subscriptions");
    const observer = new ResizeObserver(() => measure());
    /** 已经在看尺寸的那几件：重新挂上的才再 observe，不重复（重复 observe 会再触发一次）。 */
    const watched = new WeakSet<Element>();
    const measure = () => {
      const box = host.getBoundingClientRect();
      if (box.width === 0) return;
      const corners = [...host.querySelectorAll<HTMLElement>(CORNERS)];
      for (const corner of corners)
        if (!watched.has(corner)) {
          watched.add(corner);
          observer.observe(corner);
        }
      const rows = corners.map((corner) => rowTopOf(corner));
      if (compass) rows.push(rowTopOf(compass));
      if (viewerOpen) {
        const dock = host.querySelector<HTMLElement>(".viewer-dock");
        if (dock) rows.push(box.bottom - dock.getBoundingClientRect().top);
      }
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
    measure();
    observer.observe(host);
    if (compass) observer.observe(compass);
    const dock = host.querySelector<HTMLElement>(".viewer-dock");
    if (dock) observer.observe(dock);
    if (panel) observer.observe(panel);
    // 外框不变而底排变了：换档（`data-tier`）、升起或落下（`data-rising`）、让开（`data-away`），或那一组、打标圆钮
    // 重新挂上或拿掉（Dock 的兄弟节点）。看属性与那一层的子节点，不看整面墙。
    const changes = new MutationObserver(measure);
    changes.observe(host, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-rising", "data-away", "data-tier", "data-raised"],
    });
    // 同一个观察者对同一个节点再 observe 会换掉上面的选项：子节点另用一个。
    const remounts = new MutationObserver(measure);
    remounts.observe(compass?.parentElement ?? host, { childList: true });
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      changes.disconnect();
      remounts.disconnect();
      window.removeEventListener("resize", measure);
      releaseNotice("subscriptions");
    };
  }, [compass, on, viewerOpen, panel]);

  return <span ref={mark} hidden data-notice-anchor="" />;
}

/** 那一件离主区右边多远：通知的右边与它对齐。 */
function insetOf(corner: HTMLElement) {
  return Number.parseFloat(getComputedStyle(corner).right) || 0;
}
