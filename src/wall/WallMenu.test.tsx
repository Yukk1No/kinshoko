import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { MenuPopup } from "../ui/Menu";
import { useWallPickers, WallMenu, type WallMenuActions, type WallMenuTarget } from "./WallMenu";
import type { BrowserCard } from "./Wall";
import { fakeBackend } from "../test/backend";
import { pickerNames, pickValue } from "../test/picker";
import type { Sidebar } from "../bindings/Sidebar";
import type { BrowseScope } from "../bindings/BrowseScope";

// 没有名称的参考组写“未命名”加新建时间，跨年后会带上年份：日期固定在参考组新建后两天的正午。
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 20, 12) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const card = (id: string, extra: Partial<BrowserCard> = {}): BrowserCard => ({
  id,
  width: 100,
  height: 100,
  adult: false,
  libraryId: "L1",
  imageId: `i${id}`,
  sources: [
    { libraryId: "L1", libraryName: "库一", imageId: `i${id}`, unavailable: null, matches: true, deleted: false },
  ],
  ...extra,
});

function actions(): WallMenuActions {
  return {
    open: vi.fn(),
    pin: vi.fn(),
    crop: vi.fn(),
    edit: vi.fn(),
    addToGroup: vi.fn(),
    putInFolder: vi.fn(),
    newGroup: vi.fn(),
    inspectSources: vi.fn(),
    purge: vi.fn(),
    importFrom: vi.fn(),
    selectAll: vi.fn(),
    setDensity: vi.fn(),
    copy: vi.fn(),
    reveal: vi.fn(),
    importClipboard: vi.fn(),
    clipboardHasImage: vi.fn(async () => true),
    inFolder: vi.fn(async () => false),
    groups: vi.fn(async () => [
      { id: "g1", name: "光影", memberCount: 1, libraryIds: ["L1"], createdAt: 0, updatedAt: 0, problem: null },
      {
        id: "g2",
        name: "",
        memberCount: 2,
        libraryIds: ["L1"],
        createdAt: new Date(2026, 10, 18, 10).getTime(),
        updatedAt: 0,
        problem: null,
      },
    ]),
  };
}

/** 菜单内容放在已打开的 ContextMenu 里渲染，与图片墙上的一样。 */
function show(target: WallMenuTarget, scope: BrowseScope = { kind: "all" }, a = actions()) {
  render(
    <ContextMenu.Root open>
      <MenuPopup label="图片墙菜单">
        <WallMenu target={target} scope={scope} density={240} actions={a} />
      </MenuPopup>
    </ContextMenu.Root>,
  );
  const menu = screen.getByRole("menu");
  return {
    menu,
    a,
    rows: () =>
      within(menu)
        .getAllByRole("menuitem")
        .map((row) => row.textContent),
  };
}
const point = { x: 50, y: 60 };

it("单张：菜单项与 #102 表一致，快捷键提示在右侧，危险项置底红字", () => {
  const { menu, rows } = show({ kind: "cards", cards: [card("1")], point });
  expect(rows()).toEqual([
    "打开Enter",
    "钉住整图P",
    "钉住局部",
    "复制图片Ctrl C",
    "加入参考组",
    "内容分级",
    "在资源管理器中显示",
    "移到回收站Del",
  ]);
  const items = within(menu).getAllByRole("menuitem");
  expect(items.at(-1)!.className).toContain("is-danger");
  expect(items.filter((item) => item.className.includes("is-danger"))).toHaveLength(1);
  expect(within(menu).getAllByRole("separator")).toHaveLength(3);
});

it("单张：复制图片与在资源管理器中显示作用于这一张（#105）", () => {
  const one = card("1");
  const { a } = show({ kind: "cards", cards: [one], point });
  fireEvent.click(screen.getByRole("menuitem", { name: /复制图片/ }));
  expect(a.copy).toHaveBeenCalledWith(one);
  cleanup();
  const again = show({ kind: "cards", cards: [one], point });
  fireEvent.click(screen.getByRole("menuitem", { name: "在资源管理器中显示" }));
  expect(again.a.reveal).toHaveBeenCalledWith(one);
});

