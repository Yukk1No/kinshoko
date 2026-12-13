import { formatDateTime, formatNumber } from "../i18n/format";
import { i18n } from "../i18n/instance";

// Eagle 智能文件夹的一条规则写成 Eagle 界面上的样子（“标签 相等 蓝发”），报告里画师认得出是哪一条。
// 规则原样来自 Eagle 的 metadata.json（`crates/kinshoko-core/tests/fixtures/eagle-4.0-smart-folders/`）：
// 文件夹存的是 Eagle 的编号，日期是本地零点的毫秒数，都不原样显示。

const PROPERTIES = new Set([
  "tags",
  "folders",
  "folderName",
  "url",
  "annotation",
  "name",
  "createTime",
  "btime",
  "mtime",
  "rating",
  "type",
  "width",
  "height",
  "fileSize",
  "shape",
  "color",
  "duration",
  "comments",
]);
const DATES = new Set(["createTime", "btime", "mtime"]);
/** 这几样在 Eagle 里是选一个值，“相等”写成“是”。 */
const PICKED = new Set(["rating", "type", "shape"]);
const SHAPES = new Set(["square", "portrait", "landscape", "custom"]);
const METHODS: Record<string, string> = {
  union: "union",
  intersection: "intersection",
  identity: "identity",
  equal: "equal",
  unequal: "unequal",
  empty: "empty",
  "not-empty": "notEmpty",
  contain: "contain",
  uncontain: "uncontain",
  startWith: "startWith",
  endWith: "endWith",
  regex: "regex",
  before: "before",
  after: "after",
  between: "between",
  on: "on",
  similar: "similar",
  grayscale: "grayscale",
  ">": "greater",
  ">=": "atLeast",
  "<": "less",
  "<=": "atMost",
  "=": "equal",
};

// 键由 Eagle 存的字拼出来，先查过在表里；类型上按普通字符串取文案。
const t = (key: string, options?: object) =>
  (i18n.t as (key: string, options?: object) => string)(`library:eagleReport.${key}`, options);
const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : null);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined ? [] : [value]);
const day = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? formatDateTime(value, { year: "numeric", month: "2-digit", day: "2-digit" })
    : null;

/** 规则的值：几个文件夹、日期、数（带单位）或原文；`safe` 时标签只写个数，不把标签名摆到屏幕上。 */
function valueText(property: string, method: string, raw: Record<string, unknown>, safe: boolean): string | null {
  const values = list(raw.value);
  if (method === "empty" || method === "not-empty") return null;
  if (property === "folders") return values.length > 0 ? t("folders", { count: values.length }) : null;
  if (property === "tags" && safe) return values.length > 0 ? t("tags", { count: values.length }) : null;
  if (DATES.has(property)) {
    if (method === "within") return null;
    const days = values.map(day);
    if (days.some((d) => d === null) || days.length === 0) return null;
    return method === "between" && days.length >= 2 ? t("range", { from: days[0], to: days[1] }) : days[0];
  }
  const unit = typeof raw.unit === "string" ? ` ${raw.unit.toUpperCase()}` : "";
  const numbers = values.filter((v): v is number => typeof v === "number");
  if (numbers.length > 0 && numbers.length === values.length) {
    const shown = numbers.map((n) => formatNumber(n) + unit);
    return method === "between" && shown.length >= 2 ? t("range", { from: shown[0], to: shown[1] }) : shown[0];
  }
  const words = values.map(text).filter((v): v is string => v !== null && v !== "");
  if (words.length === 0) return null;
  if (property === "shape") {
    const shape = SHAPES.has(words[0]) ? t(`shape.${words[0]}`) : words[0];
    return typeof raw.width === "number" && typeof raw.height === "number"
      ? `${shape} ${raw.width}:${raw.height}`
      : shape;
  }
  return words.join(t("separator"));
}

/**
 * 一条 Eagle 规则写成“属性 方法 值”。认不出的属性或方法照 Eagle 存的字写，不丢这一条。
 */
export function describeEagleRule(raw: unknown, { safe }: { safe: boolean }): string {
  const rule = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const property = typeof rule.property === "string" ? rule.property : "";
  const method = typeof rule.method === "string" ? rule.method : "";
  const propertyText = PROPERTIES.has(property) ? t(`property.${property}`) : property;
  let methodText: string;
  if (method === "within") {
    const days = list(rule.value).find((v) => typeof v === "number");
    methodText = typeof days === "number" ? t("method.within", { count: days }) : method;
  } else if (method === "equal" && PICKED.has(property)) {
    methodText = t("method.is");
  } else if (method in METHODS) {
    methodText = t(`method.${METHODS[method]}`);
  } else {
    methodText = method;
  }
  const value = valueText(property, method, rule, safe);
  return [propertyText, methodText, value].filter((part) => part).join(" ");
}
