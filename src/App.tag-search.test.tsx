// 详情面板点作者、角色、作品名：到全部图片里按这个标签查找，这张图仍选中（Q94）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import type { ConditionTree } from "./bindings/ConditionTree";
import type { SearchInput } from "./bindings/SearchInput";
import type { TagLabel } from "./bindings/TagLabel";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import { backend, lastQuery, other, select, status, target, tile } from "./App.folder-directory.fixtures";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const label = (id: string, namespace: TagLabel["namespace"], name: string): TagLabel => ({
  id,
  namespace,
  name,
  untranslated: false,
  hasExternal: true,
});
// 图库里的标签编号与统一标签目录的编号不同，和真后端一样；查找用目录的编号。
const artist = label("t-art", "artist", "某画师");
const character = label("t-chr", "character", "某角色");
const work = label("t-work", "work", "某作品");
const general = label("t-gen", "general", "长发");
const orphan = label("t-orphan", "artist", "没对应的画师");
const catalog: Record<string, TagLabel> = {
  "c-art": label("c-art", "artist", "某画师"),
  "c-art-2": label("c-art-2", "artist", "某画师（旧名）"),
  "c-chr": label("c-chr", "character", "某角色"),
  "c-work": label("c-work", "work", "某作品"),
  "c-gen": label("c-gen", "general", "长发"),
};

function resolved(input: SearchInput): ConditionTree {
  return {
    conditions: input.conditions.map((c) => ({
      negate: c.negate,
      any: c.any.map((term) => {
        if (term.kind === "tag") return { kind: "tag" as const, tag: catalog[term.id]!, similar: [] };
        if (term.kind === "text") return { kind: "text" as const, text: term.text, tags: [], similar: [], ratings: [] };
        return { kind: "taggingUnfinished" as const };
      }),
    })),
  };
}

const page = (cards: WorkspaceCard[]) => ({ cards, total: cards.length, nextCursor: null, status });

function app() {
  const fake = backend();
  fake.on("catalog_image_tags", (args) => ({
    image: {
      imageId: args.imageId as string,
      tags: [artist, orphan, character, work, general].map((tag) => ({ tag, origins: [{ kind: "manual" as const }] })),
      rejected: [],
    },
    identities: [
      { localTagId: "t-art", catalogId: "c-art", tag: catalog["c-art"]! },
      { localTagId: "t-art", catalogId: "c-art-2", tag: catalog["c-art-2"]! },
      { localTagId: "t-chr", catalogId: "c-chr", tag: catalog["c-chr"]! },
      { localTagId: "t-work", catalogId: "c-work", tag: catalog["c-work"]! },
      { localTagId: "t-gen", catalogId: "c-gen", tag: catalog["c-gen"]! },
    ],
  }));
  fake.on("workspace_resolve", (args) => resolved(args.input as SearchInput));
  return fake;
}

const find = (name: string) => screen.findByRole("button", { name: `在全部图片里查找“${name}”` });
const inputs = (fake: ReturnType<typeof backend>) =>
  fake.calls("workspace_resolve").map((call) => (call.args.input as SearchInput).conditions);
const byArtist = [
  {
    any: [
      { kind: "tag", id: "c-art", dismissed: [] },
      { kind: "tag", id: "c-art-2", dismissed: [] },
    ],
    negate: false,
  },
];

async function type(text: string) {
  const field = await screen.findByRole("combobox", { name: "查找参考图" });
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
}

