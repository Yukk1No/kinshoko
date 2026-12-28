import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Candidate } from "../bindings/Candidate";
import type { TagLabel } from "../bindings/TagLabel";
import { fakeBackend } from "../test/backend";
import { parseTyped, TagPanel } from "./TagPanel";

const tag = (id: string, name: string): TagLabel => ({
  id,
  namespace: "general",
  name,
  untranslated: false,
  hasExternal: true,
});

// 添加标签的候选（设计系统 Combobox）：已经有的标签不列，但不能占掉候选的名额。
it("已经有的标签排在前面时，仍列满其余匹配的标签", async () => {
  const assigned = ["猫耳", "猫尾"].map((name, i) => tag(`has-${i}`, name));
  const others = Array.from({ length: 9 }, (_, i) => tag(`t-${i}`, `猫${i}`));
  const limits: number[] = [];
  fakeBackend.typed({
    catalog_image_tags: {
      image: { imageId: "a", rejected: [], tags: assigned.map((t) => ({ tag: t, origins: [{ kind: "manual" }] })) },
      identities: [],
    },
    workspace_library_candidates: (args) => {
      const { limit } = args as { limit: number };
      limits.push(limit);
      return [...assigned, ...others].slice(0, limit).map((t, i) => ({ tag: t, via: null, count: 20 - i }));
    },
  });
  render(<TagPanel libraryId="L1" ids={["a"]} safe={false} generation={0} onError={() => {}} />);
  await screen.findByRole("list", { name: "有效标签" });
  const input = screen.getByRole("combobox", { name: "标签名" });
  input.focus();
  fireEvent.change(input, { target: { value: "猫" } });

  const list = await screen.findByRole("listbox", { name: "标签名" });
  await within(list).findByRole("option", { name: /猫7/ });
  const names = within(list)
    .getAllByRole("option")
    .map((o) => o.textContent);
  expect(names.filter((n) => /猫耳|猫尾/.test(n ?? ""))).toEqual([]);
  expect(names.filter((n) => /^猫\d/.test(n ?? ""))).toHaveLength(8);
  expect(limits.at(-1)).toBe(10);
});