it("单张：在文件夹范围里多出“移出此文件夹”，多来源时多出“查看来源”", () => {
  const twoSources = card("1", {
    sources: [
      { libraryId: "L1", libraryName: "库一", imageId: "i1", unavailable: null, matches: true, deleted: false },
      { libraryId: "L2", libraryName: "库二", imageId: "j1", unavailable: null, matches: true, deleted: false },
    ],
  });
  const { rows, a } = show({ kind: "cards", cards: [twoSources], point }, { kind: "folder", id: "f9" });
  expect(rows()).toEqual([
    "打开Enter",
    "钉住整图P",
    "钉住局部",
    "复制图片Ctrl C",
    "移出此文件夹",
    "加入参考组",
    "内容分级",
    "查看来源",
    "在资源管理器中显示",
    "移到回收站Del",
  ]);
  fireEvent.click(screen.getByRole("menuitem", { name: "移出此文件夹" }));
  expect(a.edit).toHaveBeenCalledWith([twoSources], [{ kind: "removeFromFolder", folderId: "f9" }], true);
});

it("单张：含子文件夹的范围（默认）里，图直接在这个文件夹时也有“移出此文件夹”，在子文件夹里的没有", async () => {
  const direct = card("1");
  const a = actions();
  a.inFolder = vi.fn(async (c: BrowserCard) => c.id === "1");
  show({ kind: "cards", cards: [direct], point }, { kind: "folderTree", id: "f9" }, a);
  fireEvent.click(await screen.findByRole("menuitem", { name: "移出此文件夹" }));
  expect(a.inFolder).toHaveBeenCalledWith(direct, "f9");
  expect(a.edit).toHaveBeenCalledWith([direct], [{ kind: "removeFromFolder", folderId: "f9" }], true);
  cleanup();

  const nested = card("2");
  const b = actions();
  b.inFolder = vi.fn(async () => false);
  const { rows } = show({ kind: "cards", cards: [nested], point }, { kind: "folderTree", id: "f9" }, b);
  await waitFor(() => expect(b.inFolder).toHaveBeenCalledWith(nested, "f9"));
  await act(async () => {});
  expect(rows()).not.toContain("移出此文件夹");
});

it("单张：各项调用对应的动作", () => {
  const one = card("1");
  const { a } = show({ kind: "cards", cards: [one], point });
  fireEvent.click(screen.getByRole("menuitem", { name: /钉住整图/ }));
  expect(a.pin).toHaveBeenCalledWith([one], point);
  cleanup();
  const again = show({ kind: "cards", cards: [one], point });
  fireEvent.click(screen.getByRole("menuitem", { name: /钉住局部/ }));
  expect(again.a.crop).toHaveBeenCalledWith(one);
  cleanup();
  const third = show({ kind: "cards", cards: [one], point });
  fireEvent.click(screen.getByRole("menuitem", { name: /移到回收站/ }));
  expect(third.a.edit).toHaveBeenCalledWith([one], [{ kind: "delete" }], true);
});

it.each([
  [20, "钉住 20 张P"],
  [30, "钉住前 20 张P"],
] as const)("右键选中 %i 张时钉住数量与 Dock 一致，移到回收站仍算全部", (count, label) => {
  const cards = Array.from({ length: count }, (_, i) => card(String(i)));
  const { rows } = show({ kind: "cards", cards, point });
  expect(rows()).toContain(label);
  expect(rows()).toContain(`移到回收站（${count} 张）Del`);
});

it("冻结选择按总数提示只钉前 20 张", () => {
  const { rows } = show({ kind: "cards", cards: [], count: 30, point });
  expect(rows()).toContain("钉住前 20 张P");
});

it("多张：钉住 N 张、复制禁用（原因只在悬停时出现，不撑宽菜单），回收站项带张数", () => {
  const cards = [card("1"), card("2"), card("3")];
  const { menu, rows, a } = show({ kind: "cards", cards, point });
  expect(rows()).toEqual(["钉住 3 张P", "复制", "加入参考组", "内容分级", "移到回收站（3 张）Del"]);
  const copy = within(menu).getByRole("menuitem", { name: /复制/ });
  expect(copy.getAttribute("aria-disabled")).toBe("true");
  expect(copy.title).toBe("一次只能复制一张");
  expect(copy.querySelector(".k-item-meta")).toBeNull();
  fireEvent.click(copy);
  fireEvent.click(within(menu).getByRole("menuitem", { name: /钉住 3 张/ }));
  expect(a.pin).toHaveBeenCalledWith(cards, point);
  expect(within(menu).getAllByRole("menuitem").at(-1)!.className).toContain("is-danger");
});

