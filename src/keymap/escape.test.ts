import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { escapeKey } from "./escape";

/** 在子元素上派发一次 keydown，返回 escapeKey 的结果、事件是否被阻止默认行为、外层是否收到。 */
function press(init: KeyboardEventInit, before?: (event: KeyboardEvent) => void) {
  const outer = document.createElement("div");
  const inner = document.createElement("input");
  outer.append(inner);
  document.body.append(outer);
  const reached = vi.fn();
  outer.addEventListener("keydown", reached);
  let result: boolean | undefined;
  let prevented: boolean | undefined;
  inner.addEventListener("keydown", (event) => {
    before?.(event);
    result = escapeKey(event);
    prevented = event.defaultPrevented;
  });
  // fireEvent 才能带上 keyCode 229；冒泡、可取消与浏览器一致。
  fireEvent.keyDown(inner, init);
  outer.remove();
  return { result, prevented, reachedOuter: reached.mock.calls.length > 0 };
}

describe("escapeKey", () => {
  it("普通 Esc：该收起，阻止默认行为，不再往外传", () => {
    expect(press({ key: "Escape" })).toMatchObject({
      result: true,
      prevented: true,
      reachedOuter: false,
    });
  });

  it("输入法选字时的 Esc：不收起，不阻止默认行为，也不往外传", () => {
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      expect(press({ key: "Escape", ...init })).toMatchObject({
        result: false,
        prevented: false,
        reachedOuter: false,
      });
    }
  });

  it("里层已经处理过的 Esc：不收起，也不往外传", () => {
    expect(press({ key: "Escape" }, (event) => event.preventDefault())).toMatchObject({
      result: false,
      reachedOuter: false,
    });
  });

  it("别的键原样放行", () => {
    expect(press({ key: "Enter" })).toMatchObject({
      result: false,
      prevented: false,
      reachedOuter: true,
    });
  });
});
