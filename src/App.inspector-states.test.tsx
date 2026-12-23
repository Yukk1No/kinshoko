// 详情面板随选择显示的几种内容：一张、几张、跨图库、没有选中。
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TagLabel } from "./bindings/TagLabel";
import { backend, clean, library, sent, wallPage, page, tags } from "./App.fixtures";
import { App } from "./App";
import { panel, shows, start, tile } from "./App.inspector.fixtures";
import { render } from "@testing-library/react";
import { pickerNames } from "./test/picker";
import { chooseValue } from "./test/select";

// 带上位置：jsdom 里不写坐标的点击都落在 (0, 0)，紧接着点别处会被当成在这张图上双击。
const add = (id: string) => fireEvent.click(tile(id), { ctrlKey: true, clientX: 40, clientY: 40 });
const inside = () => within(panel()!);

it("选中一张：最上面是这张图，钉住和加入参考组都作用于它", async () => {
  await start();
  fireEvent.click(tile("a1"));
  await shows("L1/i1");
  const image = await inside().findByRole("img", { name: "L1/i1" });
  expect(image.getAttribute("src")).toContain("L1/i1/");
  expect(inside().getByRole("button", { name: "看大图" }).contains(image)).toBe(true);
  expect(inside().getByRole("button", { name: "钉住" })).toBeTruthy();
  fireEvent.click(inside().getByRole("button", { name: "加入参考组" }));
  expect(await screen.findByRole("menu")).toBeTruthy();
});

const groups = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `g${i}`,
    name: `参考组 ${i}`,
    memberCount: i,
    libraryIds: ["L1"],
    createdAt: 0,
    updatedAt: 0,
    problem: null,
  }));

it("加入参考组：和右键菜单同一份名单，第一项是新参考组", async () => {
  backend(library, clean, { workspace_browse: () => wallPage(page), reference_groups: () => groups(2) });
  render(<App />);
  await waitFor(() => expect(tile("a")).toBeTruthy());
  fireEvent.click(tile("a"));
  fireEvent.click(await inside().findByRole("button", { name: "加入参考组" }));
  await screen.findByRole("menuitem", { name: "参考组 1" });
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["新参考组", "参考组 0", "参考组 1"]);
});

it("加入参考组：满 8 个改开能查找的浮层，选完焦点回到按钮", async () => {
  backend(library, clean, { workspace_browse: () => wallPage(page), reference_groups: () => groups(8) });
  render(<App />);
  await waitFor(() => expect(tile("a")).toBeTruthy());
  fireEvent.click(tile("a"));
  const button = await inside().findByRole("button", { name: "加入参考组" });
  button.focus();
  fireEvent.click(button);
  const search = await screen.findByRole("combobox", { name: "查找参考组" });
  await waitFor(() => expect(document.activeElement).toBe(search));
  expect(screen.queryByRole("menu")).toBeNull();
  const names = await pickerNames(search);
  expect(names).toHaveLength(9);
  expect(names[0]).toBe("新参考组");
  await waitFor(() => expect(document.activeElement).toBe(button));
});

it("查看器开着时面板不再放一张同样的图", async () => {
  await start();
  fireEvent.click(tile("a1"));
  await shows("L1/i1");
  fireEvent.click(inside().getByRole("button", { name: "看大图" }));
  await waitFor(() => expect(inside().queryByRole("button", { name: "看大图" })).toBeNull());
  expect(inside().queryByRole("img", { name: "L1/i1" })).toBeNull();
});

it("读不到缩略图时不留空位", async () => {
  await start();
  fireEvent.click(tile("a1"));
  await shows("L1/i1");
  fireEvent.error(await inside().findByRole("img", { name: "L1/i1" }));
  expect(panel()!.querySelector(".insp-hero")).toBeNull();
});

it("跨图库：写明原因，点一个图库只留它的图", async () => {
  await start();
  fireEvent.click(tile("a1"));
  add("a2");
  add("b1");
  expect(await inside().findByRole("heading", { name: "这 3 张不在同一个图库" })).toBeTruthy();
  expect(inside().getByText(/一次只能整理一个图库里的图/)).toBeTruthy();
  fireEvent.click(inside().getByRole("button", { name: /只留这 2 张/ }));
  expect(await inside().findByRole("heading", { name: "2 张一起整理" })).toBeTruthy();
  expect(tile("a1").getAttribute("aria-selected")).toBe("true");
  expect(tile("b1").getAttribute("aria-selected")).toBe("false");
});

it("跨图库：几个图库都有的图另外说明，不算进任何一个", async () => {
  await start();
  fireEvent.click(tile("a1"));
  add("both");
  expect(await inside().findByRole("button", { name: /只留这 1 张/ })).toBeTruthy();
  expect(inside().getByText(/有 1 张在几个图库里都有/)).toBeTruthy();
});

