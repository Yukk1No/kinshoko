import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { TaggingFeedbackProvider, type TaggingSlot } from "../tagging/TaggingFeedbackProvider";
import { fakeBackend } from "../test/backend";
import { resize } from "../test/platform";
import { ToastProvider } from "../ui/Toast";
import { cssRule } from "../ui/cssRule";
import { noticeAnchor } from "./noticeAnchor";
import floatsCss from "./wall-floats.css?raw";
import { claimNotice, noticeOwner, releaseNotice, writeNotice } from "../ui/noticeDock";
import { badgePlacement, useNoticeAnchor } from "./WallFloats";

describe("通知跟着图片墙停靠（#609）", () => {
  const viewport = { width: 1600, height: 900 };

  it("详情栏收起：右边和右下角那一组对齐，底边在那一组上方隔 12", () => {
    // 图片墙一直铺到窗口右边、底边离窗口底 8；右下角那一组 bottom 20、高 40。
    const anchor = noticeAnchor({
      host: { right: 1592, bottom: 892, width: 1300 },
      viewport,
      inset: 24,
      rowTop: 60,
    });
    expect(anchor).toEqual({ right: 32, bottom: 80, maxWidth: 1252 });
  });

  it("详情栏打开：停在图片墙右边，不盖详情栏", () => {
    const anchor = noticeAnchor({ host: { right: 1260, bottom: 892, width: 968 }, viewport, inset: 24, rowTop: 60 });
    expect(anchor.right).toBe(364);
  });

  it("详情栏浮在主区上面时，右边界让到详情栏左边，最大宽度也随之收窄", () => {
    const anchor = noticeAnchor({
      host: { right: 1592, bottom: 892, width: 1300 },
      viewport,
      inset: 24,
      rowTop: 60,
      rightBoundary: 1260,
    });
    expect(anchor).toEqual({ right: 364, bottom: 80, maxWidth: 920 });
  });

  it("多选悬浮栏比右下角那一组高时，按悬浮栏让开", () => {
    const corner = noticeAnchor({ host: { right: 1592, bottom: 892, width: 1300 }, viewport, inset: 24, rowTop: 60 });
    const bar = noticeAnchor({ host: { right: 1592, bottom: 892, width: 1300 }, viewport, inset: 24, rowTop: 76 });
    expect(bar.bottom - corner.bottom).toBe(16);
  });

  it("图片墙很窄时，通知的最大宽度不超过图片墙减两边留白", () => {
    expect(
      noticeAnchor({ host: { right: 500, bottom: 892, width: 300 }, viewport, inset: 16, rowTop: 56 }).maxWidth,
    ).toBe(268);
  });
});

describe("通知定位只归现在那一页（#175）", () => {
  const root = document.documentElement;
  const bottom = () => root.style.getPropertyValue("--k-notice-bottom");
  const anchor = { right: 32, bottom: 80, maxWidth: 600 };
  afterEach(() => {
    delete root.dataset.noticeHost;
    root.style.removeProperty("--k-notice-right");
    root.style.removeProperty("--k-notice-bottom");
    root.style.removeProperty("--k-notice-max");
  });

  it("别的页接管后，退场页的晚回调不写也不清", () => {
    claimNotice("subscriptions");
    writeNotice("subscriptions", anchor);
    writeNotice("wall", { ...anchor, bottom: 999 });
    releaseNotice("wall");
    expect(bottom()).toBe("80px");
    expect(noticeOwner()).toBe("subscriptions");
  });

  it("主人交还时去掉根变量，通知回到窗口右下角", () => {
    claimNotice("empty");
    writeNotice("empty", anchor);
    releaseNotice("empty");
    expect(bottom()).toBe("");
    expect(noticeOwner()).toBeUndefined();
  });

  it("还没有主人时照旧写和清（单独排版的图片墙）", () => {
    writeNotice("wall", anchor);
    expect(bottom()).toBe("80px");
    releaseNotice("wall");
    expect(bottom()).toBe("");
  });

  it("图片页不再是现在那一页时交还定位，去别的没有浮件的页面通知回到窗口右下角", () => {
    fakeBackend.typed({ tagging_status: { state: "paused" } });
    const host = document.createElement("div");
    const corner = document.createElement("div");
    host.append(corner);
    document.body.append(host);
    host.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 900,
        bottom: 700,
        width: 900,
        height: 700,
        toJSON: () => ({}),
      }) as DOMRect;
    let slot: TaggingSlot = "wall";
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        ToastProvider,
        null,
        createElement(TaggingFeedbackProvider, { slot, onOpenSettings: vi.fn(), children }),
      );
    const view = renderHook(
      () => useNoticeAnchor({ current: corner }, { rising: false, bar: false, viewer: false }, null),
      {
        wrapper,
      },
    );
    expect(noticeOwner()).toBe("wall");
    expect(bottom()).not.toBe("");
    slot = "subscriptions";
    act(() => view.rerender());
    expect(noticeOwner()).toBeUndefined();
    expect(bottom()).toBe("");
    view.unmount();
    host.remove();
  });
});

