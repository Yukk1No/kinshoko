// 放不下的“任一”长条件：收起按钮写明几项、含义和能放下的标签名，不只是“+n”（#516）。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SearchInput } from "../bindings/SearchInput";
import { i18n } from "../i18n";
import { fakeBackend } from "../test/backend";
import { SearchBox } from "./SearchBox";

const names = ["黑瞳", "棕瞳", "橙瞳", "红瞳", "粉瞳", "紫瞳", "蓝瞳", "水色瞳", "绿瞳", "黄瞳", "灰瞳", "白瞳"];
const anyOf = (count: number, negate = false) => ({
  negate,
  any: names.slice(0, count).map((_, i) => ({ kind: "tag" as const, id: `t${i}`, dismissed: [] })),
});
const sky = { negate: false, any: [{ kind: "text" as const, text: "天空", dismissed: [] }] };
const treeOf = (input: SearchInput): ConditionTree => ({
  conditions: input.conditions.map((c) => ({
    negate: c.negate,
    any: c.any.map((t) =>
      t.kind === "tag"
        ? {
            kind: "tag" as const,
            tag: {
              id: t.id,
              namespace: "general" as const,
              name: names[Number.parseInt(t.id.slice(1), 10)],
              untranslated: false,
              hasExternal: true,
            },
            similar: [],
          }
        : { kind: "text" as const, text: "天空", tags: [], similar: [], ratings: [] },
    ),
  })),
});

let searchWidth = 0;
beforeEach(() => {
  searchWidth = 200;
  fakeBackend.typed();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("search") ? searchWidth : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("is-condition")) return 100;
    return this.classList.contains("k-exact") ? 32 : 0;
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(() => i18n.changeLanguage("zh-CN"));
});

const box = (
  conditions: SearchInput["conditions"],
  { exact = false, tree = treeOf({ conditions, exact }) }: { exact?: boolean; tree?: ConditionTree | null } = {},
) => {
  const onChange = vi.fn();
  const input = { conditions, exact };
  render(
    <SearchBox
      libraryId="L1"
      safe={false}
      generation={0}
      input={input}
      tree={tree}
      showSource={false}
      onChange={onChange}
      onError={() => {}}
    />,
  );
  return onChange;
};
const spoken = names.join(" 或 ");

/** 同一个查找框换条件。 */
const live = (conditions: SearchInput["conditions"]) => {
  const element = (next: SearchInput["conditions"]) => {
    const input = { conditions: next, exact: false };
    return (
      <SearchBox
        libraryId="L1"
        safe={false}
        generation={0}
        input={input}
        tree={treeOf(input)}
        showSource={false}
        onChange={() => {}}
        onError={() => {}}
      />
    );
  };
  const view = render(element(conditions));
  return { view, rerender: (next: SearchInput["conditions"]) => view.rerender(element(next)) };
};

it("收起按钮写明 12 项任一和标签名，读屏读到全部名称，点开仍能看全、去掉", () => {
  const onChange = box([anyOf(12)]);
  const more = screen.getByRole("button", { name: `12 项任一：${spoken}` });
  expect(more.textContent).toContain("12 项任一");
  expect(more.textContent).toContain("黑瞳、棕瞳");
  expect(more.textContent).not.toContain("+");
  fireEvent.click(more);
  const hidden = within(screen.getByRole("dialog", { name: "收起的查找条件" }));
  expect(hidden.getByRole("listitem").textContent).toContain("12 项任一");
  expect(hidden.getByText("白瞳")).toBeTruthy();
  fireEvent.click(hidden.getByRole("button", { name: "去掉这个条件" }));
  expect(onChange).toHaveBeenLastCalledWith({ conditions: [], exact: false });
});

it("排除的长条件写“已排除”，不出现“任一”", () => {
  box([anyOf(12, true)]);
  const more = screen.getByRole("button", { name: `已排除 12 项：${spoken}` });
  expect(more.textContent).toContain("已排除 12 项");
  expect(more.textContent).not.toContain("任一");
  fireEvent.click(more);
  const item = within(screen.getByRole("dialog", { name: "收起的查找条件" })).getByRole("listitem");
  expect(item.textContent).toContain("已排除 12 项");
  expect(item.textContent).not.toContain("任一");
});

it("还有别的收起条件时另写 +n，读屏也读出来", () => {
  searchWidth = 300;
  box([anyOf(12), sky]);
  const more = screen.getByRole("button", { name: `12 项任一：${spoken}；还有 1 个条件` });
  expect(more.textContent).toContain("+1");
});

it("两项任一仍是“+n”", () => {
  box([anyOf(2)]);
  const more = screen.getByRole("button", { name: "还有 1 个条件" });
  expect(more.textContent).toBe("+1");
  fireEvent.click(more);
  const item = within(screen.getByRole("dialog")).getByRole("listitem");
  expect(item.textContent).toContain("2 项任一");
  expect(item.textContent).not.toMatch(/相近标签|精确查找/);
});

