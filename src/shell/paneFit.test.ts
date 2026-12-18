// 窄窗口里侧栏与详情面板一起让位，主区不低于 300px。
import { fireEvent, renderHook } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  fitInspector,
  fitPanes,
  floatingInspectorWidth,
  inspectorFloats,
  isNarrow,
  useFloatEscape,
  usePaneFold,
  VIEWER_MIN,
  workspaceInspectorFloats,
} from "./paneFit";

it("放得下时两边都不变", () => {
  expect(fitPanes(968, 320, true)).toEqual({ sidebar: 256, inspector: 320 });
});

it("放不下时按各自还能让的宽度配比：侧栏能让 56，详情能让 40", () => {
  // 窗口 900 − 栏 56 = 844；缺 256 + 320 + 300 − 844 = 32，按 56 : 40 分摊。
  expect(fitPanes(844, 320, true)).toEqual({ sidebar: 237, inspector: 307 });
});

it("详情拖得更宽时，它让得更多", () => {
  // 缺 256 + 440 + 300 − 944 = 52，按 56 : 160 分摊。
  expect(fitPanes(944, 440, true)).toEqual({ sidebar: 243, inspector: 401 });
});

it("两边都到最窄时主区正好 300", () => {
  expect(isNarrow(780, 320)).toBe(false);
  expect(fitPanes(780, 320, true)).toEqual({ sidebar: 200, inspector: 280 });
});

it("两边都到最窄还不够：侧栏收起，详情回到原宽度", () => {
  expect(isNarrow(764, 320)).toBe(true);
  expect(fitPanes(764, 320, false)).toEqual({ sidebar: 0, inspector: 320 });
});

it("图片页的详情面板：侧栏不并排时旁边扣掉把手的宽度，主区仍不低于 300", () => {
  expect(fitInspector(1200, 320, true)).toBe(320);
  // 700 − 把手 32 − 主区 300 = 368。
  expect(fitInspector(700, 400, false)).toBe(368);
  // 固定着但并排放不下：也按把手算。
  expect(fitInspector(700, 400, true)).toBe(368);
  // 扣掉把手后连最窄的详情与主区都放不下（612 以下）：详情浮起，不再扣主区。
  expect(workspaceInspectorFloats(611)).toBe(true);
  expect(workspaceInspectorFloats(612)).toBe(false);
  expect(workspaceInspectorFloats(0)).toBe(false);
  expect(fitInspector(584, 320, false)).toBe(320);
});

it("最小窗口：侧栏收起，详情收到放得下主区 300 为止，但不低于 280", () => {
  expect(fitPanes(584, 320, false)).toEqual({ sidebar: 0, inspector: 284 });
  expect(fitPanes(500, 320, false)).toEqual({ sidebar: 0, inspector: 280 });
});

it("详情关着时只看侧栏", () => {
  expect(isNarrow(500, 0)).toBe(false);
  expect(isNarrow(499, 0)).toBe(true);
  expect(fitPanes(520, 0, true)).toEqual({ sidebar: 220, inspector: 0 });
});

it("还没排版（宽度为 0）时不动", () => {
  expect(isNarrow(0, 320)).toBe(false);
  expect(fitPanes(0, 320, true)).toEqual({ sidebar: 256, inspector: 320 });
});

it("详情面板浮起的边界：579 浮起，580 不浮起，0 不浮起", () => {
  expect(inspectorFloats(579)).toBe(true);
  expect(inspectorFloats(580)).toBe(false);
  expect(inspectorFloats(0)).toBe(false);
});

