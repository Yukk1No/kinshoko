import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { resize } from "../test/platform";
import { fakeBackend } from "../test/backend";
import { TaggingFeedbackProvider, type TaggingSlot } from "../tagging/TaggingFeedbackProvider";
import { claimNotice } from "../wall/WallFloats";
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

  const box = (bottom: number) =>
    ({ x: 0, y: 0, top: 0, left: 0, right: 900, bottom, width: 900, height: bottom, toJSON: () => ({}) }) as DOMRect;
  const notice = (name: string) => document.documentElement.style.getPropertyValue(name);

  it("别的页接管定位之后，订阅页的晚回调不写也不清（#175）", () => {
    const ui = render(
      <main className="app-main pw-main">
        <PixivNoticeAnchor compass={null} active />
      </main>,
    );
    const host = document.querySelector<HTMLElement>("main")!;
    host.getBoundingClientRect = () => box(768);
    claimNotice("wall");
    document.documentElement.style.setProperty("--k-notice-bottom", "72px");
    act(() => resize(host));
    expect(notice("--k-notice-bottom")).toBe("72px");
    ui.unmount();
    expect(notice("--k-notice-bottom")).toBe("72px");
    expect(document.documentElement.dataset.noticeHost).toBe("wall");
  });

  it("主窗口说现在是别的页时不接管（#175）", async () => {
    fakeBackend.typed({ tagging_status: { state: "paused" } });
    const tree = (slot: TaggingSlot) => (
      <TaggingFeedbackProvider slot={slot} onOpenSettings={vi.fn()}>
        <main className="app-main pw-main">
          <PixivNoticeAnchor compass={null} active />
        </main>
      </TaggingFeedbackProvider>
    );
    const ui = render(tree("wall"));
    expect(document.documentElement.dataset.noticeHost).toBeUndefined();
    ui.rerender(tree("subscriptions"));
    expect(document.documentElement.dataset.noticeHost).toBe("subscriptions");
  });

  it("打标圆钮升到 Dock 上方或落回时重量，通知停在它上面（#175）", async () => {
    const tree = (raised: boolean) => (
      <main className="app-main pw-main">
        <div className="pw-dock" />
        {raised && <div className="pw-tagging" data-raised="" style={{ bottom: "84px" }} />}
        <PixivNoticeAnchor compass={null} active />
      </main>
    );
    const ui = render(tree(false));
    const host = document.querySelector<HTMLElement>("main")!;
    host.getBoundingClientRect = () => box(window.innerHeight);
    act(() => resize(host));
    expect(notice("--k-notice-bottom")).toBe("12px");
    ui.rerender(tree(true));
    await waitFor(() => expect(notice("--k-notice-bottom")).toBe("96px"));
    ui.rerender(tree(false));
    await waitFor(() => expect(notice("--k-notice-bottom")).toBe("12px"));
  });
});

it("切墙及墙内节点增删不会重测通知锚点", async () => {
  const view = render(
    <main className="pw-main">
      <div className="pw-view" />
      <PixivNoticeAnchor compass={null} active />
    </main>,
  );
  const host = view.container.querySelector("main")!;
  const measure = vi.spyOn(host, "getBoundingClientRect");
  host.firstElementChild!.setAttribute("data-away", "");
  host.append(document.createElement("section"));
  await act(async () => {});
  expect(measure).not.toHaveBeenCalled();
});
