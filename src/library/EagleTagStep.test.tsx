import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EagleTagMapping } from "../bindings/EagleTagMapping";
import type { TagLabel } from "../bindings/TagLabel";
import { fakeBackend } from "../test/backend";
import { cssRule } from "../ui/cssRule";
import { EagleTagStep } from "./EagleTagStep";
import importCss from "./import.css?raw";

const tag = (id: string, name: string, hasExternal: boolean): TagLabel => ({
  id,
  namespace: "general",
  name,
  untranslated: false,
  hasExternal,
});

const mapping: EagleTagMapping = {
  matched: [
    { tag: tag("t-blue", "蓝瞳", true), count: 5, external: ["blue_eyes"], basis: "name", mergedInto: null },
    {
      tag: tag("t-raw", "blue eyes", false),
      count: 5,
      external: ["blue_eyes"],
      basis: "name",
      mergedInto: tag("t-blue", "蓝瞳", true),
    },
  ],
  unmatched: [
    { tag: tag("t-aqua", "水色", false), count: 3, candidates: [] },
    { tag: tag("t-own", "自造", false), count: 1, candidates: [] },
  ],
  vocabularySize: 1200,
};

function backend() {
  return fakeBackend.typed({
    eagle_tag_mapping: mapping,
    external_suggestions: ["aqua_eyes"],
    map_tag_external: { external: "aqua_eyes", known: true, mergedInto: null },
  });
}

