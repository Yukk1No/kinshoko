// 页面内快捷键的接法：先认键，命中了才问 `when`（它多半要在整页里找浮层，打字时不该每个键都找一遍）。
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import type { KeymapAction } from "./registry";
import { usePageKeymap } from "./usePageKeymap";

const KEYS = ["main.importImages"] as const satisfies readonly KeymapAction[];

afterEach(cleanup);

it("没命中的键不问 `when`；命中了才问，不许时按键照常放行", () => {
  const onAction = vi.fn();
  const when = vi.fn(() => false);
  renderHook(() => usePageKeymap(KEYS, onAction, { when }));

  expect(fireEvent.keyDown(document.body, { key: "a" })).toBe(true);
  expect(fireEvent.keyDown(document.body, { key: "Enter" })).toBe(true);
  expect(when).not.toHaveBeenCalled();

  expect(fireEvent.keyDown(document.body, { key: "o", code: "KeyO", ctrlKey: true })).toBe(true);
  expect(when).toHaveBeenCalledTimes(1);
  expect(onAction).not.toHaveBeenCalled();

  when.mockReturnValue(true);
  expect(fireEvent.keyDown(document.body, { key: "o", code: "KeyO", ctrlKey: true })).toBe(false);
  expect(onAction).toHaveBeenCalledExactlyOnceWith(KEYS[0], expect.any(KeyboardEvent));
});

it("respects editable targets inside a shadow root", () => {
  const onAction = vi.fn();
  renderHook(() => usePageKeymap(["main.search"], onAction));
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  document.body.append(host);
  try {
    for (const tag of ["input", "textarea", "div"]) {
      const editor = document.createElement(tag);
      if (tag === "div") editor.setAttribute("contenteditable", "plaintext-only");
      root.append(editor);
      expect(fireEvent.keyDown(editor, { key: "/", composed: true })).toBe(true);
    }
    expect(onAction).not.toHaveBeenCalled();
  } finally {
    host.remove();
  }
});
