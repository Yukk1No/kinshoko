import { expect, it } from "vitest";
import { appCss as css } from "../test/appCss";
import { flatRules } from "../test/flatCss";

const has = (selector: string, declaration: string) =>
  flatRules(css).some((line) => line.includes(selector) && line.includes(declaration));

it("留着的旧图不露出系统滚动条：副本不在滚动区里，藏滚动条的规则管不到它", () => {
  expect(has(".wall-held > .wall", "overflow: hidden")).toBe(true);
});

it("旧图盖着时，指针点不到底下还没露出来的新图", () => {
  expect(has(".wall-held:not(:empty, [data-fading]) ~ .wall-area", "pointer-events: none")).toBe(true);
});
