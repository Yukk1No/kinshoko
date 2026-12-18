import { expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { MenuItem, MenuPopup } from "./Menu";
import { cssRule } from "./cssRule";
import uiCss from "./ui.css?raw";
import menuCss from "./menu.css?raw";
import captureCss from "../desktop/capture.css?raw";

it("菜单不截高、不滚动，钉图窗口也遵守同一条规则", () => {
  for (const rule of [
    cssRule(uiCss, ".k-popup"),
    cssRule(menuCss, ".k-popup[data-k-level]"),
    cssRule(menuCss, ".k-menu-list"),
  ]) {
    expect(rule["max-height"]).toBeUndefined();
    for (const key of ["overflow", "overflow-x", "overflow-y"]) expect(rule[key] ?? "").not.toMatch(/auto|scroll/);
  }
  expect(captureCss).not.toMatch(/\.k-popup\[data-k-level\][^{]*\{[^}]*(max-height|overflow)/);
});

it("滚轮停在菜单，不传给背景，也不生成滚动视口", () => {
  let leaked = false;
  render(
    <div
      onWheel={() => {
        leaked = true;
      }}
    >
      <ContextMenu.Root open>
        <MenuPopup>
          <MenuItem>复制</MenuItem>
        </MenuPopup>
      </ContextMenu.Root>
    </div>,
  );
  expect(fireEvent.wheel(screen.getByText("复制"), { deltaY: 60 })).toBe(false);
  expect(leaked).toBe(false);
  expect(screen.getByRole("menu").querySelector(".k-scroll")).toBeNull();
});