describe("详情面板点一级标签查找（Q94）", () => {
  it("在某个图库里查找时点作者：到全部图片，查找框里只剩这位作者，这张图仍选中", async () => {
    const fake = app();
    render(<App />);
    // 两个同名图库：第二个图库行是 L2。
    fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1] as HTMLElement);
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ libraryId: "L2" }));
    await type("手");
    await waitFor(() => expect(lastQuery(fake).conditions.conditions).toHaveLength(1));
    await select("sha-target");

    fireEvent.click(await find("作者：某画师"));

    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));
    await waitFor(() => expect(inputs(fake).at(-1)).toEqual(byArtist));
    await waitFor(() =>
      expect(lastQuery(fake).conditions.conditions).toEqual(
        resolved({ conditions: byArtist, exact: false } as SearchInput).conditions,
      ),
    );
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    expect(document.querySelector(".insp-file-name, .insp-file-original")?.textContent).toBe("L2/j9");
    const search = screen.getByRole("button", { name: "精确查找" }).parentElement as HTMLElement;
    expect(within(search).getAllByText(/某画师/).length).toBeGreaterThan(0);
    expect(within(search).queryByText("手")).toBeNull();
  });

  it("角色、作品也能点；一般标签和没有统一身份的标签不能点", async () => {
    const fake = app();
    render(<App />);
    await select("sha-target");
    fireEvent.click(await find("角色：某角色"));
    await waitFor(() =>
      expect(inputs(fake).at(-1)).toEqual([{ any: [{ kind: "tag", id: "c-chr", dismissed: [] }], negate: false }]),
    );
    fireEvent.click(await find("作品：某作品"));
    await waitFor(() =>
      expect(inputs(fake).at(-1)).toEqual([{ any: [{ kind: "tag", id: "c-work", dismissed: [] }], negate: false }]),
    );
    expect(screen.queryByRole("button", { name: /查找“长发”/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /没对应的画师/ })).toBeNull();
    expect(screen.getByText("没对应的画师")).toBeTruthy();
  });

  it("名称是按钮：回车、空格不被标签的浮层拦下，按钮自己去点", async () => {
    app();
    render(<App />);
    await select("sha-target");
    const name = await find("作者：某画师");
    expect(name.tagName).toBe("BUTTON");
    // fireEvent 返回 true：默认动作（按钮被按下）没有取消。
    expect(fireEvent.keyDown(name, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(name, { key: " " })).toBe(true);
    expect(fireEvent.keyUp(name, { key: " " })).toBe(true);
  });

  it("精确查找开着时保持开着", async () => {
    const fake = app();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "精确查找" }));
    await select("sha-target");
    fireEvent.click(await find("作者：某画师"));
    await waitFor(() => expect(inputs(fake).at(-1)).toEqual(byArtist));
    expect(fake.calls("workspace_resolve").at(-1)!.args.input).toMatchObject({ exact: true });
  });

  it("查看原图时点作者：离开查看器，回到墙上并选中它", async () => {
    app();
    render(<App />);
    await select("sha-target");
    fireEvent.pointerDown(tile("sha-target"), { button: 0 });
    fireEvent.click(tile("sha-target"), { detail: 2 });
    fireEvent.doubleClick(tile("sha-target"), { detail: 2 });
    await screen.findByRole("region", { name: "原图查看器" });
    fireEvent.click(await find("作者：某画师"));

    await waitFor(() => expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull());
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
  });

  it("作者条件还没解析完时，墙按旧条件读到的结果不算数，不取消选中", async () => {
    const fake = app();
    let release!: () => void;
    let jumped = false;
    fake.on("workspace_resolve", (args) => {
      const input = args.input as SearchInput;
      if (!input.conditions.some((c) => c.any.some((term) => term.kind === "tag"))) return resolved(input);
      return new Promise<ConditionTree>((resolve) => {
        release = () => resolve(resolved(input));
      });
    });
    // 跳过去以后，旧条件在全部图片里读不到这张图。
    fake.on("workspace_browse", (args) => {
      const terms = (args.query as { conditions: ConditionTree }).conditions.conditions.flatMap((c) => c.any);
      return page(jumped && terms.some((term) => term.kind === "text") ? [other] : [other, target]);
    });
    render(<App />);
    fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1] as HTMLElement);
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ libraryId: "L2" }));
    await type("手");
    await waitFor(() => expect(lastQuery(fake).conditions.conditions).toHaveLength(1));
    await select("sha-target");

    jumped = true;
    fireEvent.click(await find("作者：某画师"));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(document.querySelector(".insp-file-name, .insp-file-original")?.textContent).toBe("L2/j9");

    await act(async () => release());
    await waitFor(() =>
      expect(lastQuery(fake).conditions.conditions[0]).toMatchObject({ any: [{ kind: "tag" }, { kind: "tag" }] }),
    );
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    expect(document.querySelector(".insp-file-name, .insp-file-original")?.textContent).toBe("L2/j9");
  });

  it("已经在查这位作者时再点：不重新查", async () => {
    const fake = app();
    render(<App />);
    await select("sha-target");
    fireEvent.click(await find("作者：某画师"));
    await waitFor(() => expect(lastQuery(fake).conditions.conditions).toHaveLength(1));
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    const browsed = fake.calls("workspace_browse").length;
    fireEvent.click(await find("作者：某画师"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(fake.calls("workspace_browse")).toHaveLength(browsed);
    expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true");
  });
});

