import { expect, it } from "vitest";
import sight from "./sight.ts?raw";

// 教程从界面上认东西：类名和标记在界面里改了名，教程就会圈空，所以在这里对一遍。
const sources = Object.entries(
  import.meta.glob<string>("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }),
)
  .filter(([path]) => !path.startsWith("./") && !/\.(test|fixtures)\./.test(path))
  .map(([, source]) => source)
  .join("\n");

// 只看交给 querySelector 一类函数的字符串：以类名开头，或带着 `.` 类名的那几种写法。
const selectors = sight
  .split("\n")
  .filter((line) => !line.trim().startsWith("//"))
  .flatMap((line) =>
    [...line.matchAll(/"(\.[^"]+)"|'(\.[^']+)'|`(\.[^`]+)`/g)].map((one) => one[1] ?? one[2] ?? one[3]),
  );
const classes = new Set(
  selectors.flatMap((one) =>
    [...one.matchAll(/(?<![$\w{(])\.([a-z][\w-]*)|(?<=\w)\.(is-[\w-]+)/g)].map((name) => name[1] ?? name[2]),
  ),
);
const marks = new Set(selectors.flatMap((one) => [...one.matchAll(/\[(data-[\w-]+)/g)].map((name) => name[1])));

it("教程认的每个类名都还在界面里", () => {
  expect(classes.size).toBeGreaterThan(10);
  expect([...classes].filter((name) => !new RegExp(`["'\`\\s]${name}["'\`\\s$]`).test(sources))).toEqual([]);
});
it("教程认的每个标记都还在界面里", () => {
  expect(marks.size).toBeGreaterThan(2);
  const camel = (name: string) => name.slice(5).replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
  expect([...marks].filter((name) => !sources.includes(name) && !sources.includes(`dataset.${camel(name)}`))).toEqual(
    [],
  );
});
