import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { node } from "../App.folder-directory.fixtures";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { FolderNode } from "../bindings/FolderNode";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { Sidebar } from "../bindings/Sidebar";
import { fakeBackend } from "../test/backend";
import { resize } from "../test/platform";
import type { FolderPut } from "../wall/putInFolder";
import { SelectionBar } from "./SelectionBar";

const FOLDERS: FolderNode[] = [
  { id: "F1", name: "人物", count: 1, children: [{ id: "F2", name: "发型", count: 0, children: [] }] },
];

const detail = (id: string, folders: ImageDetail["folders"]): ImageDetail => ({
  id,
  originalName: "参考图",
  collectedAt: 0,
  sourceLinks: [],
  width: 100,
  height: 100,
  folders,
  note: { manual: null, sources: [] },
  deletedAt: null,
  rating: { imageId: id, suggested: null, manual: null, effective: null },
  versions: { previous: null, newer: [] },
  taggingFailure: null,
});

let imageFolders: Record<string, string[]> = {};
/** 每张图直接在哪些文件夹里（workspace_image 的回答只用到 folders）。 */
function fakeBackendImages(folders: Record<string, string[]>) {
  imageFolders = folders;
}

/** 交给图片墙动作的“放进文件夹”，每次 `backend()` 清空。 */
let puts: FolderPut[] = [];
const Bar = (props: Omit<ComponentProps<typeof SelectionBar>, "putInFolder">) => (
  <SelectionBar {...props} putInFolder={(put) => puts.push(put)} />
);

let fake: ReturnType<typeof fakeBackend.typed>;

function backend(folders: FolderNode[] = FOLDERS) {
  const edits: unknown[] = [];
  puts = [];
  imageFolders = {};
  fake = fakeBackend.typed({
    image: (args) =>
      detail(
        args.imageId,
        (imageFolders[args.imageId] ?? []).map((id) => ({ id, name: id })),
      ),
    workspace_sidebar: { all: 2, trash: 0, folders },
    edit: (args) => {
      edits.push(args);
      return [];
    },
  });
  return edits;
}

function renderBar(scope: BrowseScope = { kind: "all" }, onClear = vi.fn(), ids = ["a", "b"]) {
  render(
    <Bar
      libraryId="L1"
      scope={scope}
      ids={ids}
      onClear={onClear}
      reloadKey={0}
      onError={() => {}}
      left={0}
      onWidth={() => {}}
    />,
  );
  return { onClear, bar: screen.getByRole("toolbar", { name: "已选参考图操作" }) };
}

// 四支各带一个同名子文件夹，共 8 行：满 8 行时选择浮层顶上出现查找框。
const destinations = ["眼睛", "人物", "雨天", "草图"].map((name, index) => ({
  id: "root-" + index,
  name,
  count: 0,
  children: [{ id: "child-" + index, name: "练习", count: 0, children: [] }],
}));

async function openPicker(folders: FolderNode[] = destinations) {
  backend(folders);
  const { bar } = renderBar();
  const trigger = within(bar).getByRole("button", { name: /文件夹/ });
  await waitFor(() => expect(trigger).toHaveProperty("disabled", false));
  fireEvent.click(trigger);
  const input = await screen.findByRole("combobox", { name: "查找文件夹" });
  await waitFor(() => expect(document.activeElement).toBe(input));
  return { trigger, input, edits: puts };
}

