import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { resize } from "../../test/platform";
import { useHostBox } from "./useHostBox";

it("skips host geometry without a tray and reuses the tray anchor across resizes", () => {
  const host = document.createElement("div");
  const root = { current: document.createElement("div") };
  const bar = document.createElement("div");
  bar.className = "pw-dock-bar";
  root.current.append(bar);
  host.append(root.current);
  const bounds = vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 10, 600, 200));
  const lookup = vi.spyOn(root.current, "querySelector");
  const top = vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 150, 321, 56));
  const view = renderHook((tray) => useHostBox(root, host, tray), { initialProps: false });
  expect(bounds).not.toHaveBeenCalled();
  view.rerender(true);
  expect(view.result.current.room).toBe(120);
  lookup.mockClear();
  top.mockReturnValue(new DOMRect(0, 45, 321, 56));
  act(() => resize(host));
  expect(view.result.current.room).toBe(40);
  expect(lookup).not.toHaveBeenCalled();

  const stack = document.createElement("div");
  const search = document.createElement("div");
  search.className = "pw-dock-search";
  stack.append(search);
  bar.append(stack);
  vi.spyOn(search, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 130, 321, 56));
  const scan = vi.spyOn(stack, "querySelector");
  act(() => resize(bar));
  expect(view.result.current.room).toBe(100);
  act(() => resize(host));
  expect(scan).toHaveBeenCalledTimes(1);
});
