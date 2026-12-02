import { useLayoutEffect, useRef } from "react";
import { noticeAnchor, rowTopOf } from "../wall/noticeAnchor";
import { NOTICE_VARS } from "../wall/WallFloats";
import { usePixivInspectorContext } from "./PixivInspector";

/**
 * 订阅页的页面级通知锚点（#959）：综合右下角账号浮岛、罗盘 Dock（含伴生胶囊与上拉托盘）与查看器 Dock，
 * 取最高的上沿让通知停在它上面；详情面板浮起时通知再让开它的左边界。离开订阅页或卸载时交还给图片页。
 */
export function PixivNoticeAnchor({ compass, active }: { compass: HTMLElement | null; active: boolean }) {
  const mark = useRef<HTMLSpanElement>(null);
  const inspector = usePixivInspectorContext();
  const viewerOpen = inspector?.viewerOpen ?? false;
  const panel = inspector?.panelFloating ? inspector.panelElement : null;

  useLayoutEffect(() => {
    const own = mark.current;
    const host = own?.closest(".pw-main") as HTMLElement | null;
    if (!active || !host) return;
    const root = document.documentElement;
    root.dataset.noticeHost = "subscriptions";
    const measure = () => {
      const box = host.getBoundingClientRect();
      if (box.width === 0) return;
      const rows: number[] = [];
      const account = host.querySelector<HTMLElement>(".pw-account");
      if (account) {
        const shape = account.firstElementChild as HTMLElement | null;
        rows.push(rowTopOf(account, Math.max(0, (shape?.offsetHeight ?? 0) - account.offsetHeight)));
      }
      if (compass) rows.push(rowTopOf(compass));
      if (viewerOpen) {
        const dock = host.querySelector<HTMLElement>(".viewer-dock");
        if (dock) rows.push(box.bottom - dock.getBoundingClientRect().top);
      }
      const anchor = noticeAnchor({
        host: box,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        inset: account ? Number.parseFloat(getComputedStyle(account).right) || 0 : 24,
        rowTop: Math.max(0, ...rows),
        rightBoundary: panel?.getBoundingClientRect().left,
      });
      root.style.setProperty("--k-notice-right", `${anchor.right}px`);
      root.style.setProperty("--k-notice-bottom", `${anchor.bottom}px`);
      root.style.setProperty("--k-notice-max", `${anchor.maxWidth}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    const account = host.querySelector<HTMLElement>(".pw-account");
    if (account?.firstElementChild) observer.observe(account.firstElementChild as HTMLElement);
    if (compass) observer.observe(compass);
    const dock = host.querySelector<HTMLElement>(".viewer-dock");
    if (dock) observer.observe(dock);
    if (panel) observer.observe(panel);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      delete root.dataset.noticeHost;
      for (const name of NOTICE_VARS) root.style.removeProperty(name);
    };
  }, [compass, active, viewerOpen, panel]);

  return <span ref={mark} hidden data-notice-anchor="" />;
}