describe("迁入向导：标签的外部对应", () => {
  it("列出没对上的标签，没有外部对应的带提示图标", async () => {
    backend();
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const list = await screen.findByRole("list", { name: "未匹配外部对应的标签" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getAllByRole("img", { name: "没有外部对应，不参与内置相近标签" })).toHaveLength(2);
    expect(screen.getByText(/已自动匹配 2 个标签/)).toBeTruthy();
  });

  it("外部对应已属于另一个标签的 Eagle 标签注明已并入它", async () => {
    backend();
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const list = await screen.findByRole("list", { name: "已并入其他标签" });
    expect(within(list).getByText("blue eyes 已并入 蓝瞳")).toBeTruthy();
  });

  it("画师给一个标签补上外部对应，它从列表中移除", async () => {
    const fake = backend();
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const input = await screen.findByRole("combobox", { name: "水色 的外部对应" });
    fireEvent.change(input, { target: { value: "Aqua Eyes" } });
    fireEvent.click(screen.getByRole("button", { name: "补上 水色 的外部对应" }));

    expect(await screen.findByText(/水色 → aqua_eyes/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "水色 的外部对应" })).toBeNull();
    expect(fake.calls()).toContainEqual({
      command: "map_tag_external",
      args: { libraryId: "L1", tagId: "t-aqua", external: "Aqua Eyes" },
    });
  });

  it("补上外部对应失败时，界面上能看到标签名和后端给的说明", async () => {
    fakeBackend.typed({
      eagle_tag_mapping: mapping,
      external_suggestions: [],
      map_tag_external: () => {
        throw { code: "unknownTag" };
      },
    });
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const input = await screen.findByRole("combobox", { name: "水色 的外部对应" });
    fireEvent.change(input, { target: { value: "Aqua Eyes" } });
    fireEvent.click(screen.getByRole("button", { name: "补上 水色 的外部对应" }));

    expect(await screen.findByText("无法给 水色 补上外部对应：图库中没有这个标签")).toBeTruthy();
  });

  it("连续输入只在最后一次输入 80 ms 后联想，跳过时取消等候中的请求", async () => {
    const fake = backend();
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);
    const input = await screen.findByRole("combobox", { name: "水色 的外部对应" });
    vi.useFakeTimers();
    try {
      fireEvent.change(input, { target: { value: "a" } });
      await act(() => vi.advanceTimersByTimeAsync(40));
      fireEvent.change(input, { target: { value: "aqua" } });
      await act(() => vi.advanceTimersByTimeAsync(79));
      expect(fake.calls("external_suggestions")).toHaveLength(0);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(fake.calls("external_suggestions")).toEqual([
        { command: "external_suggestions", args: { text: "aqua", limit: 8 } },
      ]);
      fireEvent.change(input, { target: { value: "blue" } });
      fireEvent.click(screen.getByRole("button", { name: "跳过 水色" }));
      await act(() => vi.advanceTimersByTimeAsync(80));
      expect(fake.calls("external_suggestions")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("迟到的联想不能替换新候选或改变回车补上的对应", async () => {
    const fake = backend();
    const old = Promise.withResolvers<string[]>();
    fake.on("external_suggestions", ({ text }) => (text === "blue" ? old.promise : ["aqua_eyes"]));
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);
    const input = await screen.findByRole("combobox", { name: "水色 的外部对应" });
    input.focus();
    fireEvent.change(input, { target: { value: "blue" } });
    await waitFor(() => expect(fake.calls("external_suggestions")).toHaveLength(1));
    fireEvent.change(input, { target: { value: "aqua" } });
    await screen.findByRole("option", { name: "aqua_eyes" });
    await act(async () => old.resolve(["blue_eyes"]));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText(/水色 → aqua_eyes/);
    expect(fake.calls("map_tag_external")).toEqual([
      { command: "map_tag_external", args: { libraryId: "L1", tagId: "t-aqua", external: "aqua_eyes" } },
    ]);
  });

  it("清空时立即恢复迁入候选，忽略迟到的联想", async () => {
    const old = Promise.withResolvers<string[]>();
    const fake = fakeBackend.typed({
      eagle_tag_mapping: {
        ...mapping,
        unmatched: [{ ...mapping.unmatched[0], candidates: ["aqua", "aqua_eyes"] }],
      },
      external_suggestions: () => old.promise,
    });
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);
    const input = await screen.findByRole("combobox", { name: "水色 的外部对应" });
    input.focus();
    fireEvent.change(input, { target: { value: "blue" } });
    await waitFor(() => expect(fake.calls("external_suggestions")).toHaveLength(1));
    fireEvent.change(input, { target: { value: "" } });
    await screen.findByRole("option", { name: "aqua_eyes" });
    await act(async () => old.resolve(["blue_eyes"]));
    expect(screen.queryByRole("option", { name: "blue_eyes" })).toBeNull();
    expect(screen.getByRole("option", { name: "aqua_eyes" })).toBeTruthy();
  });

  it("用 ↓ 高亮一个候选再回车，只补上这一个，不再另按输入补一次", async () => {
    const fake = backend();
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const input = await screen.findByRole("combobox", { name: "水色 的外部对应" });
    input.focus();
    fireEvent.change(input, { target: { value: "aqua" } });
    await screen.findByRole("option", { name: "aqua_eyes" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(await screen.findByText(/水色 → aqua_eyes/)).toBeTruthy();
    expect(fake.calls("map_tag_external")).toEqual([
      { command: "map_tag_external", args: { libraryId: "L1", tagId: "t-aqua", external: "aqua_eyes" } },
    ]);
  });

  it("可以逐个跳过，也可以全部跳过", async () => {
    backend();
    let closed = false;
    render(<EagleTagStep libraryId="L1" onClose={() => (closed = true)} />);

    fireEvent.click(await screen.findByRole("button", { name: "跳过 自造" }));
    expect(screen.queryByRole("combobox", { name: "自造 的外部对应" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "水色 的外部对应" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "全部跳过" }));
    expect(closed).toBe(true);
  });

  it("是一个有标题的对话框：摘要作说明，全部跳过 / 完成在底栏右下", async () => {
    backend();
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const dialog = await screen.findByRole("dialog", { name: "标签的外部对应" });
    expect(await within(dialog).findByText("已自动匹配 2 个标签，2 个未匹配")).toBeTruthy();
    const footer = dialog.querySelector(".k-dialog-foot") as HTMLElement;
    const skipAll = within(footer).getByRole("button", { name: "全部跳过" });
    expect(skipAll.className).toBe("k-btn is-quiet");
    expect(dialog.querySelector(".k-dialog-body")?.contains(skipAll)).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "跳过 水色" }));
    fireEvent.click(screen.getByRole("button", { name: "跳过 自造" }));
    expect(within(footer).getByRole("button", { name: "完成" })).toBeTruthy();
  });

  it("每行的跳过是无框短文字按钮，读屏名称带标签名；补上仍是文字按钮", async () => {
    backend();
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const skip = await screen.findByRole("button", { name: "跳过 水色" });
    expect(skip.classList.contains("k-icon-btn")).toBe(false);
    expect(skip.classList.contains("is-quiet")).toBe(true);
    expect(skip.textContent?.trim()).toBe("跳过");
    expect(skip.querySelector("svg")).toBeNull();
    expect(screen.getByRole("button", { name: "补上 水色 的外部对应" }).textContent).toBe("补上");
  });

  it("底栏一处主操作，旁边说明跳过也会保留标签；都处理完后不再说明", async () => {
    backend();
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const dialog = await screen.findByRole("dialog", { name: "标签的外部对应" });
    const footer = dialog.querySelector(".k-dialog-foot") as HTMLElement;
    await within(footer).findByRole("button", { name: "全部跳过" });
    expect(within(footer).getAllByRole("button")).toHaveLength(1);
    expect(within(footer).getByText("跳过也会保留标签")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "跳过 水色" }));
    fireEvent.click(screen.getByRole("button", { name: "跳过 自造" }));
    expect(within(footer).getByRole("button", { name: "完成" })).toBeTruthy();
    expect(within(footer).queryByText("跳过也会保留标签")).toBeNull();
  });

  it("已并入的说明是次要文字，只有还要选的提示用强调色", async () => {
    fakeBackend.typed({
      eagle_tag_mapping: {
        ...mapping,
        unmatched: [{ tag: tag("t-sun", "夕阳", false), count: 4, candidates: ["sunset", "sunset_sky"] }],
      },
      external_suggestions: [],
    });
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const merged = await screen.findByRole("list", { name: "已并入其他标签" });
    const reason = within(merged).getByText("两边对应同一个外部名称，本来就是同一个标签");
    expect(reason.classList.contains("eagle-tag-pending")).toBe(false);
    const ask = screen.getByText("匹配到多个外部名称，请选一个");
    expect(ask.classList.contains("eagle-tag-pending")).toBe(true);

    expect(cssRule(importCss, ".eagle-tag-step .import-report-reason").color).toBe("var(--ink-2)");
    expect(cssRule(importCss, ".eagle-tag-step .eagle-tag-pending").color).toBe("var(--accent-strong)");
  });

  it("多个候选时输入框右端有展开箭头，点它只列出候选，选一个就直接补上", async () => {
    const fake = fakeBackend.typed({
      eagle_tag_mapping: {
        ...mapping,
        unmatched: [
          { tag: tag("t-sun", "夕阳", false), count: 4, candidates: ["sunset", "sunset_sky"] },
          { tag: tag("t-own", "自造", false), count: 1, candidates: [] },
        ],
      },
      external_suggestions: [],
      map_tag_external: { external: "sunset_sky", known: true, mergedInto: null },
    });
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const input = await screen.findByRole("combobox", { name: "夕阳 的外部对应" });
    expect((input as HTMLInputElement).value).toBe("sunset");
    expect(screen.queryByRole("button", { name: "查看 自造 匹配到的外部名称" })).toBeNull();

    const toggle = screen.getByRole("button", { name: "查看 夕阳 匹配到的外部名称" });
    expect(toggle.closest(".eagle-tag-controls .k-input")).not.toBeNull();
    fireEvent.click(toggle);
    expect(document.activeElement).toBe(input);
    const option = await screen.findByRole("option", { name: "sunset_sky" });
    expect(fake.calls("map_tag_external")).toEqual([]);

    fireEvent.click(option);
    expect(await screen.findByText(/夕阳 → sunset_sky/)).toBeTruthy();
    expect(fake.calls("map_tag_external")).toEqual([
      { command: "map_tag_external", args: { libraryId: "L1", tagId: "t-sun", external: "sunset_sky" } },
    ]);
  });

  it("关着时不去读取标签对应", async () => {
    const fake = backend();
    render(<EagleTagStep open={false} libraryId="L1" onClose={() => {}} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.calls("eagle_tag_mapping")).toEqual([]);
  });

  it("超长 Eagle 标签名走截断名称组件，且与输入区拆开排布", async () => {
    const longName = "eagle_source_tag_with_more_than_sixty_characters_for_mapping_test_01";
    fakeBackend.typed({
      eagle_tag_mapping: {
        ...mapping,
        unmatched: [{ tag: tag("t-long", longName, false), count: 12, candidates: ["a", "b"] }],
      },
      external_suggestions: [],
    });
    render(<EagleTagStep libraryId="L1" onClose={() => {}} />);

    const list = await screen.findByRole("list", { name: "未匹配外部对应的标签" });
    const row = within(list).getByRole("listitem");
    expect(row.classList.contains("eagle-tag-row")).toBe(true);
    expect(row.querySelector(".eagle-tag-info .k-name")?.textContent).toBe(longName);

    const controls = row.querySelector(".eagle-tag-controls");
    expect(controls).not.toBeNull();
    expect(within(controls as HTMLElement).getByRole("combobox", { name: `${longName} 的外部对应` })).toBeTruthy();
    expect(within(controls as HTMLElement).getByRole("button", { name: `补上 ${longName} 的外部对应` })).toBeTruthy();
    expect(within(controls as HTMLElement).getByRole("button", { name: `跳过 ${longName}` })).toBeTruthy();
  });

  it("名称列约 168 px、列距 12 px、输入和按钮至少 280 px；窄时整组上下排", () => {
    expect(cssRule(importCss, ".eagle-tag-rows")["container-type"]).toBe("inline-size");

    const row = cssRule(importCss, ".eagle-tag-step .eagle-tag-row");
    expect(row.display).toBe("grid");
    expect(row["grid-template-columns"]).toBe("minmax(0, 1fr)");
    expect(row.gap).toBe("6px 12px");
    expect(importCss).toMatch(
      /@container \(min-width: 460px\) \{\s*\.eagle-tag-step \.eagle-tag-row \{\s*grid-template-columns: 168px minmax\(280px, 1fr\);/,
    );

    const info = cssRule(importCss, ".eagle-tag-info");
    // 名称和张数一行，原因另起一行
    expect(info["flex-direction"]).toBe("column");
    expect(info["min-width"]).toBe("0");

    const combo = cssRule(importCss, ".eagle-tag-controls > .k-combo");
    expect(Number.parseInt(combo["min-width"], 10)).toBeGreaterThanOrEqual(140);
  });
});