describe("通知的根变量没变时不重写（Orca #193）", () => {
  const root = document.documentElement;
  const anchor = { right: 32, bottom: 80, maxWidth: 600 };
  afterEach(() => {
    releaseNotice("wall");
    vi.restoreAllMocks();
  });

  it("和根上现在的值一样时不写；交还后再写照常写回", () => {
    writeNotice("wall", anchor);
    const set = vi.spyOn(root.style, "setProperty");
    writeNotice("wall", anchor);
    expect(set).not.toHaveBeenCalled();
    writeNotice("wall", { ...anchor, right: 40 });
    expect(set.mock.calls).toEqual([["--k-notice-right", "40px"]]);
    releaseNotice("wall");
    set.mockClear();
    writeNotice("wall", anchor);
    expect(set).toHaveBeenCalledTimes(3);
    expect(root.style.getPropertyValue("--k-notice-bottom")).toBe("80px");
  });

  it("侧栏开合前后都放得下通知时不重算整页样式；窄时仍按实际余量收窄", () => {
    root.style.setProperty("--notice-max-w", "340px");
    try {
      writeNotice("wall", anchor);
      const set = vi.spyOn(root.style, "setProperty");
      writeNotice("wall", { ...anchor, maxWidth: 856 });
      expect(set).not.toHaveBeenCalled();
      writeNotice("wall", { ...anchor, maxWidth: 268 });
      expect(set.mock.calls).toEqual([["--k-notice-max", "268px"]]);
    } finally {
      root.style.removeProperty("--notice-max-w");
    }
  });

  it("面板滑动中尺寸报告不断、停靠位置没变时，不再改根上的变量", () => {
    fakeBackend.typed({ tagging_status: { state: "paused" } });
    const host = document.createElement("div");
    const corner = document.createElement("div");
    host.append(corner);
    document.body.append(host);
    host.getBoundingClientRect = () => new DOMRect(0, 0, 900, 700);
    const view = renderHook(() =>
      useNoticeAnchor({ current: corner }, { rising: false, bar: false, viewer: false }, null),
    );
    expect(root.style.getPropertyValue("--k-notice-bottom")).not.toBe("");
    const set = vi.spyOn(root.style, "setProperty");
    for (let i = 0; i < 16; i++) resize(host);
    expect(set).not.toHaveBeenCalled();
    view.unmount();
    host.remove();
  });
});

describe("多选时要处理的打标圆钮（#175）", () => {
  const at = (wallWidth: number, action = true, barWidth = 500, rising = false) =>
    badgePlacement({ wallWidth, barWidth, cornerRight: 24, action, rising });

  it("放得下时留在圆形按钮左边，那一组的左缘让出 48 px", () => {
    expect(at(636)).toEqual({ raised: false, cornerLeft: 636 - 24 - 40 - 48, lift: 0 });
    expect(at(636, true, 500, true).lift).toBe(0);
  });

  it("连同圆钮悬浮栏放不下时升到悬浮栏上方，那一组只剩圆形按钮", () => {
    expect(at(635)).toEqual({ raised: true, cornerLeft: 635 - 24 - 40, lift: 0 });
  });

  it("升起的圆钮在圆形按钮形变成滑条升起时再往上让出同样高，不盖住滑条", () => {
    expect(at(635, true, 500, true)).toEqual({ raised: true, cornerLeft: 635 - 64, lift: 64 });
  });

  it("不需要处理或还没量到宽度时不升起也不让位", () => {
    expect(at(635, false, 500, true)).toEqual({ raised: false, cornerLeft: 635 - 64, lift: 0 });
    expect(at(635, true, 0)).toEqual({ raised: false, cornerLeft: 635 - 64 - 48, lift: 0 });
  });
});

it("留在那一组里的圆钮压在圆形按钮升起时的悬停区上面", () => {
  expect(cssRule(floatsCss, ".k-density-slot[data-rising]::before")).toMatchObject({ position: "absolute" });
  expect(cssRule(floatsCss, ".k-wall-badge[data-full] .k-tagging-pill")).toMatchObject({ "z-index": "1" });
  expect(cssRule(floatsCss, ".k-tagging-pill")).toMatchObject({ position: "relative" });
});