it("回收站范围：还原与彻底删除，彻底删除置底", () => {
  const cards = [card("1"), card("2")];
  const { rows, a } = show({ kind: "cards", cards, point }, { kind: "trash" });
  expect(rows()).toEqual(["恢复", "永久删除…"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "恢复" }));
  expect(a.edit).toHaveBeenCalledWith(cards, [{ kind: "restore" }], true);
  cleanup();
  const again = show({ kind: "cards", cards, point }, { kind: "trash" });
  const purge = screen.getByRole("menuitem", { name: "永久删除…" });
  expect(purge.className).toContain("is-danger");
  fireEvent.click(purge);
  expect(again.a.purge).toHaveBeenCalledWith(cards);
});

it("空白处：导入、从剪贴板导入、全选与图片大小", async () => {
  const { rows, a } = show({ kind: "blank", point });
  expect(rows()).toEqual(["导入", "从剪贴板导入Ctrl V", "全选Ctrl A", "图片大小"]);
  fireEvent.click(screen.getByRole("menuitem", { name: /全选/ }));
  expect(a.selectAll).toHaveBeenCalled();
  await waitFor(() => expect(a.clipboardHasImage).toHaveBeenCalled());
});

it("空白处：剪贴板有图片时可从剪贴板导入（#105）", async () => {
  const { menu, a } = show({ kind: "blank", point });
  const paste = within(menu).getByRole("menuitem", { name: /从剪贴板导入/ });
  await waitFor(() => expect(paste.getAttribute("aria-disabled")).not.toBe("true"));
  expect(a.clipboardHasImage).toHaveBeenCalled();
  fireEvent.click(paste);
  expect(a.importClipboard).toHaveBeenCalled();
});

it("空白处：剪贴板没有图片时从剪贴板导入禁用", async () => {
  const a = actions();
  a.clipboardHasImage = vi.fn(async () => false);
  const { menu } = show({ kind: "blank", point }, { kind: "all" }, a);
  const paste = within(menu).getByRole("menuitem", { name: /从剪贴板导入/ });
  await waitFor(() => expect(paste.getAttribute("aria-disabled")).toBe("true"));
  fireEvent.click(paste);
  expect(a.importClipboard).not.toHaveBeenCalled();
});

it("未提供文件夹浮层时右键不显示文件夹入口", () => {
  const one = card("1");
  show({ kind: "cards", cards: [one], point });
  expect(screen.queryByRole("menuitem", { name: /移到文件夹|加入文件夹/ })).toBeNull();
});

it("子菜单：内容分级与加入参考组", async () => {
  const one = card("1");
  const { a } = show({ kind: "cards", cards: [one], point });
  fireEvent.click(screen.getByRole("menuitem", { name: "内容分级" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "成人" }));
  expect(a.edit).toHaveBeenCalledWith([one], [{ kind: "setRating", rating: "explicit" }], false);
  cleanup();
  const again = show({ kind: "cards", cards: [one], point });
  fireEvent.click(screen.getByRole("menuitem", { name: "加入参考组" }));
  // 没有名称的参考组写“未命名”加新建时间，几个未命名的分得清。
  expect(await screen.findByRole("menuitem", { name: /^未命名 11月18日/ })).toBeTruthy();
  // 同一层里图标全员齐配：“新参考组”与各组都带。
  const level = screen.getByRole("menuitem", { name: "新参考组" }).closest<HTMLElement>("[role=menu]")!;
  const rows = levelRows(level);
  expect(rows.map((row) => row.getAttribute("role"))).toEqual(["menuitem", "separator", "menuitem", "menuitem"]);
  expect(rows.filter((row) => row.matches("[role=menuitem]") && !row.querySelector(".k-item-ind svg"))).toEqual([]);
  fireEvent.click(await screen.findByRole("menuitem", { name: "光影" }));
  expect(again.a.addToGroup).toHaveBeenCalledWith([one], "g1", point);
});