it("精确查找只在展开的标签组里写明，文字条件不跟着写", async () => {
  await act(() => i18n.changeLanguage("en"));
  box([anyOf(12), sky], { exact: true });
  fireEvent.click(screen.getByRole("button", { name: /^Any of 12/ }));
  const popup = within(screen.getByRole("dialog"));
  const [tags, text] = popup.getAllByRole("listitem");
  expect(tags.textContent).toContain("Any of 12 Exact search");
  expect(text.textContent).not.toContain("Exact search");
});

it("只数已解析的可见项，按各自的相近标签说明排除范围，打开不改条件", () => {
  const conditions: SearchInput["conditions"] = [anyOf(3, true), anyOf(12)];
  const tree = treeOf({ conditions, exact: false });
  tree.conditions[0].any.pop();
  conditions[0].any.push({ kind: "rating", ratings: ["general"] });
  const term = tree.conditions[0].any[1];
  if (term.kind !== "tag") throw new Error("Expected tag");
  term.similar.push({ tag: { ...term.tag, id: "extra", name: "相近瞳" }, of: ["t1"], source: "builtin" });
  const onChange = box(conditions, { tree });
  fireEvent.click(screen.getByRole("button", { name: /^12 项任一/ }));
  const popup = screen.getByRole("dialog", { description: "各条件需同时符合" });
  const [excluded, included] = within(popup).getAllByRole("listitem");
  expect(excluded.textContent).toContain("已排除 2 项");
  expect(excluded.textContent).toContain("也排除相近标签");
  expect(excluded.textContent).not.toMatch(/任一|橙瞳|相近瞳|分级/);
  expect(included.textContent).not.toMatch(/相近标签|精确查找/);
  expect(onChange).not.toHaveBeenCalled();
});

it("还有条件留在顶栏时，浮层不说已经列全", () => {
  searchWidth = 390;
  box([anyOf(12), anyOf(3), sky]);
  fireEvent.click(screen.getByRole("button", { name: /^3 项任一/ }));
  const popup = within(screen.getByRole("dialog"));
  expect(popup.getAllByRole("listitem")).toHaveLength(2);
  expect(popup.queryByText("各条件需同时符合")).toBeNull();
});

it("只有文字的查找不加标签查找的说明", () => {
  box([sky, { ...sky, negate: true }]);
  fireEvent.click(screen.getByRole("button", { name: "还有 2 个条件" }));
  expect(screen.getByRole("dialog").textContent).not.toContain("各条件需同时符合");
});

it("尚未解析时不说明范围", () => {
  box([anyOf(12), anyOf(2)], { exact: true, tree: null });
  fireEvent.click(screen.getByRole("button", { name: "还有 2 个条件" }));
  expect(screen.getByRole("dialog").textContent).not.toMatch(/同时符合|任一|相近标签|精确查找/);
});

it("放得下时照旧完整列出", () => {
  searchWidth = 900;
  box([anyOf(12)]);
  expect(screen.queryByRole("button", { name: /12 项任一/ })).toBeNull();
  expect(screen.getByText("白瞳")).toBeTruthy();
});

it("英文写 Any of / Excluded", async () => {
  await act(() => i18n.changeLanguage("en"));
  box([anyOf(12, true)]);
  expect(screen.getByRole("button", { name: `Excluded 12: ${names.join(" or ")}` })).toBeTruthy();
});

it("项数随条件增减：减到两项或一项回到原来的写法", () => {
  const { view, rerender } = live([anyOf(12)]);
  rerender([anyOf(11)]);
  expect(view.getByRole("button", { name: /^11 项任一/ })).toBeTruthy();
  for (const count of [2, 1]) {
    rerender([anyOf(count)]);
    expect(view.getByRole("button", { name: "还有 1 个条件" }).textContent).toBe("+1");
  }
});

it("同名标签按两项计、两个都列出", () => {
  const same = { negate: false, any: ["t0", "t0b", "t1"].map((id) => ({ kind: "tag" as const, id, dismissed: [] })) };
  box([same]);
  expect(screen.getByRole("button", { name: "3 项任一：黑瞳 或 黑瞳 或 棕瞳" })).toBeTruthy();
});

it("混合排除时只概括最靠近末尾的长条件，点开各条件的含义分开写，去掉一条不动别的", () => {
  const onChange = box([anyOf(12, true), anyOf(3), sky]);
  const more = screen.getByRole("button", { name: /^3 项任一：黑瞳 或 棕瞳 或 橙瞳；还有 2 个条件$/ });
  fireEvent.click(more);
  const items = within(screen.getByRole("dialog", { name: "收起的查找条件" })).getAllByRole("listitem");
  expect(items[0].textContent).toContain("已排除 12 项");
  expect(items[1].textContent).toContain("3 项任一");
  fireEvent.click(within(items[1]).getByRole("button", { name: "去掉这个条件" }));
  expect(onChange).toHaveBeenLastCalledWith({ conditions: [anyOf(12, true), sky], exact: false });
});