describe("usePaneFold", () => {
  const fold = (body: number, inspector: number, paneOpen: boolean) => {
    const onPaneOpen = vi.fn();
    const view = renderHook(
      (p: { body: number; inspector: number; paneOpen: boolean }) => usePaneFold({ ...p, onPaneOpen }),
      { initialProps: { body, inspector, paneOpen } },
    );
    return { view, onPaneOpen };
  };

  it("变窄时收起侧栏，变宽后回到原来开着", () => {
    const { view, onPaneOpen } = fold(844, 320, true);
    expect(view.result.current).toEqual({ sidebar: 237, floating: false, docked: true, pinnable: true });
    view.rerender({ body: 708, inspector: 320, paneOpen: true });
    expect(onPaneOpen).toHaveBeenLastCalledWith(false);
    view.rerender({ body: 708, inspector: 320, paneOpen: false });
    expect(view.result.current).toEqual({ sidebar: 0, floating: false, docked: false, pinnable: false });
    view.rerender({ body: 900, inspector: 320, paneOpen: false });
    expect(onPaneOpen).toHaveBeenLastCalledWith(true);
  });

  it("窄窗看截图时临时让出详情的位置，返回时截图侧栏仍开着", () => {
    const onPaneOpen = vi.fn();
    const view = renderHook(
      (temporary) =>
        usePaneFold({
          body: 584,
          inspector: 320,
          paneOpen: true,
          onPaneOpen,
          inspectorTemporarilyHidden: temporary,
        }),
      { initialProps: false },
    );
    onPaneOpen.mockClear();
    view.rerender(true);
    expect(view.result.current).toEqual({ sidebar: 256, floating: false, docked: true, pinnable: true });
    view.rerender(false);
    expect(view.result.current.floating).toBe(true);
    expect(onPaneOpen).not.toHaveBeenCalled();
  });

  it("窄时点开侧栏就浮起来，并排放不下，不能固定", () => {
    const { view } = fold(708, 320, false);
    view.rerender({ body: 708, inspector: 320, paneOpen: true });
    expect(view.result.current.floating).toBe(true);
    expect(view.result.current.pinnable).toBe(false);
  });

  const pinnedFold = (pinned: boolean, paneOpen: boolean, body = 1200) => {
    const onPaneOpen = vi.fn();
    const onPinned = vi.fn();
    const view = renderHook(
      (p: { body: number; paneOpen: boolean; pinned: boolean }) =>
        usePaneFold({ ...p, inspector: 0, onPaneOpen, onPinned }),
      { initialProps: { body, paneOpen, pinned } },
    );
    return { view, onPaneOpen, onPinned };
  };

  it("没固定时，宽窗口里开着的侧栏也是盖在墙上的抽屉，不占墙宽", () => {
    const { view } = pinnedFold(false, true);
    expect(view.result.current).toEqual({ sidebar: 0, floating: true, docked: false, pinnable: true });
    view.rerender({ body: 1200, paneOpen: false, pinned: false });
    expect(view.result.current).toEqual({ sidebar: 0, floating: false, docked: false, pinnable: true });
  });

  it("收起并排的侧栏就是取消固定", () => {
    const { view, onPinned } = pinnedFold(true, true);
    expect(view.result.current.docked).toBe(true);
    view.rerender({ body: 1200, paneOpen: false, pinned: true });
    expect(onPinned).toHaveBeenCalledWith(false);
  });

  it("收起抽屉、固定开着的抽屉都不改固定", () => {
    const { view, onPinned } = pinnedFold(false, true);
    view.rerender({ body: 1200, paneOpen: false, pinned: false });
    view.rerender({ body: 1200, paneOpen: true, pinned: false });
    view.rerender({ body: 1200, paneOpen: true, pinned: true });
    expect(view.result.current).toEqual({ sidebar: 256, floating: false, docked: true, pinnable: true });
    expect(onPinned).not.toHaveBeenCalled();
  });

  it("窗口变窄时自动收起不算取消固定，变宽后回到并排", () => {
    const { view, onPaneOpen, onPinned } = pinnedFold(true, true, 900);
    view.rerender({ body: 450, paneOpen: true, pinned: true });
    expect(onPaneOpen).toHaveBeenLastCalledWith(false);
    view.rerender({ body: 450, paneOpen: false, pinned: true });
    view.rerender({ body: 900, paneOpen: false, pinned: true });
    expect(onPaneOpen).toHaveBeenLastCalledWith(true);
    view.rerender({ body: 900, paneOpen: true, pinned: true });
    expect(view.result.current.docked).toBe(true);
    expect(onPinned).not.toHaveBeenCalled();
  });

  it("工作区藏着时的收起（还没有图库、订阅页盖着）不算取消固定", () => {
    const onPinned = vi.fn();
    const view = renderHook(
      (paneOpen: boolean) =>
        usePaneFold({ body: 0, inspector: 0, paneOpen, onPaneOpen: vi.fn(), onPinned, hidden: true }),
      { initialProps: true },
    );
    view.rerender(false);
    expect(onPinned).not.toHaveBeenCalled();
  });

  it("原本就收着的侧栏，变宽后也不自己打开", () => {
    const { view, onPaneOpen } = fold(900, 320, false);
    view.rerender({ body: 708, inspector: 320, paneOpen: false });
    view.rerender({ body: 900, inspector: 320, paneOpen: false });
    expect(onPaneOpen).not.toHaveBeenCalled();
  });
});