it("加入参考组里可以直接新建一组，一组都没有时也可以", async () => {
  const cards = [card("1"), card("2")];
  const { a } = show({ kind: "cards", cards, point });
  a.groups = vi.fn(async () => []);
  fireEvent.click(screen.getByRole("menuitem", { name: "加入参考组" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "新参考组" }));
  expect(a.newGroup).toHaveBeenCalledWith(cards, point);
  expect(a.addToGroup).not.toHaveBeenCalled();
});

it("多张来自不同图库时也没有移到文件夹", () => {
  const { menu } = show({ kind: "cards", cards: [card("1"), card("2", { libraryId: "L2" })], point });
  expect(within(menu).queryByRole("menuitem", { name: /移到文件夹|加入文件夹/ })).toBeNull();
});

it("图片大小子菜单：几档预设，当前一档打勾，选中即提交", async () => {
  const { a } = show({ kind: "blank", point });
  fireEvent.click(screen.getByRole("menuitem", { name: "图片大小" }));
  const current = await screen.findByRole("menuitemradio", { name: "中" });
  expect(current.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("menuitemradio", { name: "大" }));
  expect(a.setDensity).toHaveBeenCalledWith(320);
});

it("导入子菜单：图片文件、整个文件夹、从 Eagle", async () => {
  const { a } = show({ kind: "blank", point });
  fireEvent.click(screen.getByRole("menuitem", { name: "导入" }));
  expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(
    expect.arrayContaining(["图片Ctrl O", "文件夹", "从 Eagle…"]),
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "从 Eagle…" }));
  expect(a.importFrom).toHaveBeenCalledWith("eagle");
});

