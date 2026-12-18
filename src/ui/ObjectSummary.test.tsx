import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import dialogs from "./dialogs.css?raw";
import { ObjectSummary } from "./ObjectSummary";

describe("对象摘要块", () => {
  it("名称一行、事实一行、警告一行，都在同一块底色里", () => {
    render(<ObjectSummary icon={<svg />} title="插画参考" facts="1,284 张，3 GB" warning="有些内容不会导入" />);
    const block = screen.getByText("插画参考").closest(".k-object-summary") as HTMLElement;
    expect(block.querySelector(".k-object-summary-icon")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByText("1,284 张，3 GB").closest(".k-object-summary")).toBe(block);
    const warning = screen.getByText("有些内容不会导入");
    expect(warning.closest(".k-object-summary")).toBe(block);
    expect(warning.classList.contains("is-warn")).toBe(true);
    expect(warning.querySelector(".k-warn-icon")).toBeTruthy();
  });

  it("没有图标、事实和警告时只留名称", () => {
    const { container } = render(<ObjectSummary title="朋友的参考图" />);
    expect(container.querySelector(".k-object-summary-icon")).toBeNull();
    expect(container.querySelectorAll(".k-object-summary-text > *")).toHaveLength(1);
  });

  it("只有一份底色块样式：导入摘要和大标签块不再各写一份", () => {
    // 导入计划对话框还写着旧类名，暂时作为别名并在同一条规则里；不许再单独写一份。
    const plain = dialogs.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const block = rules.find(([, selector]) => selector.split(",").some((s) => s.trim() === ".k-object-summary"));
    expect(block?.[2]).toMatch(/background:\s*var\(--surface-2\)/);
    expect(block?.[2]).toMatch(/border-radius:\s*var\(--r\)/);
    for (const retired of [".k-big-tag", ".k-big-tag-name", ".k-import-summary", ".k-big-tag-icon"]) {
      const alone = rules.filter(([, selector]) => selector.trim() === retired);
      expect(alone, retired).toEqual([]);
    }
  });
});
