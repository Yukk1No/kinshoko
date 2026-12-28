import { describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import batch from "./PermanentDeleteBatch.tsx?raw";
import preview from "./DeletePreview.tsx?raw";
import selection from "./selection.css?raw";

describe("永久删除确认框里的预览", () => {
  it("每张占一行的五分之一、同一个比例，张数和窗口宽窄都不改变形状", () => {
    expect(cssRule(selection, ".permanent-delete .insp-strip")).toMatchObject({
      display: "grid",
      "grid-template-columns": "repeat(5, minmax(0, 1fr))",
      height: "auto",
    });
    expect(cssRule(selection, ".permanent-delete .insp-strip > span")["aspect-ratio"]).toBe("7 / 10");
  });

  it("只有一张时按原比例看全，不裁成横条", () => {
    expect(cssRule(selection, ".permanent-delete .insp-strip:has(> span:only-child)").display).toBe("flex");
    expect(cssRule(selection, ".permanent-delete .insp-strip > span:only-child")).toMatchObject({
      flex: "none",
      height: "96px",
      "aspect-ratio": "auto",
      "max-width": "100%",
    });
    expect(cssRule(selection, ".permanent-delete .insp-strip > span:only-child > img").width).toBe("auto");
  });

  it("剩余张数压在还看得见的第五张图上，不用近乎不透明的纸面盖死", () => {
    expect(cssRule(selection, ".permanent-delete .insp-strip > [data-more]::after")).toEqual({
      background: "var(--scrim-label)",
      color: "var(--on-solid)",
    });
    expect(cssRule(selection, ".permanent-delete .insp-strip > [data-more] > img").filter).toBe(
      "var(--overlay-stacked-blur)",
    );
  });

  it("最小窗口放大到 200% 时最后一格放宽，五位数的剩余张数不被裁掉", () => {
    const narrow = selection.match(/@media \(max-width: 360px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(narrow).toContain("grid-template-columns: repeat(4, minmax(0, 1fr)) minmax(0, 1.4fr);");
    expect(narrow).toMatch(/> \[data-more\]::after \{\s*font-size: 12px;/);
  });

  it("参考组名单与勾选图库用同一种分组名和行高", () => {
    expect(preview).toContain('<p className="k-section-label">{t("groupsIntro")}</p>');
    expect(cssRule(selection, ".permanent-delete-groups .k-list-row")["min-height"]).toBe("44px");
  });

  it("先选要清空的图库，再看会删什么：勾选时名单不被上面变高变矮的预览推走", () => {
    expect(batch.indexOf("<CheckList")).toBeLessThan(batch.indexOf("<DeletePreview\n"));
  });
});
