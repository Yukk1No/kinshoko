import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import dialogs from "./dialogs.css?raw";
import { ObjectSummary } from "./ObjectSummary";

const sources = import.meta.glob<string>(["../**/*.{ts,tsx,css}", "!./ObjectSummary.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
});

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

  it("有真实缩略图时叠最多三张代替图标，第一张在最上面", () => {
    const { container } = render(
      <ObjectSummary compact icon={<svg />} title="4 张截图" thumbs={["a.png", "b.png", "c.png", "d.png"]} />,
    );
    expect(container.querySelector(".k-object-summary-icon")).toBeNull();
    const stack = container.querySelector(".k-object-stack")!;
    expect(stack.getAttribute("aria-hidden")).toBe("true");
    expect([...stack.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      "c.png",
      "b.png",
      "a.png",
    ]);
    expect(container.querySelector(".k-object-summary")?.classList.contains("is-compact")).toBe(true);
  });

  it("只有一份底色块样式，导入摘要和大标签块的旧类名不再出现在 src/", () => {
    const plain = dialogs.replace(/\/\*[\s\S]*?\*\//g, "");
    const block = [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
      ([, selector]) => selector.trim() === ".k-object-summary",
    );
    expect(block?.[2]).toMatch(/background:\s*var\(--paper-1\)/);
    expect(block?.[2]).toMatch(/border-radius:\s*var\(--r-group\)/);
    const hits = Object.entries(sources).flatMap(([path, text]) =>
      ["k-big-tag", "k-import-summary"]
        .filter((name) => new RegExp(`(?<![\\w-])${name}`).test(text))
        .map((name) => `${path}: ${name}`),
    );
    expect(hits).toEqual([]);
  });
});
