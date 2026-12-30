import { act, render, renderHook } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import searchCss from "../search/search-bar.css?raw";
import { WindowTopbar } from "../shell/WindowTopbar";
import topbarCss from "../shell/topbar.css?raw";
import { resize } from "../test/platform";
import { cssRule } from "../ui/cssRule";
import { useFoldedSearch } from "./useFoldedSearch";

it("查找框的右外边距露出可直接命中的顶栏，紧凑档由主区宽度决定", () => {
  expect(cssRule(topbarCss, ".topbar")["--topbar-drag"]).toBe("96px");
  expect(cssRule(topbarCss, ".topbar > .search")["margin-right"]).toBe("var(--topbar-drag)");
  const compact = searchCss.split("@container main (width < 640px) {")[1] ?? "";
  expect(cssRule(compact, ".topbar")["--topbar-drag"]).toBe("64px");
});

it("极窄主区展开查找时，条件和输入框仍能并排，不伸进拖窗区", () => {
  const tight = searchCss.split("@container main (width < 360px) {")[1] ?? "";
  expect(cssRule(tight, ".topbar[data-finding] > .search")["padding-left"]).toBe("4px");
  expect(cssRule(tight, ".topbar[data-finding] .search-icon").display).toBe("none");
  expect(cssRule(tight, ".topbar[data-finding] > .search[data-summary] .search-field:focus-within")["min-width"]).toBe(
    "0",
  );
});

it.each([96, 64])("量查找框和收起后的纸签前先扣掉 %i px 拖窗区", (reserve) => {
  const bar = createRef<HTMLElement>();
  const field = createRef<HTMLInputElement>();
  render(
    <WindowTopbar ref={bar}>
      <div className="search">
        <input ref={field} />
      </div>
    </WindowTopbar>,
  );
  const el = bar.current!;
  expect(el.hasAttribute("data-tauri-drag-region")).toBe(true);
  expect(field.current?.closest('[data-tauri-drag-region="deep"]')).toBeNull();
  el.style.setProperty("--topbar-drag", `${reserve}px`);
  el.style.columnGap = "10px";
  el.style.padding = "0 8px 0 16px";
  const tools = el.querySelector<HTMLElement>(".topbar-tools")!;
  tools.style.marginRight = "-8px";
  Object.defineProperty(tools, "offsetWidth", { value: 188 });
  const fixed = 24 + 10 + 180 + reserve;
  let width = fixed + 300;
  Object.defineProperty(el, "clientWidth", { get: () => width });
  const { result } = renderHook(() => useFoldedSearch(bar, field));
  expect(result.current.folded).toBe(false);
  width -= 1;
  act(() => resize(el));
  expect(result.current.folded).toBe(true);
  expect(result.current.leadRoom(0)).toBe(299 - 48 - 50);
  // 收成钮时另有一颗按颜色找的钮，连间距 50 px。
  // 刚好放得下一颗图标时还留着纸签；少 1 px 就整段让开，不占拖窗区。
  width = fixed + 48 + 50 + 40;
  act(() => resize(el));
  expect(result.current.leadRoom(0)).toBe(40);
  width -= 1;
  act(() => resize(el));
  expect(result.current.leadRoom(0)).toBe(0);
  width = fixed + 339;
  act(() => resize(el));
  expect(result.current.folded).toBe(true);
  width += 1;
  act(() => resize(el));
  expect(result.current.folded).toBe(false);
});