const general = (id: string, name: string): TagLabel => ({ ...tags.B, id, name });

it("选中几张：每张都有的和部分图片有的分开列，点部分的加到每张；分级给每张都设", async () => {
  let shared = false;
  backend(library, clean, {
    workspace_browse: () => wallPage(page),
    selection_overview: () => ({
      tags: [
        { tag: general("T1", "蓝发"), count: 2, localIds: ["T1", "T1b"] },
        { tag: general("T2", "逆光"), count: shared ? 2 : 1, localIds: ["T2"] },
      ],
      folders: [{ folderId: "F1", count: 1 }],
      ratings: [
        { rating: "general", count: 1 },
        { rating: "explicit", count: 1 },
      ],
    }),
    edit_tags: () => {
      shared = true;
      return null;
    },
  });
  render(<App />);
  await waitFor(() => expect(tile("a")).toBeTruthy());
  fireEvent.click(tile("a"));
  add("b");
  const all = await inside().findByRole("list", { name: "每张都有" });
  expect(all.textContent).toBe("蓝发");
  expect(sent("selection_overview").at(-1)).toMatchObject({ libraryId: "L1", imageIds: ["a", "b"] });
  expect(inside().getByRole("list", { name: "所在文件夹" }).textContent).toBe("人物 1/2");

  fireEvent.click(inside().getByRole("button", { name: "把“逆光”加到每张，现在 2 张里有 1 张" }));
  await waitFor(() =>
    expect(sent("edit_tags").at(-1)).toMatchObject({
      imageIds: ["a", "b"],
      edits: [{ kind: "add", tag: { kind: "id", id: "T2" } }],
    }),
  );
  await waitFor(() => expect(inside().getByRole("list", { name: "每张都有" }).textContent).toBe("蓝发逆光"));

  // 两张图上是两个不同的本库标签，算同一个：排除时两个都排除。
  fireEvent.focus(
    within(inside().getByRole("list", { name: "每张都有" }))
      .getByText("蓝发")
      .closest("li")!,
  );
  fireEvent.click(await screen.findByRole("button", { name: "排除“蓝发”" }));
  await waitFor(() =>
    expect(sent("edit_tags").at(-1)).toMatchObject({
      edits: [
        { kind: "reject", tag: { kind: "id", id: "T1" } },
        { kind: "reject", tag: { kind: "id", id: "T1b" } },
      ],
    }),
  );

  const rating = inside().getByRole("combobox", { name: "内容分级" });
  expect(rating.textContent).toBe("不一样");
  await chooseValue(rating, "sensitive");
  expect(sent("edit").at(-1)).toMatchObject({ ids: ["a", "b"], edits: [{ kind: "setRating", rating: "sensitive" }] });
});

it("没有选中：写正在看哪里，点常用标签就到全部图片里查找", async () => {
  backend(library, clean, {
    workspace_browse: () => wallPage(page),
    workspace_top_tags: () => [{ tag: tags.B, count: 7 }],
  });
  render(<App />);
  await waitFor(() => expect(tile("a")).toBeTruthy());
  expect(await inside().findByRole("heading", { name: "全部图片" })).toBeTruthy();
  fireEvent.click(await inside().findByRole("button", { name: /蓝发/ }));
  await waitFor(() =>
    expect(sent("workspace_resolve").at(-1)).toMatchObject({
      input: { conditions: [{ any: [{ kind: "tag", id: "B" }], negate: false }] },
    }),
  );
  // 查找之后张数是结果的张数，标题不能还写“全部图片”。
  expect(await inside().findByRole("heading", { name: "查找结果" })).toBeTruthy();
});

it("点颜色复制色值", async () => {
  const written: string[] = [];
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: async (text: string) => void written.push(text) },
  });
  const pixels = new Uint8ClampedArray(48 * 48 * 4).fill(255);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: () => {},
    getImageData: () => ({ data: pixels }),
  } as unknown as CanvasRenderingContext2D);
  await start();
  fireEvent.click(tile("a1"));
  fireEvent.load(await inside().findByRole("img", { name: "L1/i1" }));
  await act(async () => fireEvent.click(inside().getByRole("button", { name: "复制 #ffffff" })));
  expect(written).toEqual(["#ffffff"]);
  expect(await screen.findByText("已复制 #ffffff")).toBeTruthy();
  vi.restoreAllMocks();
});

it("没有选中：常用标签或最近收进读不到时说出来，不当成没有", async () => {
  backend(library, clean, {
    workspace_browse: () => wallPage(page),
    workspace_top_tags: () => Promise.reject({ code: "system", detail: "磁盘读不了" }),
  });
  render(<App />);
  await waitFor(() => expect(tile("a")).toBeTruthy());
  expect(await screen.findAllByText(/磁盘读不了/)).not.toHaveLength(0);
});
