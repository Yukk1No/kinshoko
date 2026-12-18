import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useWallHost } from "./useWallHost";

it("窄窗口里重新展开截图侧栏，换一张大图时再收起", () => {
  const onPaneOpen = vi.fn();
  const { result, rerender } = renderHook(() => useWallHost(true, onPaneOpen));
  const body = document.createElement("div");
  Object.defineProperty(body, "clientWidth", { value: 420 });
  act(() => result.current.setAppBody(body));
  act(() => result.current.preview.onChange("a"));
  expect(onPaneOpen).toHaveBeenCalledWith(false);
  onPaneOpen.mockClear();
  rerender();
  expect(onPaneOpen).not.toHaveBeenCalled();
  act(() => result.current.preview.onChange("b"));
  expect(onPaneOpen).toHaveBeenCalledWith(false);
});
