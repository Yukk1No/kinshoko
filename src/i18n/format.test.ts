import { describe, expect, it } from "vitest";
import { formatBytes, formatDayRange, formatMoment, formatPercent, percentOf } from "./format";
import { i18n } from "./instance";

describe("字节数", () => {
  it.each([
    [0, "0 B"],
    [512, "512 B"],
    [1536, "1.5 KB"],
    [30 * 1024 * 1024, "30 MB"],
    [992_916_002, "947 MB"],
    [8123.4 * 1024 * 1024, "7.9 GB"],
    [1024 * 1024 - 1, "1 MB"],
  ])("%s → %s", (bytes, text) => expect(formatBytes(bytes)).toBe(text));
});

describe("百分比", () => {
  it.each([1024 ** 3, Number.MAX_SAFE_INTEGER])("总数为 %s 时，差一个字节仍未完成", (total) => {
    expect(percentOf(total - 1, total)).toBe(99);
    expect(percentOf(total, total)).toBe(100);
  });

  it("浮点纠偏保留整数百分点，但不提前显示完成", () => {
    expect(percentOf(29, 100)).toBe(29);
    expect(percentOf(2, 3)).toBe(66);
    expect(formatPercent(1 - Number.EPSILON)).toBe("99%");
    expect(formatPercent(1)).toBe("100%");
  });

  it("负数或非有限值显示为 0", () => {
    expect(percentOf(-1, 10)).toBe(0);
    expect(percentOf(1, -10)).toBe(0);
    for (const invalid of [NaN, Infinity, -Infinity]) {
      expect(percentOf(invalid, 10)).toBe(0);
      expect(percentOf(1, invalid)).toBe(0);
    }
  });

  it("夹在 0–100，总数为 0 时为 0", () => {
    expect(percentOf(5, 0)).toBe(0);
    expect(percentOf(12, 10)).toBe(100);
    expect(percentOf(999, 1000)).toBe(99);
    expect(formatPercent(0.87)).toBe("87%");
    expect(formatPercent(1.4)).toBe("100%");
  });
});

describe("日期时间", () => {
  const now = new Date(2026, 9, 10, 14, 40).getTime();
  it("今年不带年份，当天可只显示时间", () => {
    expect(formatMoment(new Date(2026, 2, 5, 9, 5).getTime(), { now })).toBe("3月5日 09:05");
    expect(formatMoment(new Date(2025, 2, 5, 9, 5).getTime(), { now })).toBe("2025年3月5日 09:05");
    expect(formatMoment(new Date(2026, 9, 10, 9, 5).getTime(), { now, todayAsTime: true })).toBe("09:05");
  });
  it("按记录时的时区偏移", () => {
    expect(formatMoment(Date.UTC(2026, 9, 5, 0, 0), { now, offsetMinutes: 480 })).toBe("10月5日 08:00");
  });
});

describe("一段日期", () => {
  const now = new Date(2026, 9, 10, 14, 40).getTime();
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 9).getTime();
  it.each([
    [at(2026, 3, 5), at(2026, 3, 5), "3月5日"],
    [at(2026, 3, 5), at(2026, 3, 9), "3月5日 – 9日"],
    [at(2026, 3, 30), at(2026, 4, 2), "3月30日 – 4月2日"],
    [at(2025, 3, 5), at(2025, 3, 9), "2025年3月5日 – 9日"],
    [at(2025, 12, 30), at(2026, 1, 2), "2025年12月30日 – 1月2日"],
  ])("同一天只写一次，同月只写日，往年带年份：%#", (from, to, text) => {
    expect(formatDayRange(from, to, { now })).toBe(text);
  });
  it("英文界面照英文的写法", async () => {
    await i18n.changeLanguage("en");
    const text = formatDayRange(at(2026, 3, 5), at(2026, 3, 9), { now });
    await i18n.changeLanguage("zh-CN");
    expect(text.replace(/\s/g, " ")).toBe("Mar 5 – 9");
  });
});