it("相近标签不算进项数和名字；单项带很多相近标签仍是“+n”", () => {
  const similar = [
    {
      tag: { id: "x", namespace: "general" as const, name: "相近瞳", untranslated: false, hasExternal: true },
      source: "builtin" as const,
      of: ["t0"],
    },
  ];
  const widen = (input: SearchInput): ConditionTree => ({
    conditions: treeOf(input).conditions.map((c) => ({
      ...c,
      any: c.any.map((term) => (term.kind === "tag" ? { ...term, similar } : term)),
    })),
  });
  const show = (input: SearchInput) => (
    <SearchBox
      libraryId="L1"
      safe={false}
      generation={0}
      input={input}
      tree={widen(input)}
      showSource={false}
      onChange={() => {}}
      onError={() => {}}
    />
  );
  const view = render(show({ conditions: [anyOf(12)], exact: false }));
  const more = view.getByRole("button", { name: `12 项任一：${spoken}` });
  expect(more.textContent).not.toContain("相近瞳");
  expect(screen.queryByText("含相近标签")).toBeNull();
  fireEvent.click(more);
  const item = within(screen.getByRole("dialog")).getByRole("listitem");
  expect(within(item).getByText("含相近标签")).toBeTruthy();
  expect(item.textContent).not.toContain("相近瞳");
  view.rerender(show({ conditions: [anyOf(1)], exact: false }));
  expect(view.getByRole("button", { name: "还有 1 个条件" }).textContent).toBe("+1");
});

it("正在打字时按下收起按钮不抢走焦点（否则按钮当场变窄，点不中）；不在打字时照常", () => {
  box([anyOf(12), sky]);
  const more = screen.getByRole("button", { name: /^12 项任一/ });
  expect(more.getAttribute("data-count")).toBe("+2");
  expect(fireEvent.mouseDown(more)).toBe(true);
  act(() => screen.getByRole("combobox", { name: "查找参考图" }).focus());
  expect(fireEvent.mouseDown(more)).toBe(false);
});

it.each([
  { negate: false, kind: "tag" },
  { negate: true, kind: "tag" },
  { negate: false, kind: "text" },
  { negate: true, kind: "text" },
])("包含与排除分别统计同一标签和文字，排除为 $negate 的组由 $kind 展开相近标签", ({ negate, kind }) => {
  const conditions = [false, true].map((excluded) => ({
    negate: excluded,
    any: [...anyOf(1).any, ...sky.any],
  }));
  const tree = treeOf({ conditions, exact: false });
  const [tag, text] = tree.conditions[Number(negate)].any;
  if (tag.kind !== "tag" || text.kind !== "text") throw new Error("Expected tag and text");
  const skyTag = { ...tag.tag, id: "sky", name: "天空" };
  text.tags.push(skyTag);
  const term = kind === "tag" ? tag : text;
  term.similar.push({
    tag: { ...tag.tag, id: "extra", name: "相近瞳" },
    of: [kind === "tag" ? tag.tag.id : skyTag.id],
    source: "builtin",
  });
  box(conditions, { tree });
  fireEvent.click(screen.getByRole("button", { name: "还有 2 个条件" }));
  const items = within(screen.getByRole("dialog")).getAllByRole("listitem");
  for (const [i, item] of items.entries()) {
    expect(item.textContent).toContain(i ? "已排除 2 项" : "2 项任一");
    expect(within(item).getByText("黑瞳")).toBeTruthy();
    expect(item.textContent).not.toContain("相近瞳");
    if (i === Number(negate)) expect(item.textContent).toContain(negate ? "也排除相近标签" : "含相近标签");
    else expect(item.textContent).not.toContain("相近标签");
  }
});

it("同名不同 ID 的标签在包含和排除中各列两项", () => {
  const conditions = [false, true].map((negate) => ({
    negate,
    any: ["t0", "t0b"].map((id) => ({ kind: "tag" as const, id, dismissed: [] })),
  }));
  box(conditions, { exact: true });
  fireEvent.click(screen.getByRole("button", { name: "还有 2 个条件" }));
  const items = within(screen.getByRole("dialog")).getAllByRole("listitem");
  expect(items[0].textContent).toContain("2 项任一 精确查找");
  expect(items[1].textContent).toContain("已排除 2 项 精确查找");
  for (const item of items) expect(within(item).getAllByText("黑瞳")).toHaveLength(2);
});