it("空白处：给出「叠放图集」开关时多出一项勾选，点它切换（#418）", async () => {
  const toggle = vi.fn();
  render(
    <ContextMenu.Root open>
      <MenuPopup label="图片墙菜单">
        <WallMenu
          target={{ kind: "blank", point }}
          scope={{ kind: "all" }}
          density={240}
          actions={actions()}
          stackSets={{ on: true, toggle }}
        />
      </MenuPopup>
    </ContextMenu.Root>,
  );
  const item = screen.getByRole("menuitemcheckbox", { name: "叠放图集" });
  expect(item.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(item);
  expect(toggle).toHaveBeenCalled();
});

/** 一层菜单里的行（菜单项、勾选项、子菜单入口）与分隔线，按出现的顺序。 */
function levelRows(menu: HTMLElement) {
  return [...menu.querySelectorAll<HTMLElement>(".k-menu-list > *, .k-menu-list > [role=group] > *")].filter((el) =>
    el.matches("[role^=menuitem], [role=separator]"),
  );
}

// 右键菜单的模具（design/ui-system/components.md「菜单」）：三列扫描标尺、没有孤岛、禁用项不写长句。
it.each([
  ["单张", { kind: "cards", cards: [card("1")], point } as WallMenuTarget],
  ["多张", { kind: "cards", cards: [card("1"), card("2")], point } as WallMenuTarget],
  ["空白处", { kind: "blank", point } as WallMenuTarget],
])("%s：有图标就全员齐配；分隔线之间不夹单独一项；禁用项没有行尾说明", (_, target) => {
  render(
    <ContextMenu.Root open>
      <MenuPopup label="图片墙菜单">
        <WallMenu
          target={target}
          scope={{ kind: "all" }}
          density={240}
          actions={actions()}
          inspectorOpen={false}
          onToggleInspector={() => {}}
          stackSets={{ on: false, toggle: () => {} }}
        />
      </MenuPopup>
    </ContextMenu.Root>,
  );
  const rows = levelRows(screen.getByRole("menu"));
  const items = rows.filter((row) => row.getAttribute("role") !== "separator");
  const withIcon = items.filter((row) => row.querySelector(".k-item-ind svg"));
  expect(withIcon.length === 0 || withIcon.length === items.length, "左槽图标缺了一颗").toBe(true);
  const runs = rows
    .map((row) => (row.getAttribute("role") === "separator" ? "|" : "x"))
    .join("")
    .split("|");
  expect(
    runs.slice(1, -1).filter((run) => run.length === 1),
    "两条分隔线夹着单独一项",
  ).toEqual([]);
  for (const row of items.filter((r) => r.getAttribute("aria-disabled") === "true"))
    expect(row.querySelector(".k-item-meta")).toBeNull();
});

const manyGroups = (count: number) =>
  vi.fn(async () =>
    Array.from({ length: count }, (_, i) => ({
      id: `g${i}`,
      // 最后两个同名：按 id 选，不按名称。
      name: i >= count - 2 ? "光影" : `参考组 ${i}`,
      memberCount: i,
      libraryIds: ["L1"],
      createdAt: 0,
      updatedAt: 0,
      problem: null,
    })),
  );

const NONE: ReadonlySet<string> = new Set();

/** 与图片墙一样：右键菜单一关就卸载，参考组名单由外面的页面持有。 */
function Page({
  a,
  safe = false,
  scope = { kind: "all" },
  selected = NONE,
  target = card("1"),
}: {
  a: WallMenuActions;
  safe?: boolean;
  scope?: BrowseScope;
  selected?: ReadonlySet<string>;
  target?: BrowserCard;
}) {
  const [open, setOpen] = useState(false);
  const groups = useWallPickers(safe, JSON.stringify(scope), selected, vi.fn());
  return (
    <>
      <ContextMenu.Root open={open} onOpenChange={setOpen}>
        <ContextMenu.Trigger render={<div tabIndex={0} data-testid="card" />} />
        {open && (
          <MenuPopup label="图片墙菜单">
            <WallMenu
              target={{ kind: "cards", cards: [target], point }}
              scope={scope}
              density={240}
              actions={a}
              onPickGroup={groups.onPickGroup}
              onPickFolder={groups.onPickFolder}
            />
          </MenuPopup>
        )}
      </ContextMenu.Root>
      {groups.view}
    </>
  );
}

async function openGroupPicker(a: WallMenuActions) {
  const view = render(<Page a={a} />);
  const origin = screen.getByTestId("card");
  origin.focus();
  fireEvent.contextMenu(origin);
  fireEvent.click(await screen.findByRole("menuitem", { name: "加入参考组…" }));
  const search = await screen.findByRole("combobox", { name: "查找参考组" });
  await waitFor(() => expect(document.activeElement).toBe(search));
  return { ...view, origin, search };
}

it("参考组多时关掉菜单，改在能查找、能滚的浮层里按 id 选，焦点回到图片", async () => {
  const a = actions();
  a.groups = manyGroups(9);
  const { origin, search } = await openGroupPicker(a);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.querySelector(".k-picker .k-scroll [role=listbox]")).toBeTruthy();
  const names = await pickerNames(search);
  expect(names).toHaveLength(10);
  expect(names[0]).toBe("新参考组");
  expect(document.activeElement).toBe(origin);
  expect(a.addToGroup).not.toHaveBeenCalled();
  cleanup();

  const again = await openGroupPicker(a);
  // 每行都是勾槽、图标、名称、张数，名称前不空着一截。
  const [create, ...options] = screen.getAllByRole("option");
  expect(create!.querySelector(".k-picker-icon > .kubai-icon-plus")).toBeTruthy();
  expect(options.every((row) => row.querySelector(".k-picker-icon > .kubai-icon-layout-dashboard"))).toBe(true);
  // 写入去处：打开时什么都不高亮，回车不会加进哪一组。
  fireEvent.keyDown(again.search, { key: "Enter" });
  expect(a.addToGroup).not.toHaveBeenCalled();
  await pickValue(again.search, "g8");
  expect(a.addToGroup).toHaveBeenCalledExactlyOnceWith([card("1")], "g8", point);
  expect(document.activeElement).toBe(again.origin);
});

