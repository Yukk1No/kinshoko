import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { cssRule } from "./cssRule";
import { PathText } from "./PathText";
import uiCss from "./ui.css?raw";

const segments = (path: string) => {
  const { container } = render(<PathText path={path} />);
  expect(container.textContent).toBe(path);
  return [...container.querySelectorAll(".k-path > span")].map((part) => part.textContent);
};

describe("路径按目录断行", () => {
  it("每段是一层目录，连着它后面的分隔符；全文一字不差", () => {
    expect(segments("C:/Users/画师/备份")).toEqual(["C:/", "Users/", "画师/", "备份"]);
    expect(segments("E:\\我的 图库\\auto-backup\\")).toEqual(["E:\\", "我的 图库\\", "auto-backup\\"]);
    expect(segments("\\\\nas\\art\\备份")).toEqual(["\\\\nas\\", "art\\", "备份"]);
    expect(segments("/")).toEqual(["/"]);
  });

  it("一段整个换行，比整行还宽时才在段里折", () => {
    expect(cssRule(uiCss, ".k-path > span")).toMatchObject({
      display: "inline-block",
      "max-width": "100%",
      "overflow-wrap": "anywhere",
    });
  });
});
