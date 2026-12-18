import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { barMode, classifyBars, subscribeBarMode } from "./probe";

/** 让 overflow: scroll 的元素量出 `width` 宽的系统滚动条；只在影子树里量得到，文档里的全局样式管不到那里。 */
function systemBar(width: number) {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.style.overflow === "scroll" ? 100 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    if (this.style.overflow !== "scroll") return 0;
    return this.getRootNode() instanceof ShadowRoot ? 100 - width : 88;
  });
}

describe("系统滚动条的显示方式", () => {
  it("量到宽度就是“始终显示”，量不到就是“滚动时显示”", () => {
    expect(classifyBars(100, 85)).toBe("always");
    expect(classifyBars(100, 100)).toBe("overlay");
  });

  describe("探针", () => {
    let stop: () => void = () => {};
    beforeEach(() => {
      stop = () => {};
    });
    afterEach(() => {
      stop();
      vi.restoreAllMocks();
    });

    it("放在影子树里量，避开全局 ::-webkit-scrollbar 的 12 px", () => {
      systemBar(0);
      expect(barMode()).toBe("overlay");
      systemBar(15);
      expect(barMode()).toBe("always");
    });

    it("量完把探针拿走", () => {
      systemBar(15);
      const before = document.body.childElementCount;
      barMode();
      expect(document.body.childElementCount).toBe(before);
    });

    it("订阅期间记住结果，窗口改尺寸或重获焦点时重量，变了才通知", () => {
      systemBar(15);
      const changed = vi.fn();
      stop = subscribeBarMode(changed);
      expect(barMode()).toBe("always");

      systemBar(0);
      expect(barMode()).toBe("always");
      window.dispatchEvent(new Event("focus"));
      expect(barMode()).toBe("overlay");
      expect(changed).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event("resize"));
      expect(changed).toHaveBeenCalledTimes(1);
      systemBar(15);
      window.dispatchEvent(new Event("resize"));
      expect(barMode()).toBe("always");
      expect(changed).toHaveBeenCalledTimes(2);
    });
  });
});
