import { expect, it, vi } from "vitest";
import type { ImportReport } from "../bindings/ImportReport";
import type { ImportItem } from "../bindings/ImportItem";
import { importNotice, summarizeImport } from "./ImportBarParts";

const report = (items: ImportItem[], cancelled = false): ImportReport => ({
  sealedDuplicates: false,
  privateSummary: false,
  trashDuplicates: false,
  items,
  cancelled,
  fromEagle: false,
  eagleMissing: 0,
  eagleRelocations: [],
});
const imported = (n: number): ImportItem[] =>
  Array.from({ length: n }, (_, i) => ({ path: `a${i}.png`, outcome: { kind: "imported", imageId: `i${i}` } }));

it("顺利导入时提示带“打开”，去导入的位置看结果", () => {
  const show = vi.fn();
  const toast = importNotice(report(imported(3)), "图库 / 未归类").toast(vi.fn(), show);
  expect(toast.action).toMatchObject({ label: "打开" });
  toast.action?.onClick();
  expect(show).toHaveBeenCalledTimes(1);
});

it("有要处理的项时仍是“查看”，打开回执", () => {
  const view = vi.fn();
  const items: ImportItem[] = [
    ...imported(1),
    { path: "bad.png", outcome: { kind: "readFailed", reason: { code: "system", detail: "x" } } },
  ];
  const toast = importNotice(report(items), null).toast(view, vi.fn());
  expect(toast.action).toMatchObject({ label: "查看" });
});

it("取消、或者一张也没进来时不带“打开”", () => {
  expect(importNotice(report(imported(2), true), null).toast(vi.fn(), vi.fn()).action).toBeUndefined();
  expect(importNotice(report([]), null).toast(vi.fn(), vi.fn()).action).toBeUndefined();
});

it("只有重复项时提示未导入图片，并可查看回执而不是打开目标", () => {
  const view = vi.fn();
  const show = vi.fn();
  const toast = importNotice(report([{ path: "a.png", outcome: { kind: "merged", imageId: "a" } }]), null).toast(
    view,
    show,
  );
  expect(toast).toMatchObject({ title: "未导入图片", tone: "alert", action: { label: "查看" } });
  toast.action?.onClick();
  expect(view).toHaveBeenCalledTimes(1);
  expect(show).not.toHaveBeenCalled();
});

it("松手直接放进文件夹、只新增了图时，一句话写明张数与去向，“查看”与“撤销”并排", () => {
  const [show, undo] = [vi.fn(), vi.fn()];
  const notice = importNotice(report(imported(12)), "图库 / 人物", [], "人物");
  const toast = notice.toast(vi.fn(), show, undo);
  expect(toast).toMatchObject({ title: "已导入 12 张到 人物", tone: "success", action: { label: "查看" }, undo });
  expect(toast.description).toBeUndefined();
  // 图就在眼前时没有“查看”，只有“撤销”。
  expect(notice.toast(vi.fn(), undefined, undo)).toMatchObject({ action: undefined, undo });
});

it("直接放进文件夹但有重复、失败或封印项时仍列明细，有图进来就能撤销", () => {
  const undo = vi.fn();
  const failed: ImportItem = {
    path: "bad.png",
    outcome: { kind: "readFailed", reason: { code: "system", detail: "x" } },
  };
  const merged: ImportItem = { path: "m.png", outcome: { kind: "merged", imageId: "m" } };
  for (const extra of [failed, merged]) {
    const toast = importNotice(report([...imported(2), extra]), null, [], "人物").toast(vi.fn(), vi.fn(), undo);
    expect(toast).toMatchObject({ title: "导入完成", undo });
    expect(toast.description).toBeTruthy();
  }
  const hidden = { ...report([]), privateSummary: true };
  expect(importNotice(hidden, null, [], "人物").toast(vi.fn(), vi.fn(), undo)).toMatchObject({
    title: "导入完成",
    undo,
  });
  // 一张都没进来：没有可撤销的。
  expect(importNotice(report([failed]), null, [], "人物").toast(vi.fn(), vi.fn(), undo).undo).toBeUndefined();
});

it("不可变报告只分类一次，提示与回执复用数据，仍可变的明细不缓存", () => {
  const r = report(imported(2));
  expect(summarizeImport(r).imported).toBe(2);
  r.items.push({ path: "empty", outcome: { kind: "emptyFile" } });
  const mutable = summarizeImport(r);
  expect(mutable.rejected).toEqual([r.items[2]]);
  for (const item of r.items) {
    Object.freeze(item.outcome);
    Object.freeze(item);
  }
  Object.freeze(r.items);
  Object.freeze(r);
  const summary = summarizeImport(r);
  importNotice(r, null);
  expect(summarizeImport(r)).toBe(summary);
});
