import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { resize } from "../test/platform";
import { PixivInspectorProvider } from "./PixivInspector";
import { PixivNoticeAnchor } from "./PixivNoticeAnchor";
import type { Collecting } from "./useCollect";

// 订阅页的页面级通知锚点（#959）：图片大小浮岛、罗盘 Dock 与查看器 Dock 取最高处，详情面板浮起时再让开右边界。

afterEach(() => {
  cleanup();
  for (const name of ["--k-notice-right", "--k-notice-bottom", "--k-notice-max"])
    document.documentElement.style.removeProperty(name);
  delete document.documentElement.dataset.noticeHost;
});

function inspectorHarness(active: boolean) {
  return (
    <PixivInspectorProvider
      control={{ shown: true, onShown: vi.fn(), width: 320, onWidth: vi.fn() }}
      collecting={{} as unknown as Collecting}
      frame={(children, panel) => (
        <>
          <main className="app-main pw-main">{children}</main>
          {panel}
        </>
      )}
    >
      <NoticeAnchorInside active={active} />
    </PixivInspectorProvider>
  );
}

function NoticeAnchorInside({ active }: { active: boolean }) {
  const [compass, setCompass] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <div ref={setCompass} className="pw-dock" />
      <div className="pw-density" />
      <PixivNoticeAnchor compass={compass} active={active} />
    </>
  );
}

describe("订阅页通知锚点", () => {
  it("详情面板浮起时，通知右边界让到面板左边", async () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 490 });
    render(inspectorHarness(true));
    const inspector = document.querySelector<HTMLElement>(".pw-inspector");
    const host = document.querySelector<HTMLElement>("main");
    const corner = document.querySelector<HTMLElement>(".pw-density");
    if (!inspector || !host || !corner) throw new Error("没有通知锚点");
    await waitFor(() => expect(inspector.hasAttribute("data-float")).toBe(true));
    const rect = (left: number, right: number, bottom: number, width: number) =>
      ({ x: left, y: 0, top: 0, left, right, bottom, width, height: bottom, toJSON: () => ({}) }) as DOMRect;
    host.getBoundingClientRect = () => rect(0, 490, 768, 490);
    inspector.getBoundingClientRect = () => rect(170, 490, 768, 320);
    act(() => resize(inspector));
    const inset = Number.parseFloat(getComputedStyle(corner).right) || 0;
    const root = document.documentElement.style;
    expect(root.getPropertyValue("--k-notice-right")).toBe(`${Math.round(window.innerWidth - 170 + inset)}px`);
    expect(root.getPropertyValue("--k-notice-max")).toBe(`${Math.max(0, Math.round(170 - 2 * inset))}px`);
  });

  it("淡出开始就释放通知锚点，卸载不再擦掉图片页刚写入的锚点", () => {
    const host = (active: boolean) => (
      <main className="app-main pw-main">
        <PixivNoticeAnchor compass={null} active={active} />
      </main>
    );
    const ui = render(host(true));
    const root = document.documentElement;
    expect(root.dataset.noticeHost).toBe("subscriptions");
    ui.rerender(host(false));
    expect(root.dataset.noticeHost).toBeUndefined();
    // 图片页接管后写入自己的锚点；旧的订阅页锚点卸载时不能把它擦掉。
    root.style.setProperty("--k-notice-right", "24px");
    root.style.setProperty("--k-notice-bottom", "72px");
    root.style.setProperty("--k-notice-max", "320px");
    ui.unmount();
    expect(root.style.getPropertyValue("--k-notice-right")).toBe("24px");
    expect(root.style.getPropertyValue("--k-notice-bottom")).toBe("72px");
    expect(root.style.getPropertyValue("--k-notice-max")).toBe("320px");
  });

  it("圆钮形变升起滑条时，通知跟着升到滑条上方", async () => {
    render(
      <main className="app-main pw-main">
        <div className="pw-density" />
        <PixivNoticeAnchor compass={null} active />
      </main>,
    );
    const host = document.querySelector<HTMLElement>("main")!;
    const corner = document.querySelector<HTMLElement>(".pw-density")!;
    host.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 900,
        bottom: 768,
        width: 900,
        height: 768,
        toJSON: () => ({}),
      }) as DOMRect;
    Object.defineProperty(corner, "offsetHeight", {
      configurable: true,
      get: () => (corner.hasAttribute("data-rising") ? 104 : 40),
    });
    act(() => resize(host));
    const bottom = () => Number.parseFloat(document.documentElement.style.getPropertyValue("--k-notice-bottom"));
    const low = bottom();
    corner.setAttribute("data-rising", "");
    await waitFor(() => expect(bottom()).toBe(low + 64));
    corner.removeAttribute("data-rising");
    await waitFor(() => expect(bottom()).toBe(low));
  });
});
