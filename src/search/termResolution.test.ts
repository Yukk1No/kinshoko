import { describe, expect, it } from "vitest";
import type { Condition } from "../bindings/Condition";
import { resolvedTerm, tagInput } from "./termResolution";

describe("resolvedTerm 对上智能文件夹带进来的项", () => {
  // 两段收进时间任一：各自对上自己的上下界，不都对上第一段。
  const condition: Condition = {
    negate: false,
    any: [
      { kind: "collected", after: 100, before: 200 },
      { kind: "collected", after: 300, before: 400 },
      { kind: "folder", id: "P", libraryId: "L1" },
      { kind: "sourceLink", text: "pixiv" },
    ],
  };

  it("定好的日期范围按上下界对上", () => {
    expect(resolvedTerm(condition, { kind: "collected", after: 300, before: 400 })).toBe(condition.any[1]);
    expect(resolvedTerm(condition, { kind: "collected", after: 100, before: 200 })).toBe(condition.any[0]);
    expect(resolvedTerm(condition, { kind: "collected", after: 100 })).toBeUndefined();
  });

  it("“最近几天”对上解析出的只有下界的一项", () => {
    const recent: Condition = { negate: false, any: [{ kind: "collected", after: 5 }] };
    expect(resolvedTerm(recent, { kind: "collected", withinDays: 7 })).toBe(recent.any[0]);
    expect(resolvedTerm(condition, { kind: "collected", withinDays: 7 })).toBeUndefined();
    // 带上界的“最近几天”：上界照原样带过来。
    const capped: Condition = { negate: false, any: [{ kind: "collected", after: 5, before: 400 }] };
    expect(resolvedTerm(capped, { kind: "collected", withinDays: 7, before: 400 })).toBe(capped.any[0]);
  });

  it("文件夹按 id、来源链接按文字对上", () => {
    expect(resolvedTerm(condition, { kind: "folder", id: "P" })).toBe(condition.any[2]);
    expect(resolvedTerm(condition, { kind: "sourceLink", text: "pixiv" })).toBe(condition.any[3]);
    expect(resolvedTerm(condition, { kind: "folder", id: "Q" })).toBeUndefined();
  });
});

describe("tag alternatives", () => {
  const tag = (id: string, name = id) => ({
    kind: "tag" as const,
    tag: { id, name, namespace: "general" as const, untranslated: false, hasExternal: false },
    similar: [],
  });

  it("keeps the first matching tag, isolates refreshed trees and ignores missing IDs", () => {
    const first = tag("a");
    const condition: Condition = {
      negate: true,
      any: [{ kind: "folder", id: "a" }, first, tag("a", "duplicate"), tag("b")],
    };
    expect(resolvedTerm(condition, tagInput("a"))).toBe(first);
    expect(resolvedTerm(condition, tagInput("missing"))).toBeUndefined();
    expect(resolvedTerm(condition, { kind: "folder", id: "a" })).toBe(condition.any[0]);
    const updated = tag("a", "renamed");
    const refreshed = { ...condition, any: [updated] };
    expect(resolvedTerm(refreshed, tagInput("a"))).toBe(updated);
    expect(resolvedTerm(refreshed, tagInput("b"))).toBeUndefined();
    expect(resolvedTerm(condition, tagInput("a"))).toBe(first);
  });

  it("reads tag IDs linearly across the summary and chips of a large group", () => {
    let reads = 0;
    const any = Array.from({ length: 5000 }, (_, i) => {
      const item = tag(String(i));
      Object.defineProperty(item.tag, "id", {
        get() {
          reads++;
          return String(i);
        },
      });
      return item;
    });
    const condition = { any, negate: false };
    const inputs = any.map((_, i) => tagInput(String(i)));
    for (let pass = 0; pass < 2; pass++) {
      expect(inputs.every((input, i) => resolvedTerm(condition, input) === any[i])).toBe(true);
    }
    expect(reads).toBeLessThanOrEqual(any.length * 2);
  });
});
