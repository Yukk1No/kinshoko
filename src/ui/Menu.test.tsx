import { expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { MenuCheckboxItem, MenuItem, MenuPopup, MenuRadioItem, MenuSubmenu } from "./Menu";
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

/** 一行里各部分从左到右的类名。 */
const columns = (name: string) =>
  [...screen.getByText(name).closest(".k-item")!.children].map(
    (part) => /\bk-[\w-]+/.exec(part.getAttribute("class")!)![0],
  );

it("单选行、勾选行、命令行与子菜单行用同一套列：左槽、主文案、勾、读数、快捷键、箭头", () => {
  render(
    <ContextMenu.Root open>
      <MenuPopup>
        <ContextMenu.RadioGroup value="fit">
          <MenuRadioItem value="fit" meta="80%" kbd="Z">
            适应窗口
          </MenuRadioItem>
          <MenuRadioItem value="full" kbd="1">
            实际大小
          </MenuRadioItem>
        </ContextMenu.RadioGroup>
        <ContextMenu.RadioGroup value="light">
          <MenuRadioItem value="light" icon={<svg />} meta="默认" kbd="L" reason="没有打开图片">
            浅色背景
          </MenuRadioItem>
          <MenuRadioItem value="dark" icon={<svg />}>
            深色背景
          </MenuRadioItem>
        </ContextMenu.RadioGroup>
        <MenuCheckboxItem checked icon={<svg />} kbd="T">
          置顶
        </MenuCheckboxItem>
        <MenuItem icon={<svg />} kbd="C">
          复制
        </MenuItem>
        <MenuSubmenu icon={<svg />} label="放入文件夹" meta="3">
          <MenuItem>未归类</MenuItem>
        </MenuSubmenu>
      </MenuPopup>
    </ContextMenu.Root>,
  );
  // 没有图标：勾在左槽。
  expect(columns("适应窗口")).toEqual(["k-item-ind", "k-item-label", "k-item-meta", "k-kbd"]);
  const fit = screen.getByRole("menuitemradio", { name: /适应窗口/ });
  expect(fit.getAttribute("aria-checked")).toBe("true");
  expect(fit.querySelector(".k-item-ind .kubai-icon-check")).not.toBeNull();
  expect(screen.getByText("实际大小").closest(".k-item")!.querySelector(".kubai-icon-check")).toBeNull();
  // 有图标：图标留在左槽，勾移到行尾，排在读数和快捷键前。
  expect(columns("浅色背景")).toEqual(["k-item-ind", "k-item-label", "k-item-check", "k-item-meta", "k-kbd"]);
  expect(columns("深色背景")).toEqual(["k-item-ind", "k-item-label"]);
  expect(screen.getByText("浅色背景").closest(".k-item")!.getAttribute("title")).toBe("没有打开图片");
  expect(columns("置顶")).toEqual(["k-item-ind", "k-item-label", "k-item-check", "k-kbd"]);
  expect(columns("复制")).toEqual(["k-item-ind", "k-item-label", "k-kbd"]);
  expect(columns("放入文件夹")).toEqual(["k-item-ind", "k-item-label", "k-item-meta", "k-item-sub"]);
});
