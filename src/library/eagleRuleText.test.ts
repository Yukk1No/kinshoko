// Eagle 规则写成 Eagle 界面上的样子（docs/design/smart-folders.md 第 7 节）：用仓库里 Eagle 4.0 的真实样本核对。
import { expect, it } from "vitest";
import sample from "../../crates/kinshoko-core/tests/fixtures/eagle-4.0-smart-folders/metadata.json?raw";
import { describeEagleRule } from "./eagleRuleText";

type Node = { name: string; conditions: { rules: Record<string, unknown>[] }[]; children?: Node[] };
const metadata = JSON.parse(sample.replace(/^\uFEFF/, "")) as { smartFolders: Node[] };
const walk = (nodes: Node[]): Node[] => nodes.flatMap((node) => [node, ...walk(node.children ?? [])]);
const rules = walk(metadata.smartFolders).flatMap((node) =>
  node.conditions.flatMap((group) => group.rules.map((rule) => ({ folder: node.name, rule }))),
);
const ruleOf = (folder: string, index = 0) => rules.filter((entry) => entry.folder === folder)[index]!.rule;
const describe = (folder: string, index = 0, safe = false) => describeEagleRule(ruleOf(folder, index), { safe });

it("样本里的每条规则都写成认得出的字：不出现 Eagle 的文件夹编号、毫秒数或界面字段", () => {
  expect(rules.length).toBeGreaterThan(40);
  for (const { folder, rule } of rules) {
    const shown = describeEagleRule(rule, { safe: false });
    expect(shown, folder).not.toMatch(/MXLG|\d{10,}|\$\$hashKey|object:/);
    expect(shown, folder).not.toBe("");
    // 每条都以 Eagle 界面上的字段名开头，不回退成英文属性名。
    expect(shown, folder).not.toMatch(/^[a-zA-Z]/);
  }
});

it("标签、链接、名称照 Eagle 的写法列出值", () => {
  expect(describe("标签-相等")).toBe("标签 相等 蓝发");
  expect(describe("标签-为空")).toBe("标签 没有内容");
  expect(describe("网址-开头")).toBe("链接 开头为 https://www.pixiv");
  expect(describe("网址-其他方法", 3)).toBe("链接 正则表达式 ^https://twitter\\.com/");
  expect(describe("名称-包含")).toBe("名称 包含 blue");
  expect(describe("评分-五星")).toBe("评分 是 5");
});

it("安全模式下标签只写个数", () => {
  expect(describe("标签-全部", 0, true)).toBe("标签 全部包含 2 个标签");
  expect(describe("标签-全部")).toBe("标签 全部包含 蓝发、artist:某甲");
});

it("文件夹写个数，日期写本地日子，最近几天写在方法里", () => {
  expect(describe("文件夹-全部")).toBe("文件夹 全部包含 2 个文件夹");
  expect(describe("添加-最近")).toBe("添加日期 在过去 7 天内");
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
  expect(describe("添加-之间")).toBe(`添加日期 在范围内 ${day(1796054400000)} 至 ${day(1798646400000)}`);
  expect(describe("创建日期-早于")).toBe(`创建日期 早于 ${day(1609430400000)}`);
});

it("数带单位，形状写名字和自定义比例", () => {
  expect(describe("尺寸", 0)).toBe("宽度 大于 500");
  expect(describe("尺寸", 1)).toBe("高度 在范围内 200 至 500");
  expect(describe("尺寸", 2)).toBe("文件大小 大于等于 1 KB");
  expect(describe("形状", 0)).toBe("形状 是 竖图");
  expect(describe("形状", 1)).toBe("形状 是 自定义 16:9");
});

it("认不出的属性和方法照 Eagle 存的字写", () => {
  expect(describeEagleRule({ property: "palette", method: "near", value: "x" }, { safe: false })).toBe(
    "palette near x",
  );
  expect(describeEagleRule(null, { safe: false })).toBe("");
});