describe("点作者以后返回（Item #176）", () => {
  /** 轻提示里的“返回”。 */
  const back = () => screen.findByRole("button", { name: "返回" });

  it("在图库里查找时点作者：轻提示带“返回”，回到原来的图库和查找条件，这张图仍选中", async () => {
    const fake = app();
    render(<App />);
    fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1] as HTMLElement);
    await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ libraryId: "L2" }));
    await type("手");
    await waitFor(() => expect(lastQuery(fake).conditions.conditions).toHaveLength(1));
    await select("sha-target");
    fireEvent.click(await find("作者：某画师"));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));
    expect(await screen.findByText("已转到全部图片")).toBeTruthy();

    fireEvent.click(await back());
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L2", scope: { kind: "all" } }),
    );
    expect(inputs(fake).at(-1)).toEqual([{ any: [{ kind: "text", text: "手", dismissed: [] }], negate: false }]);
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
  });

  it("在智能文件夹里点作者：“返回”回到这个智能文件夹，查找框照旧空着", async () => {
    const fake = app();
    fake.on("smart_folders", (args) =>
      args.libraryId === "L2"
        ? [
            {
              id: "SF1",
              name: "横图",
              parentId: null,
              folderId: null,
              ord: 0,
              invalidReferences: [],
              query: {
                conditions: [{ any: [{ kind: "text", text: "横", dismissed: [] }], negate: false }],
                exact: false,
              },
            },
          ]
        : [],
    );
    fake.on("smart_folder_counts", () => [{ id: "SF1", count: 2 }]);
    fake.on("convert_eagle_smart_folders", () => []);
    render(<App />);
    // 要看的那张图在 L2（第二个同名图库）。
    fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1] as HTMLElement);
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('button[data-folder-id="SF1"]');
      if (!found) throw new Error("智能文件夹还没出来");
      return found;
    });
    fireEvent.click(row);
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L2", id: "SF1" }));
    await select("sha-target");
    fireEvent.click(await find("作者：某画师"));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));

    fireEvent.click(await back());
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "smartFolder", libraryId: "L2", id: "SF1" }));
    expect(lastQuery(fake).conditions.conditions).toEqual([]);
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
  });

  it("改条件时查找框里有文件夹：“返回”时文件夹仍按这个图库找", async () => {
    const fake = app();
    const query: SearchInput = { conditions: [{ any: [{ kind: "folder", id: "P" }], negate: false }], exact: false };
    fake.on("smart_folders", (args) =>
      args.libraryId === "L2"
        ? [{ id: "SF1", name: "人物里", parentId: null, folderId: null, ord: 0, invalidReferences: [], query }]
        : [],
    );
    fake.on("smart_folder_counts", () => [{ id: "SF1", count: 2 }]);
    fake.on("convert_eagle_smart_folders", () => []);
    render(<App />);
    fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1] as HTMLElement);
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('button[data-folder-id="SF1"]');
      if (!found) throw new Error("智能文件夹还没出来");
      return found;
    });
    fireEvent.contextMenu(row);
    fireEvent.click(await screen.findByRole("menuitem", { name: "编辑条件" }));
    const folderTerm = { kind: "folder", id: "P", libraryId: "L2" };
    const firstTerms = () => (lastQuery(fake).conditions.conditions[0] as { any: unknown[] } | undefined)?.any;
    await waitFor(() => expect(firstTerms()).toContainEqual(folderTerm));
    await select("sha-target");
    fireEvent.click(await find("作者：某画师"));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));

    fireEvent.click(await back());
    await waitFor(() =>
      expect(lastQuery(fake).scope).toEqual({ kind: "library", libraryId: "L2", scope: { kind: "all" } }),
    );
    await waitFor(() => expect(firstTerms()).toContainEqual(folderTerm));
  });

  it("跳过去以后又改了查找：提示收起，不能再返回", async () => {
    const fake = app();
    render(<App />);
    await select("sha-target");
    fireEvent.click(await find("作者：某画师"));
    await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));
    await back();
    await type("手");
    await waitFor(() => expect(screen.queryByRole("button", { name: "返回" })).toBeNull());
  });
});
