import { describe, expect, it } from "vitest";

// 界面文字规则（design/ui-system/interface-text-rules.md）里能机器判断的部分：中文界面文字不用中点分隔，
// 不用身体感强、网感重的动词。只扫字符串字面量，注释不算。
const locales = import.meta.glob<string>("./locales/zh-CN/**/*.ts", { query: "?raw", import: "default", eager: true });

const STRING_LITERAL = /"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
const BANNED: [RegExp, string][] = [
  [/·/, "中点“·”：并列信息用间距、字重或颜色分开"],
  [/[吃吐喂啃喷盯]/, "身体感强的动词：用读取、生成、输入、输出等中性词"],
  [/撞/, "“撞”：用“冲突”“相同”"],
  [/筛(?!选)/, "单字“筛”：用“筛选”"],
];

/** 一段源码里不合规的界面文字，形如 `"吃进 3 张"：身体感强的动词…`。 */
export function textProblems(source: string): string[] {
  const problems: string[] = [];
  for (const match of source.matchAll(STRING_LITERAL)) {
    const text = match[1] ?? match[2] ?? "";
    for (const [pattern, why] of BANNED) if (pattern.test(text)) problems.push(`"${text}"：${why}`);
  }
  return problems;
}

describe("界面文字护栏", () => {
  it("中文界面文字不用中点，不用网感动词", () => {
    const problems = Object.entries(locales).flatMap(([file, source]) =>
      textProblems(source).map((problem) => `${file} ${problem}`),
    );
    expect(problems).toEqual([]);
  });

  it("扫描规则认得出违规写法，注释与“筛选”不算", () => {
    const source = ["// 吃 · 撞", 'a: "已吃进 3 张",', "b: `图库·文件夹`,", 'c: "筛选结果",', 'd: "筛图片",'].join(
      "\n",
    );
    expect(textProblems(source).map((problem) => problem.split("：")[0])).toEqual([
      '"已吃进 3 张"',
      '"图库·文件夹"',
      '"筛图片"',
    ]);
  });
});
