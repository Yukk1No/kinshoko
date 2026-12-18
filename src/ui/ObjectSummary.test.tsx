import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { cssRule } from "./cssRule";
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
    // 导入计划对话框还写着旧类名，暂时并在同一条规则里，换成 ObjectSummary 后删去别名。
    const block = cssRule(dialogs, ".k-object-summary,\n.k-import-summary");
    expect(block.background).toBe("var(--surface-2)");
    expect(block["border-radius"]).toBe("var(--r)");
    expect(dialogs).not.toMatch(/\.k-big-tag(?:-name)?\s*\{/);
    expect(dialogs.match(/\.k-import-summary\b/g)).toHaveLength(1);
    expect(dialogs.match(/\.k-big-tag-icon\b/g)).toHaveLength(1);
  });
});
