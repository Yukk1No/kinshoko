import { describe, expect, it } from "vitest";
import { appCss as css } from "../test/appCss";

// 图片墙来源标记（#124）：窄卡片上可用宽度不够时，“2 处”会换行、溢出胶囊。
// jsdom 不做布局，这里锁住四角标记不换行、宽度随内容的声明。
const rules = (selector: string) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, sel]) => sel.split(",").some((part) => part.trim() === selector))
    .map(([, , body]) => body);
const declares = (selector: string, property: string, value: string) =>
  rules(selector).some((body) =>
    body.split(";").some((decl) => {
      const [name, ...rest] = decl.split(":");
      return name.trim() === property && rest.join(":").trim() === value;
    }),
  );

describe("图片墙来源标记", () => {
  it("图标、数字与“处”始终单行，胶囊宽度随内容，不受卡片宽度挤压", () => {
    expect(declares(".k-mark", "white-space", "nowrap")).toBe(true);
    expect(declares(".k-mark", "width", "max-content")).toBe(true);
  });

  it("图标不被压缩", () => {
    expect(declares(".k-mark > svg", "flex", "none")).toBe(true);
  });
});
