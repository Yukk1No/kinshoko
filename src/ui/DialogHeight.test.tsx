import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cssRule } from "./cssRule";
import { DialogHeight, DialogSwap } from "./DialogHeight";
import settings from "../settings/settings.css?raw";
import ui from "./uiCss";
import tokens from "../styles/tokens.css?raw";
import { flatCss } from "../test/flatCss";
import { animations, setMedia } from "../test/platform";

// The browser reports the final border box, after flex and max-height.
function setup(initial = 100) {
  let notify: ((height: number) => void) | undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        notify = (blockSize) =>
          this.callback(
            [{ target, borderBoxSize: [{ blockSize }] } as unknown as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
      }
      disconnect() {
        notify = undefined;
      }
    },
  );
  const { container, unmount } = render(<DialogHeight>内容</DialogHeight>);
  const outer = container.querySelector<HTMLElement>(".k-dialog-height")!;
  const change = (height: number) => {
    act(() => notify?.(height));
  };
  change(initial);
  return { outer, change, unmount };
}
const outerOf = (container: HTMLElement) => container.querySelector<HTMLElement>(".k-dialog-height")!;

beforeEach(() => {
  document.documentElement.style.setProperty("--t-slow", ".26s");
  document.documentElement.style.setProperty("--ease", "ease-out");
});
afterEach(() => {
  document.documentElement.removeAttribute("style");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DialogHeight", () => {
  it("使用实际布局后的尺寸做 FLIP，不写高度或同步读取排版", () => {
    const read = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get");
    const { outer, change } = setup();
    expect(animations(outer)).toHaveLength(0);
    change(300);
    expect(read).not.toHaveBeenCalled();
    expect(outer.style.height).toBe("");
    const [animation] = animations(outer);
    expect(animation.effect.getTiming()).toMatchObject({ duration: 260, easing: "ease-out" });
    expect(animation.effect.getKeyframes()).toMatchObject([{ scale: `1 ${1 / 3}` }, { scale: "1 1" }]);
    animation.finish();
    expect(outer.style.height).toBe("");
  });

  it("系统要求减少动画时直接到终态", () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    const { outer, change } = setup();
    change(300);
    expect(animations(outer)).toHaveLength(0);
  });

  it("已到上限时不过渡，离开上限时用实际高度", () => {
    const { outer, change } = setup(400);
    change(400);
    expect(animations(outer)).toHaveLength(0);
    change(200);
    expect(animations(outer)[0].effect.getKeyframes()).toMatchObject([{ scale: "1 2" }, { scale: "1 1" }]);
  });

  it("过渡途中从当前显示高度重新起步，卸载时断开观察", () => {
    const { outer, change, unmount } = setup();
    change(300);
    const [first] = animations(outer);
    Object.assign(first.effect, { getComputedTiming: () => ({ progress: 0.5 }) });
    change(400);
    expect(first.playState).toBe("idle");
    expect(animations(outer)[0].effect.getKeyframes()).toMatchObject([{ scale: "1 0.5" }, { scale: "1 1" }]);
    unmount();
    change(500);
    expect(animations(outer)).toHaveLength(0);
  });

  it("不再对 height 做过渡，令牌在减弱动效下为 0", () => {
    expect(ui).not.toContain(".k-dialog-height[data-moving]");
    expect(flatCss(tokens)).toMatch(/prefers-reduced-motion: reduce\) \{ :root \{[^}]*--t-slow: 0ms/);
  });
});

describe("设置对话框", () => {
  it("设置各页共用固定高度，矮窗口留出边距，正文独立滚动", () => {
    const dialog = cssRule(settings, ".k-dialog.k-settings-dialog");
    expect(dialog.height).toBe("min(620px, calc(100vh - 48px))");
    expect(dialog["min-height"]).toBeUndefined();
    const main = cssRule(settings, ".k-set-main");
    expect(main["scrollbar-gutter"]).toBeUndefined();
    expect(main.padding).toBe("4px 24px 24px");
  });
});

describe("DialogSwap", () => {
  it("减弱动效下旧内容立刻换成新内容", () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    const { rerender } = render(<DialogSwap step={0}>第一步</DialogSwap>);
    rerender(<DialogSwap step={1}>第二步</DialogSwap>);
    expect(screen.queryByText("第一步")).toBeNull();
    screen.getByText("第二步");
  });

  it("退场中的旧内容不可操作，结束后移除", async () => {
    const { rerender } = render(
      <DialogSwap step={0}>
        <button type="button">旧</button>
      </DialogSwap>,
    );
    rerender(
      <DialogSwap step={1}>
        <button type="button">新</button>
      </DialogSwap>,
    );
    screen.getByRole("button", { name: "新" });
    expect(screen.queryByRole("button", { name: "旧" })).toBeNull();
    await waitFor(() => expect(screen.queryByText("旧")).toBeNull());
  });

  it("外面滚动过时，新内容从顶部开始，旧内容留在原来看到的位置", () => {
    const { container, rerender } = render(
      <DialogHeight>
        <DialogSwap step={0}>甲页</DialogSwap>
      </DialogHeight>,
    );
    const outer = outerOf(container);
    outer.scrollTop = 300;
    rerender(
      <DialogHeight>
        <DialogSwap step={1}>乙页</DialogSwap>
      </DialogHeight>,
    );
    expect(outer.scrollTop).toBe(0);
    expect(screen.getByText("甲页").closest<HTMLElement>("[inert]")!.style.translate).toBe("0 -300px");
    expect(screen.getByText("乙页").style.translate).toBe("");
  });

  it("减弱动效下外面滚动过时，新内容同样从顶部开始", () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    const { container, rerender } = render(
      <DialogHeight>
        <DialogSwap step={0}>丙页</DialogSwap>
      </DialogHeight>,
    );
    const outer = outerOf(container);
    outer.scrollTop = 300;
    rerender(
      <DialogHeight>
        <DialogSwap step={1}>丁页</DialogSwap>
      </DialogHeight>,
    );
    expect(outer.scrollTop).toBe(0);
  });

  it("首次出现不播放进场", () => {
    const { container } = render(<DialogSwap step={3}>内容</DialogSwap>);
    expect(container.querySelector<HTMLElement>(".k-dialog-swap-step")!.style.opacity).not.toBe("0");
  });
});