describe("多选加入文件夹", () => {
  it("相同末段按完整路径区分。回车不选第一条，End 后提交的是末项 ID", async () => {
    const { trigger, input, edits } = await openPicker();
    fireEvent.change(input, { target: { value: "练习" } });
    const rows = screen.getAllByRole("option");
    // 查找时不缩进，名称后面写上级路径；悬停提示是完整路径。
    expect(rows.map((row) => row.title)).toEqual(["眼睛 / 练习", "人物 / 练习", "雨天 / 练习", "草图 / 练习"]);
    expect(rows.map((row) => row.textContent)).toEqual(["练习眼睛0", "练习人物0", "练习雨天0", "练习草图0"]);
    fireEvent.mouseMove(rows[0]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    expect(edits).toHaveLength(0);
    fireEvent.keyDown(input, { key: "End" });
    expect(input.getAttribute("aria-activedescendant")).toBe(rows[3].id);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(edits).toEqual([{ libraryId: "L1", folderId: "child-3", name: "草图 / 练习", from: null }]),
    );
    expect(document.activeElement).toBe(trigger);
  });

  it("同名且上级也同名，提示保留到能区分的那一层，省去共同前缀", async () => {
    const { input, edits } = await openPicker([
      node("root", "四季场景参考与外景写生练习用素材合集", [
        node("west", "西岸", [node("w", "清晨薄雾", [node("wg", "微光")])]),
        node("east", "东岸", [node("e", "清晨薄雾", [node("eg", "微光")])]),
      ]),
      node("near", "微光习作"),
    ]);
    fireEvent.change(input, { target: { value: "东岸 / 清晨薄雾 / 微光" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(edits).toHaveLength(1));
    expect(edits[0]).toMatchObject({ folderId: "eg", name: "东岸 / 清晨薄雾 / 微光" });
  });

  it.each([
    ["Home", "西岸", "west"],
    ["End", "东岸", "east"],
  ])("共同的长名称不挤掉区分去处的%s目标", async (key, shore, folderId) => {
    const fog = "清晨薄雾" + "早春海港与雾中的灯塔色调研究".repeat(8) + "外景写生";
    const glow = "水面微光" + "雨后云层与远处城市灯光氛围参考".repeat(8) + "分镜终稿";
    const { input, edits } = await openPicker([
      ...destinations,
      node("w", "西岸", [node("w-fog", fog, [node("west", glow)])]),
      node("e", "东岸", [node("e-fog", fog, [node("east", glow)])]),
    ]);
    fireEvent.change(input, { target: { value: "水面微光" } });
    fireEvent.keyDown(input, { key });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits[0]).toMatchObject({ folderId, name: `${shore} / 清晨薄雾…外景写生 / 水面微光…分镜终稿` });
  });

  it("压缩后首尾相同，提示仍能区分不同深度的三个去处", async () => {
    const long = "C".repeat(40);
    const branch = (id: string) => node(id + "b", "B", [node(id + "c", long, [node(id, "X")])]);
    const { trigger, edits } = await openPicker([
      node("a", "A", [branch("ab"), node("ad", "D", [branch("adb")])]),
      node("e", "E", [node("ed", "D", [branch("edb")])]),
    ]);
    for (const prefix of ["A / B", "A / D / B", "E / D / B"]) {
      if (edits.length) fireEvent.click(trigger);
      const input = await screen.findByRole("combobox", { name: "查找文件夹" });
      fireEvent.change(input, { target: { value: `${prefix} / ${long} / X` } });
      fireEvent.keyDown(input, { key: "Enter" });
    }
    expect(edits.map(({ folderId }) => folderId)).toEqual(["ab", "adb", "edb"]);
    expect(edits.map(({ name }) => name)).toEqual(["A / B / CCCC…CCCC / X", "A / D / B / CCCC…CCCC / X", "E / … / X"]);
  });

  it.each(["one", "two"])("长名首尾相同，提示仍能看出中间的 %s", async (word) => {
    const branches = ["A", "B"].map((parent) =>
      node(
        parent,
        parent,
        ["one", "two"].map((part) => node(parent + part, "HEAD" + part.repeat(20) + "TAIL")),
      ),
    );
    const { input, edits } = await openPicker([...destinations, ...branches]);
    fireEvent.change(input, { target: { value: "A / HEAD" + word } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits[0]).toMatchObject({ folderId: "A" + word, name: expect.stringContaining(word) });
    expect(edits[0].name).toMatch(/^A \/ HEAD.*TAIL$/);
  });

  it.each([
    ["Home", "literal", "写生 / 四季"],
    ["End", "nested", "写生 › 四季"],
  ])("斜杠是名字的一部分时仍能认出%s选中的去处", async (key, folderId, name) => {
    const { input, edits } = await openPicker([
      ...destinations,
      node("literal", "写生 / 四季"),
      node("sketch", "写生", [node("nested", "四季")]),
      node("indoor", "室内", [node("another", "四季")]),
    ]);
    fireEvent.change(input, { target: { value: "写生 / 四季" } });
    fireEvent.keyDown(input, { key });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits[0]).toMatchObject({ folderId, name });
  });

  it.each([
    ["Home", "z"],
    ["End", "a"],
  ])("完整路径相同，%s 选中的对象独立，提示只写真实路径", async (key, folderId) => {
    const { input, edits } = await openPicker([
      ...destinations,
      node("test", "测试", [node("z", "练习"), node("a", "练习")]),
    ]);
    fireEvent.change(input, { target: { value: "测试 / 练习" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toHaveLength(0);
    fireEvent.keyDown(input, { key });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toEqual([{ libraryId: "L1", folderId, name: "测试 / 练习", from: null }]);
  });

  it("改字、选字都放下旧高亮，输入法的 Enter 和 Esc 不提交也不关闭", async () => {
    const { trigger, input, edits } = await openPicker();
    fireEvent.keyDown(input, { key: "End" });
    fireEvent.change(input, { target: { value: "练" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toHaveLength(0);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    fireEvent.compositionEnd(input);
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("combobox", { name: "查找文件夹" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(edits).toHaveLength(0);
  });

  it("目录重读后即使只剩一个同名项，也不把回车给它。换选区收起列表", async () => {
    backend(destinations);
    const edits = puts;
    const props = {
      libraryId: "L1",
      scope: { kind: "all" } as BrowseScope,
      left: 0,
      onClear: vi.fn(),
      onError: vi.fn(),
      onWidth: vi.fn(),
    };
    const { rerender } = render(<Bar {...props} ids={["a", "b"]} reloadKey={0} />);
    const trigger = screen.getByRole("button", { name: "加入文件夹" });
    await waitFor(() => expect(trigger).toHaveProperty("disabled", false));
    fireEvent.click(trigger);
    const input = await screen.findByRole("combobox", { name: "查找文件夹" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: "练习" } });
    fireEvent.keyDown(input, { key: "End" });
    expect(input.hasAttribute("aria-activedescendant")).toBe(true);
    fake.on("workspace_sidebar", () => ({ all: 2, trash: 0, folders: [destinations[0]] }));
    rerender(<Bar {...props} ids={["a", "b"]} reloadKey={1} />);
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1));
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(edits).toHaveLength(0);
    rerender(<Bar {...props} ids={["b", "c"]} reloadKey={1} />);
    expect(screen.queryByRole("combobox", { name: "查找文件夹" })).toBeNull();
    expect(edits).toHaveLength(0);
  });

  it("没有匹配时不落回原列表，唯一匹配可用回车提交", async () => {
    const { input, edits } = await openPicker();
    fireEvent.change(input, { target: { value: "没有这个目录" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(edits).toHaveLength(0);
    fireEvent.change(input, { target: { value: "人物 / 练习" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(edits).toHaveLength(1));
    expect(edits[0]).toMatchObject({ folderId: "child-1" });
  });
});

describe("多选悬浮栏（#180）", () => {
  it("用 Dock 显示“已选 N 张”和只有图标的操作，悬停看标签", async () => {
    backend();
    const ids = ["a", "b"];
    const joined = vi.spyOn(ids, "join");
    const { bar } = renderBar({ kind: "all" }, vi.fn(), ids);
    expect(bar.classList.contains("k-dock")).toBe(true);
    expect(within(bar).getByText("已选 2 张")).toBeTruthy();
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["加入文件夹", "移到回收站，Del", "取消选择"]);
    expect(bar.querySelector(".k-dock-item")?.textContent).toBe("");
    await waitFor(() =>
      expect(within(bar).getByRole("button", { name: "加入文件夹" })).toHaveProperty("disabled", false),
    );
    expect(joined).not.toHaveBeenCalled();
  });

  it("永久删除确认在相同顺序的 ID 重读后保留，换成同样张数的另一组时立即关闭", async () => {
    backend();
    fake.on("preview_permanent_delete", { imageIds: ["a", "b"], groups: [], token: "preview" });
    const props = {
      libraryId: "L1",
      scope: { kind: "trash" } as BrowseScope,
      reloadKey: 0,
      left: 0,
      onClear: vi.fn(),
      onWidth: vi.fn(),
      onError: vi.fn(),
    };
    const view = render(<Bar {...props} ids={["a", "b"]} />);
    fireEvent.click(screen.getByRole("button", { name: "永久删除…" }));
    expect(await screen.findByRole("alertdialog", { name: "永久删除" })).toBeTruthy();
    view.rerender(<Bar {...props} ids={["a", "b"]} />);
    expect(screen.getByRole("alertdialog", { name: "永久删除" })).toBeTruthy();
    view.rerender(<Bar {...props} ids={["a", "c"]} />);
    expect(screen.queryByRole("alertdialog", { name: "永久删除" })).toBeNull();
  });

  it.each([
    { next: ["a", "b"], clears: true },
    { next: ["b", "a"], clears: false },
    { next: ["a", "c"], clears: false },
  ])("写入返回后只清除提交时那组顺序相同的 ID：$next", async ({ next, clears }) => {
    backend();
    const onClear = vi.fn();
    const pending = Promise.withResolvers<ImageDetail[]>();
    const edit = vi.fn(() => pending.promise);
    fake.on("edit", edit);
    const props = {
      libraryId: "L1",
      scope: { kind: "all" } as BrowseScope,
      onClear,
      reloadKey: 0,
      left: 0,
      onWidth: vi.fn(),
      onError: vi.fn(),
    };
    const view = render(<Bar {...props} ids={["a", "b"]} />);
    fireEvent.click(screen.getByRole("button", { name: "移到回收站，Del" }));
    await waitFor(() => expect(edit).toHaveBeenCalledOnce());
    view.rerender(<Bar {...props} ids={next} />);
    await act(async () => pending.resolve([]));
    expect(onClear).toHaveBeenCalledTimes(clears ? 1 : 0);
  });

  it("加入文件夹弹出路径列表，选中后加入；删除后取消选择", async () => {
    const edits = backend();
    const { bar, onClear } = renderBar();
    const put = within(bar).getByRole("button", { name: "加入文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    fireEvent.click(await screen.findByRole("option", { name: /发型/ }));
    await waitFor(() => expect(puts).toEqual([{ libraryId: "L1", folderId: "F2", name: "发型", from: null }]));
    expect(onClear).not.toHaveBeenCalled();

    fireEvent.click(within(bar).getByRole("button", { name: "移到回收站，Del" }));
    await waitFor(() =>
      expect(edits.at(-1)).toEqual({ libraryId: "L1", ids: ["a", "b"], edits: [{ kind: "delete" }] }),
    );
    await waitFor(() => expect(onClear).toHaveBeenCalled());
  });

  it("重读期间（自动打标每写一张图一次）文件夹列表不清空，按钮不闪成禁用", async () => {
    backend();
    const props = {
      libraryId: "L1",
      scope: { kind: "all" } as BrowseScope,
      ids: ["a", "b"],
      onClear: () => {},
      onError: () => {},
      left: 0,
      onWidth: () => {},
    };
    const { rerender } = render(<Bar {...props} reloadKey={0} />);
    const put = screen.getByRole("button", { name: "加入文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    rerender(<Bar {...props} reloadKey={1} />);
    expect(put).toHaveProperty("disabled", false);
  });

  it("workspace_sidebar 遇到游标过期时重试，成功后文件夹可用", async () => {
    backend();
    let calls = 0;
    fake.on("workspace_sidebar", () => {
      calls++;
      if (calls === 1) return Promise.reject({ code: "cursorExpired" });
      return { all: 2, trash: 0, folders: FOLDERS };
    });
    const { bar } = renderBar();

    await waitFor(() =>
      expect(within(bar).getByRole("button", { name: "加入文件夹" })).toHaveProperty("disabled", false),
    );
    expect(calls).toBe(2);
  });

  it("reloadKey 重读时先发的旧目录响应迟到，不覆盖新目录", async () => {
    backend();
    const pending: Array<(value: Sidebar) => void> = [];
    fake.on(
      "workspace_sidebar",
      () =>
        new Promise<Sidebar>((resolve) => {
          pending.push(resolve);
        }),
    );
    const props = {
      libraryId: "L1",
      scope: { kind: "all" } as BrowseScope,
      ids: ["a", "b"],
      onClear: () => {},
      onError: () => {},
      left: 0,
      onWidth: () => {},
    };
    const { rerender } = render(<Bar {...props} reloadKey={0} />);
    await waitFor(() => expect(pending).toHaveLength(1));

    rerender(<Bar {...props} reloadKey={1} />);
    await waitFor(() => expect(pending).toHaveLength(2));
    const oldSidebar = {
      all: 2,
      trash: 0,
      folders: [{ id: "old", name: "旧文件夹", count: 1, children: [] }],
    };
    const newSidebar = {
      all: 2,
      trash: 0,
      folders: [{ id: "new", name: "新文件夹", count: 1, children: [] }],
    };
    await act(async () => pending[1](newSidebar));
    await act(async () => pending[0](oldSidebar));

    const put = screen.getByRole("button", { name: "加入文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    expect(await screen.findByRole("option", { name: /新文件夹/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /旧文件夹/ })).toBeNull();
  });

  it("没有文件夹时“放入文件夹”禁用", async () => {
    backend([]);
    const { bar } = renderBar();
    await waitFor(() => expect(bar.querySelector('[data-dock-id="put"] .k-dock-item')).toBeTruthy());
    expect(within(bar).getByRole("button", { name: "加入文件夹" })).toHaveProperty("disabled", true);
  });

  it("正看着文件夹时是“移到文件夹”，交出要离开的那个文件夹", async () => {
    backend();
    const { bar } = renderBar({ kind: "folderTree", id: "F1" });
    const put = within(bar).getByRole("button", { name: "移到文件夹" });
    await waitFor(() => expect(put).toHaveProperty("disabled", false));
    fireEvent.click(put);
    fireEvent.click(await screen.findByRole("option", { name: /发型/ }));
    expect(puts).toEqual([{ libraryId: "L1", folderId: "F2", name: "发型", from: "F1" }]);
  });

  it("选中的图来自不同图库时，“加入文件夹”禁用并说明原因", async () => {
    backend();
    render(
      <Bar
        libraryId={null}
        acrossLibraries={{ folderLibrary: null, edit: vi.fn(), purge: vi.fn() }}
        scope={{ kind: "all" }}
        ids={["a", "b"]}
        onClear={vi.fn()}
        reloadKey={0}
        onError={vi.fn()}
        left={0}
        onWidth={vi.fn()}
      />,
    );
    const put = screen.getByRole("button", { name: /^加入文件夹/ });
    expect(put).toHaveProperty("disabled", true);
    fireEvent.mouseEnter(put.closest(".k-dock-cell")!);
    expect(await screen.findByText("选中的图来自不同图库")).toBeTruthy();
  });

  it("文件夹浏览范围里多一项“移出此文件夹”", async () => {
    const edits = backend();
    const { bar } = renderBar({ kind: "folder", id: "F1" });
    fireEvent.click(within(bar).getByRole("button", { name: "移出此文件夹" }));
    await waitFor(() =>
      expect(edits).toEqual([
        { libraryId: "L1", ids: ["a", "b"], edits: [{ kind: "removeFromFolder", folderId: "F1" }] },
      ]),
    );
  });

  it("连同子文件夹的范围（选文件夹的默认，#608）里也有“移出此文件夹”，只移出直接在这个文件夹里的图", async () => {
    const edits = backend();
    fakeBackendImages({ a: ["F1"], b: ["F2"] });
    const { bar } = renderBar({ kind: "folderTree", id: "F1" });
    fireEvent.click(within(bar).getByRole("button", { name: "移出此文件夹" }));
    await waitFor(() =>
      expect(edits).toEqual([{ libraryId: "L1", ids: ["a"], edits: [{ kind: "removeFromFolder", folderId: "F1" }] }]),
    );
  });

  it("连同子文件夹的范围里选中的图都在子文件夹里：不写入，给一条说明", async () => {
    const edits = backend();
    fakeBackendImages({ a: ["F2"], b: ["F2"] });
    const { bar } = renderBar({ kind: "folderTree", id: "F1" });
    fireEvent.click(within(bar).getByRole("button", { name: "移出此文件夹" }));
    expect(await screen.findByText("选中的图都在子文件夹里，这个文件夹本身没有")).toBeTruthy();
    expect(edits).toEqual([]);
  });

  it("回收站范围是恢复和永久删除…", async () => {
    const edits = backend();
    const { bar } = renderBar({ kind: "trash" });
    expect(fake.calls("workspace_sidebar")).toHaveLength(0);
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["恢复", "永久删除…", "取消选择"]);
    fireEvent.click(within(bar).getByRole("button", { name: "恢复" }));
    await waitFor(() => expect(edits).toEqual([{ libraryId: "L1", ids: ["a", "b"], edits: [{ kind: "restore" }] }]));
    fireEvent.click(within(bar).getByRole("button", { name: "永久删除…" }));
    expect(await screen.findByRole("alertdialog", { name: "永久删除" })).toBeTruthy();
  });
});

it("写入发出后换了选择：上一批失败仍报告，新选的不清掉", async () => {
  backend();
  let fail!: (error: unknown) => void;
  fake.on("edit", () => new Promise<never>((_, reject) => (fail = reject)));
  const onClear = vi.fn();
  const onError = vi.fn();
  const bar = (ids: string[]) => (
    <Bar
      libraryId="L1"
      scope={{ kind: "all" }}
      ids={ids}
      onClear={onClear}
      reloadKey={0}
      onError={onError}
      left={0}
      onWidth={() => {}}
    />
  );
  const { rerender } = render(bar(["a", "b"]));
  fireEvent.click(screen.getByRole("button", { name: /移到回收站/ }));
  await waitFor(() => expect(fake.calls("edit")).toHaveLength(1));
  rerender(bar(["c", "d"]));
  await act(async () => fail({ code: "libraryMoveBusy" }));
  expect(onError).toHaveBeenCalledTimes(1);
  expect(onClear).not.toHaveBeenCalled();
});

describe("很窄的图片墙（#180）", () => {
  it("紧凑时读数只写“N 张”，读屏仍是“已选 N 张”；报告宽度时标明是紧凑的", () => {
    backend();
    const onWidth = vi.fn();
    render(
      <Bar
        compact
        libraryId="L1"
        scope={{ kind: "all" }}
        ids={["a", "b"]}
        onClear={() => {}}
        reloadKey={0}
        onError={() => {}}
        left={0}
        onWidth={onWidth}
      />,
    );
    const bar = screen.getByRole("toolbar", { name: "已选参考图操作" });
    expect(bar.classList.contains("is-compact")).toBe(true);
    expect(within(bar).getByLabelText("已选 2 张").textContent).toBe("2 张");
    expect(onWidth).not.toHaveBeenCalled();
    const element = bar.closest<HTMLElement>(".selbar-float")!;
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 206, 56));
    act(() => resize(element));
    expect(onWidth).toHaveBeenCalledWith(206, true);
  });
});
