import { expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import row from "../ui/row.css?raw";
import sidebar from "./sidebar.css?raw";

function rightPadding(selector: string, css = sidebar) {
  const rule = cssRule(css, selector);
  const [first, right = first] = rule.padding.split(/\s+/);
  return Number((rule["padding-right"] ?? right).replace(/px$/, ""));
}

it("固定行、图库和目录的张数右缘都距纸右缘 28 px", () => {
  const inset = rightPadding(".k-row", row);
  const scroll = rightPadding(".side-scroll");
  expect(cssRule(sidebar, ".lib-group nav.sidebar")["border-right"]).toBe("0");
  expect(scroll).toBe(16);
  expect(rightPadding(".side-top") + inset).toBe(28);
  expect(rightPadding(".side-foot") + inset).toBe(28);
  expect(scroll + rightPadding(".lib-head-name")).toBe(28);
  expect(scroll + rightPadding(".lib-group nav.sidebar") + inset).toBe(28);
});

it("每个图库的更多按钮对准本行张数的中心，未连接时仍距行尾 3 px", () => {
  expect(cssRule(sidebar, ".lib-head")["anchor-scope"]).toBe("--lib-count");
  expect(cssRule(sidebar, ".lib-head-name .sidebar-count")["anchor-name"]).toBe("--lib-count");
  const more = cssRule(sidebar, ".lib-more");
  const half = Number(more.width.replace(/px$/, "")) / 2;
  expect(more.right).toBe(`calc(anchor(--lib-count center, ${half + 3}px) - ${half}px)`);
});