// 添加标签只有一个输入框（设计系统 Combobox）：不另放按钮行；排除在候选行尾，类别在新建项上选或写在名称前。
describe("添加标签的输入框", () => {
  const setup = (ids: string[]) => {
    const edits: unknown[] = [];
    const limits: number[] = [];
    const backend = fakeBackend.typed({
      catalog_image_tags: { image: { imageId: "a", rejected: [], tags: [] }, identities: [] },
      workspace_library_candidates: (args) => {
        const { text, limit } = args as { text: string; limit: number };
        limits.push(limit);
        return [tag("t-cat", "猫"), { ...tag("t-artist", "某某"), namespace: "artist" as const }]
          .filter((t) => t.name.includes(text.trim()))
          .map((t) => ({ tag: t, via: null, count: 3 }));
      },
      edit_tags: (args) => {
        edits.push((args as { edits: unknown[] }).edits[0]);
        return null;
      },
    });
    const onError = vi.fn();
    const panel = (generation: number, selected = ids) => (
      <TagPanel libraryId="L1" ids={selected} safe={false} generation={generation} onError={onError} />
    );
    const { rerender } = render(panel(0));
    const input = screen.getByRole<HTMLInputElement>("combobox", { name: "标签名" });
    const type = async (value: string) => {
      input.focus();
      fireEvent.change(input, { target: { value } });
      return screen.findByRole("listbox", { name: "标签名" });
    };
    const startRead = async (value: string) => {
      const read = Promise.withResolvers<Candidate[]>();
      backend.on("workspace_library_candidates", () => read.promise);
      input.focus();
      fireEvent.change(input, { target: { value } });
      await waitFor(() => expect(backend.calls("workspace_library_candidates").at(-1)?.args.text).toBe(value));
      return read;
    };
    return {
      backend,
      edits,
      limits,
      input,
      type,
      startRead,
      onError,
      switchImage: () => rerender(panel(0, ["b"])),
      refresh: () => rerender(panel(1)),
    };
  };

  it.each(["换图", "原图", "继续输入"])("回车后%s，写入失败仍报告，只恢复未继续编辑的原图草稿", async (mode) => {
    const { backend, input, type, onError, switchImage } = setup(["a"]);
    const write = Promise.withResolvers<null>();
    backend.on("edit_tags", () => write.promise);
    const row = await within(await type("新人")).findByRole("option", { name: /^新建/ });
    fireEvent.click(within(row).getByRole("radio", { name: "作者" }));
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("");
    if (mode === "换图") switchImage();
    if (mode === "继续输入") await type("新草稿");
    const error = { code: "libraryMoveBusy" };
    await act(async () => write.reject(error));
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(error));
    expect(input.value).toBe(mode === "换图" ? "" : mode === "原图" ? "新人" : "新草稿");
    if (mode === "原图") {
      input.blur();
      input.focus();
      expect((await screen.findByRole("radio", { checked: true })).textContent).toBe("作者");
    }
  });

  it.each([{}, { altKey: true }, { shiftKey: true }])("候选读取失败后回车不按名称修改标签 %j", async (keys) => {
    const { backend, input, startRead } = setup(["a", "b"]);
    const read = await startRead("猫");
    await act(async () => read.reject({ code: "libraryMoveBusy" }));

    expect((await screen.findByRole("alert")).textContent).toBe("无法读取标签：图库正在使用中，请稍后再试");
    expect(screen.queryByRole("option", { name: /^新建/ })).toBeNull();
    expect(screen.queryByText("没有匹配的标签")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter", ...keys });
    expect(backend.calls("edit_tags")).toEqual([]);
    expect(input.value).toBe("猫");
  });

  it("清空再输入同一个词时不复用上次的失败，恢复后只提交一次", async () => {
    const { backend, edits, input, startRead } = setup(["a", "b"]);
    const read = await startRead("猫");
    await act(async () => read.reject({ code: "libraryMoveBusy" }));
    await screen.findByRole("alert");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "" } });
    backend.on("workspace_library_candidates", [{ tag: tag("local-cat", "猫"), via: null, count: 1 }]);
    fireEvent.change(input, { target: { value: "猫" } });
    expect(screen.queryByRole("alert")).toBeNull();
    await screen.findByRole("option", { name: /猫/ });
    expect(edits).toEqual([]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toEqual([{ kind: "add", tag: { kind: "id", id: "local-cat" } }]);
  });

  it("视角过期时静默作废，换代读到候选后只按选中的库内身份提交一次", async () => {
    const { backend, edits, input, startRead, onError, refresh } = setup(["a"]);
    const read = await startRead("猫");
    await act(async () => read.reject({ code: "lensChanged" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    expect(screen.queryByText("没有匹配的标签")).toBeNull();
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toEqual([]);
    backend.on("workspace_library_candidates", [{ tag: tag("local-cat", "猫"), via: null, count: 1 }]);
    refresh();
    await screen.findByRole("option", { name: /猫/ });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toEqual([{ kind: "add", tag: { kind: "id", id: "local-cat" } }]);
  });

  it("旧查询的失败不覆盖后到的输入", async () => {
    const { edits, input, startRead, onError } = setup(["a", "b"]);
    const old = await startRead("猫");
    const next = await startRead("猫耳");
    await act(async () => next.resolve([{ tag: tag("ears", "猫耳"), via: null, count: 1 }]));
    await act(async () => old.reject({ code: "libraryMoveBusy" }));
    expect(onError).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    await screen.findByRole("option", { name: /猫耳/ });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toEqual([{ kind: "add", tag: { kind: "id", id: "ears" } }]);
  });

  it("成功读到空列表才给出新建项，回车按名称添加一次", async () => {
    const { edits, input, startRead } = setup(["a"]);
    const read = await startRead("猫");
    expect(screen.queryByText("没有匹配的标签")).toBeNull();
    expect(screen.queryByRole("option")).toBeNull();
    await act(async () => read.resolve([]));
    await screen.findByRole("option", { name: /^新建“猫”/ });
    expect(screen.getByText("没有匹配的标签")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toEqual([{ kind: "add", tag: { kind: "named", namespace: "general", name: "猫", lang: "zh-CN" } }]);
  });

  it.each([
    { kind: "add", keys: {} },
    { kind: "reject", keys: { altKey: true } },
    { kind: "clear", keys: { shiftKey: true } },
  ])("等候选时仍能回车按名称操作，迟到的候选不重复提交（$kind）", async ({ kind, keys }) => {
    const { edits, input, startRead } = setup(["a", "b"]);
    const read = await startRead("猫");
    fireEvent.keyDown(input, { key: "Enter", ...keys });
    await act(async () => read.resolve([{ tag: tag("t-cat", "猫"), via: null, count: 3 }]));
    expect(edits).toEqual([{ kind, tag: { kind: "named", namespace: "general", name: "猫", lang: "zh-CN" } }]);
    expect(input.value).toBe("");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("候选行尾的“排除”否决这个标签，Alt+回车同样排除", async () => {
    const { edits, input, type } = setup(["a"]);
    const list = await type("猫");
    fireEvent.click(await within(list).findByRole("button", { name: "排除“猫”" }));
    await waitFor(() => expect(edits).toEqual([{ kind: "reject", tag: { kind: "id", id: "t-cat" } }]));
    expect(within(list).queryByRole("button", { name: "把“猫”改回自动" })).toBeNull();

    await within(await type("猫")).findByRole("option", { name: /猫/ });
    fireEvent.keyDown(input, { key: "Enter", altKey: true });
    await waitFor(() => expect(edits).toHaveLength(2));
    expect(edits[1]).toEqual({ kind: "reject", tag: { kind: "id", id: "t-cat" } });
  });

  it("选了几张时候选行尾还有“改回自动”", async () => {
    const { edits, type } = setup(["a", "b"]);
    const list = await type("猫");
    fireEvent.click(await within(list).findByRole("button", { name: "把“猫”改回自动" }));
    await waitFor(() => expect(edits).toEqual([{ kind: "clear", tag: { kind: "id", id: "t-cat" } }]));
  });

  it("选了几张时新建项上也能按输入的名称改回自动（在所有图上都被排除的标签不在候选里）", async () => {
    const { edits, type } = setup(["a", "b"]);
    const list = await type("眼镜");
    const row = await within(list).findByRole("option", { name: /^新建“眼镜”/ });
    fireEvent.click(within(row).getByRole("button", { name: "把“眼镜”改回自动" }));
    await waitFor(() =>
      expect(edits).toEqual([
        { kind: "clear", tag: { kind: "named", namespace: "general", name: "眼镜", lang: "zh-CN" } },
      ]),
    );
  });

  it("键盘：Shift+回车改回自动，候选行与新建项都可以", async () => {
    const { edits, input, type } = setup(["a", "b"]);
    await within(await type("猫")).findByRole("option", { name: /猫/ });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    await waitFor(() => expect(edits).toEqual([{ kind: "clear", tag: { kind: "id", id: "t-cat" } }]));
    await within(await type("眼镜")).findByRole("option", { name: /^新建“眼镜”/ });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    await waitFor(() => expect(edits).toHaveLength(2));
    expect(edits[1]).toEqual({
      kind: "clear",
      tag: { kind: "named", namespace: "general", name: "眼镜", lang: "zh-CN" },
    });
  });

  it("写了类别前缀时多取候选再按类别筛，不被别的类别挤掉", async () => {
    const { limits, type } = setup(["a"]);
    await within(await type("猫")).findByRole("option", { name: /猫/ });
    expect(limits.at(-1)).toBe(8);
    await within(await type("作者：某")).findByRole("option", { name: /某某/ });
    expect(limits.at(-1)).toBeGreaterThanOrEqual(500);
  });

  it("名称前写类别（作者：）就按这个类别新建，候选也只列这个类别；选过的类别只管一次", async () => {
    const { edits, type } = setup(["a"]);
    let list = await type("作者：新人");
    const row = await within(list).findByRole("option", { name: /^新建“新人”/ });
    expect(within(row).getByRole("radio", { checked: true }).textContent).toBe("作者");
    fireEvent.click(row);
    await waitFor(() =>
      expect(edits).toEqual([
        { kind: "add", tag: { kind: "named", namespace: "artist", name: "新人", lang: "zh-CN" } },
      ]),
    );

    // 写了“作者：某某”就是已有的作者标签，不给新建项；不写类别时一般的“某某”可以新建。
    list = await type("作者:某某");
    await within(list).findByRole("option", { name: /某某/ });
    expect(within(list).queryByRole("option", { name: /^新建/ })).toBeNull();
    list = await type("某某");
    const plain = await within(list).findByRole("option", { name: /^新建“某某”/ });
    expect(within(plain).getByRole("radio", { checked: true }).textContent).toBe("一般");
  });
});

it("parseTyped 认全角、半角冒号，不分大小写；不写类别时原样返回", () => {
  const prefix = (ns: string) => ({ general: "", artist: "作者：", character: "角色：", work: "作品：" })[ns]!;
  expect(parseTyped(" 角色：初音 ", prefix)).toEqual({ namespace: "character", name: "初音" });
  expect(parseTyped("作品:某作", prefix)).toEqual({ namespace: "work", name: "某作" });
  expect(parseTyped("作者", prefix)).toEqual({ namespace: null, name: "作者" });
  expect(parseTyped("artist: X", (ns) => (ns === "artist" ? "Artist: " : ""))).toEqual({
    namespace: "artist",
    name: "X",
  });
});