describe("useFloatEscape", () => {
  it("焦点不在侧栏里时，Esc 也收回浮起的侧栏", () => {
    const onClose = vi.fn();
    const view = renderHook(({ floating }) => useFloatEscape(floating, onClose), { initialProps: { floating: true } });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    view.rerender({ floating: false });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("里面的弹出层已经用掉的 Esc 不收回侧栏", () => {
    const onClose = vi.fn();
    renderHook(() => useFloatEscape(true, onClose));
    const consume = (e: KeyboardEvent) => e.preventDefault();
    document.body.addEventListener("keydown", consume);
    fireEvent.keyDown(document.body, { key: "Escape" });
    document.body.removeEventListener("keydown", consume);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("输入法选字中的 Esc 不收回浮层", () => {
    const onClose = vi.fn();
    renderHook(() => useFloatEscape(true, onClose));
    const composing = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    Object.defineProperty(composing, "isComposing", { value: true });
    fireEvent(document.body, composing);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("同时浮起时详情面板先收，一轮只收一层", () => {
    const view = renderHook(() => {
      const [sidebar, setSidebar] = useState(true);
      const [inspector, setInspector] = useState(true);
      useFloatEscape(sidebar, () => setSidebar(false), { pane: "sidebar" });
      useFloatEscape(inspector, () => setInspector(false), { pane: "inspector" });
      return { sidebar, inspector };
    });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(view.result.current).toEqual({ sidebar: true, inspector: false });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(view.result.current).toEqual({ sidebar: false, inspector: false });
  });

  it("焦点在面板里时，收起前先归还焦点", () => {
    const panel = document.createElement("aside");
    const button = document.createElement("button");
    panel.append(button);
    document.body.append(panel);
    button.focus();
    const events: string[] = [];
    renderHook(() =>
      useFloatEscape(true, () => events.push("close"), {
        pane: "inspector",
        focusWithin: panel,
        restoreFocus: () => events.push("restore"),
      }),
    );
    fireEvent.keyDown(button, { key: "Escape" });
    expect(events).toEqual(["restore", "close"]);
    panel.remove();
  });
});

describe("浮起的详情面板", () => {
  it("200% 缩放、872 宽的窗口（工作区 372）：窗口一半只有 214，面板仍画到 276，标题行放得下“Details”", () => {
    expect(floatingInspectorWidth(372, 214)).toBe(276);
    expect(372 - 276).toBe(VIEWER_MIN);
  });

  it("200% 缩放、最窄 640 的窗口（工作区 264）：给查看器留 96，面板 168，不再盖满工作区", () => {
    expect(floatingInspectorWidth(264, 160)).toBe(168);
  });

  it("面板本来就比 280 宽时照旧，只是不超过工作区", () => {
    expect(floatingInspectorWidth(560, 320)).toBe(320);
    expect(floatingInspectorWidth(250, 320)).toBe(250);
  });
});