it("参考组多时浮层第一行也能新建一组，焦点回到图片", async () => {
  const a = actions();
  a.groups = manyGroups(9);
  const { origin, search } = await openGroupPicker(a);
  fireEvent.change(search, { target: { value: "新参考组" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(a.newGroup).toHaveBeenCalledExactlyOnceWith([card("1")], point);
  expect(a.addToGroup).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
  expect(document.activeElement).toBe(origin);
});

it("参考组名单开着时换了安全模式就收起，不加入", async () => {
  const a = actions();
  a.groups = manyGroups(9);
  const { rerender } = await openGroupPicker(a);
  rerender(<Page a={a} safe />);
  await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
  expect(a.addToGroup).not.toHaveBeenCalled();
});

it("参考组不多时仍是子菜单；名单读不到时在子菜单里说原因", async () => {
  const a = actions();
  a.groups = manyGroups(7);
  const view = render(<Page a={a} />);
  fireEvent.contextMenu(screen.getByTestId("card"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "加入参考组" }));
  expect(await screen.findAllByRole("menuitem", { name: "光影" })).toHaveLength(2);
  view.unmount();
  a.groups = vi.fn(() => Promise.reject({ code: "message", message: "读不出参考组" }));
  render(<Page a={a} />);
  fireEvent.contextMenu(screen.getByTestId("card"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "加入参考组" }));
  expect(await screen.findByText("读不出参考组")).toBeTruthy();
});

async function openFolderPicker(a: WallMenuActions, scope: BrowseScope, item: string) {
  fakeBackend.typed({
    workspace_sidebar: { all: 1, trash: 0, folders: [{ id: "F1", name: "人物", count: 1, children: [] }] },
    workspace_directories: { status: { revision: "1", libraries: [] }, providers: [], registrationOrder: [] },
  });
  render(<Page a={a} scope={scope} />);
  const origin = screen.getByTestId("card");
  origin.focus();
  fireEvent.contextMenu(origin);
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  fireEvent.click(await screen.findByRole("option", { name: /人物/ }));
  await waitFor(() => expect(document.activeElement).toBe(origin));
}

it("只右键一张图也能放进文件夹：看着文件夹时是移到，别处是加入，焦点回到图片", async () => {
  const a = actions();
  await openFolderPicker(a, { kind: "folderTree", id: "F9" }, "移到文件夹…");
  expect(a.putInFolder).toHaveBeenLastCalledWith([card("1")], {
    libraryId: "L1",
    folderId: "F1",
    name: "人物",
    from: "F9",
  });
  cleanup();
  await openFolderPicker(a, { kind: "all" }, "加入文件夹…");
  expect(a.putInFolder).toHaveBeenLastCalledWith([card("1")], {
    libraryId: "L1",
    folderId: "F1",
    name: "人物",
    from: null,
  });
});

it.each([
  ["换了文件夹", { scope: { kind: "folderTree", id: "F2" } as BrowseScope }],
  ["换了选择", { selected: new Set(["2"]) }],
])("文件夹名单还没读到时%s，读到后不再打开", async (_name, next) => {
  const sidebar = Promise.withResolvers<Sidebar>();
  fakeBackend.typed({
    workspace_sidebar: () => sidebar.promise,
    workspace_directories: { status: { revision: "1", libraries: [] }, providers: [], registrationOrder: [] },
  });
  const a = actions();
  const view = render(<Page a={a} />);
  fireEvent.contextMenu(screen.getByTestId("card"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "加入文件夹…" }));
  view.rerender(<Page a={a} {...next} />);
  await act(async () =>
    sidebar.resolve({ all: 1, trash: 0, folders: [{ id: "F1", name: "人物", count: 1, children: [] }] }),
  );
  expect(screen.queryByRole("option")).toBeNull();
  expect(a.putInFolder).not.toHaveBeenCalled();
});

it("一摞图里有别的图库的页时，不能只移走一部分：这一项禁用并说明", async () => {
  // 即使异库页在封面所属的图库里另有副本，也不能改写那份副本。
  const pages = [card("1"), card("2", { libraryId: "L2", imageId: "other" })];
  const stack = card("1", { set: { key: "pixiv:1", pages } } as Partial<BrowserCard>);
  render(<Page a={actions()} target={stack} />);
  fireEvent.contextMenu(screen.getByTestId("card"));
  const item = await screen.findByRole("menuitem", { name: /加入文件夹…/ });
  expect(item.getAttribute("aria-disabled")).toBe("true");
  expect(document.body.innerHTML).toContain("这一摞图来自不同图库");
});
