import { describe, expect, it } from "vitest";
import ui from "./uiCss";
import fields from "./fields.css?raw";
import paper from "./paper-controls.css?raw";
import smartFolder from "../library/smart-folder-dialog.css?raw";
import welcome from "../shell/welcome.css?raw";
import tokens from "../styles/tokens.css?raw";
import { cssRule } from "./cssRule";

/** 层级写成 `var(--z-*)`，数值从令牌文件里取。 */
function layer(value: string): number {
  const name = /^var\((--z-[\w-]+)\)$/.exec(value)?.[1];
  const hit = name && new RegExp(`${name}:\\s*(\\d+);`).exec(tokens);
  return hit ? Number(hit[1]) : Number(value);
}

describe("浮层", () => {
  it("菜单、候选、小确认与悬停提示都压在对话框之上（对话框里也看得见、点得到）", () => {
    const field = layer(cssRule(ui, ".k-positioner")["z-index"]);
    expect(field).toBeGreaterThan(layer(cssRule(ui, ".k-dialog")["z-index"]));
    expect(field).toBeGreaterThan(layer(cssRule(ui, ".k-backdrop")["z-index"]));
  });
});

// 字段的底、线、圆角只写在 --field-* 里：主窗口是槽，纸面上换成一圈细线。各处不再抄一遍。
describe("字段外观只有一份", () => {
  const root = cssRule(tokens.replace(/\/\*[\s\S]*?\*\//g, ""), ":root");
  const onPaper = cssRule(tokens, ":where(.k-dialog, .k-popup, .k-paper)");
  const names = ["face", "line", "line-hover", "radius"].map((part) => `--field-${part}`);

  it("主窗口取槽，对话框、浮层与整页表单取纸面，两套一项不缺", () => {
    expect(names.map((name) => root[name])).toEqual([
      "var(--well-floor)",
      "var(--well-inset)",
      "var(--well-inset-hover)",
      "var(--r)",
    ]);
    expect(names.map((name) => onPaper[name])).toEqual([
      "var(--paper-2)",
      "var(--paper-field)",
      "var(--paper-field)",
      "var(--r-ctl)",
    ]);
    const focus = (scope: string) => `${scope}.k-input:focus-within,\n${scope}.k-input[data-focus]`;
    expect(cssRule(fields, focus(""))["box-shadow"]).toBe("var(--well-focus)");
    expect(cssRule(fields, focus(":where(.k-dialog, .k-popup, .k-paper) "))["box-shadow"]).toBe(
      "var(--paper-field-focus)",
    );
  });

  it("输入框、选择触发器、位置一行与表单里的查找框都从 --field-* 取", () => {
    for (const rule of [
      cssRule(fields, ".k-input"),
      cssRule(fields, ".k-select"),
      cssRule(smartFolder, ".search.is-form"),
      cssRule(welcome, ".create-library-path"),
    ]) {
      expect(rule.background).toBe("var(--field-face)");
      expect(rule["box-shadow"]).toBe("var(--field-line)");
    }
    expect(cssRule(welcome, ".create-library-path")["--path-radius"]).toBe("var(--field-radius)");
    expect(cssRule(smartFolder, ".search.is-form:focus-within")["box-shadow"]).toBe("var(--paper-field-focus)");
    expect(cssRule(smartFolder, ".smart-folder-dialog .smart-folder-name")).toEqual({
      height: "var(--h-lg)",
      padding: "0 12px",
      "font-size": "13px",
    });
  });

  it("原生 select 不再有一份画出来的外观", () => {
    expect(fields).not.toMatch(/select\.k-select/);
  });

  it("选择浮层的查找框是一块 --paper-1", () => {
    expect(cssRule(paper, ".k-picker-search").background).toBe("var(--paper-1)");
  });
});
