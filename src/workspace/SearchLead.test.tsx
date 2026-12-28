// 查找框最前面的纸签（design/ui-system/main-window-material.md“顶栏”）：放不下时先收条件、再收范围，名字留到最后；
// 图库未连接时写在纸签上。整个应用里的点开、编辑与改范围在 src/App.smart-folders-strip.test.tsx。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SmartFolder } from "../bindings/SmartFolder";
import { fakeBackend } from "../test/backend";
import { resize } from "../test/platform";
import { SmartFolderLead } from "./SearchLead";

const text = (value: string) => ({
  any: [{ kind: "text" as const, text: value, dismissed: [] }],
  negate: false,
});
const folder: SmartFolder = {
  id: "SF1",
  name: "横图",
  parentId: null,
  folderId: null,
  ord: 0,
  query: { conditions: [text("横"), text("天空")], exact: false },
  scope: { kind: "library" },
  scopeBase: { kind: "library" },
  editToken: "SF1",
  invalidReferences: [],
};

beforeEach(() => {
  const libraries = [
    { library: { id: "L1", name: "甲库", root: "A" }, unavailable: null },
    { library: { id: "L2", name: "乙库", root: "B" }, unavailable: { code: "system" as const, detail: "离线" } },
  ];
  const status = { revision: "r1", libraries };
  fakeBackend.typed({
    safe_mode: false,
    workspace_directories: {
      status,
      registrationOrder: [],
      providers: libraries.map((registration) => ({
        registration,
        sidebar: registration.unavailable ? null : { all: 0, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    },
    smart_folders: [folder],
    smart_folder_counts: [{ id: "SF1", count: 3 }],
    workspace_resolve: {
      conditions: ["横", "天空"].map((value) => ({
        negate: false,
        any: [{ kind: "text" as const, text: value, tags: [], similar: [], ratings: [] }],
      })),
    },
  });
  // jsdom 不排版：图标 14、箭头 12、名字 52、范围 70、每个条件 40、“2 个条件”52；全写出来 265，加上按钮自带的内边距。
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(52);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("search-lead-icon")) return 14;
    if (this.classList.contains("search-lead-chevron-box")) return 12;
    if (this.classList.contains("search-lead-scope")) return 70;
    if (this.classList.contains("search-lead-count")) return 52;
    return this.parentElement?.classList.contains("smart-folder-query") ? 40 : 0;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const onFit = vi.fn();
const at = (current: { folder: SmartFolder; libraryId: string }) => {
  const stable = { ...current, safe: false, edit: vi.fn(), widen: vi.fn() };
  return (room: number) => <SmartFolderLead current={stable} room={room} onFit={onFit} />;
};
const lead = () => document.querySelector<HTMLElement>(".search-lead")!;
const PARTS = ".k-name, .search-lead-scope, .smart-folder-query > span, .search-lead-count";
/** 纸签上看得见的几段。 */
const written = () =>
  [...lead().querySelectorAll<HTMLElement>(PARTS)]
    .filter((part) => !part.closest("[data-collapsed]"))
    .map((part) => part.textContent);

it("变窄时依次收起条件、范围，最后只剩图标；放宽后原样回来", () => {
  const view = at({ folder, libraryId: "L1" });
  const { rerender } = render(view(280));
  expect(written()).toEqual(["横图", "整个图库", "“横”", "“天空”"]);
  rerender(view(240));
  expect(written()).toEqual(["横图", "整个图库", "2 个条件"]);
  rerender(view(180));
  expect(written()).toEqual(["横图", "整个图库"]);
  rerender(view(100));
  expect(written()).toEqual(["横图"]);
  expect(lead().dataset.bare).toBeUndefined();
  rerender(view(60));
  expect(written()).toEqual([]);
  expect(lead().dataset.bare).toBe("");
  // 只剩图标时读屏仍念名字与范围。
  expect(screen.getByRole("button", { name: "横图 整个图库" })).toBe(lead());
  rerender(view(280));
  expect(written()).toEqual(["横图", "整个图库", "“横”", "“天空”"]);
});

it("卡片开着时纸签写着的不变，关上再按新的宽度收", async () => {
  const view = at({ folder, libraryId: "L1" });
  const { rerender } = render(view(280));
  fireEvent.click(lead());
  const card = await screen.findByRole("dialog", { name: "横图" });
  rerender(view(100));
  expect(written()).toEqual(["横图", "整个图库", "“横”", "“天空”"]);
  fireEvent.keyDown(card, { key: "Escape" });
  await waitFor(() => expect(written()).toEqual(["横图"]));
});

it("只剩图标时内边距归零，再量一次名字也不会只露出一个字", () => {
  const view = at({ folder, libraryId: "L1" });
  const { rerender } = render(view(60));
  // 与样式表一样：写着字时两边 8 + 6，只剩图标时画成 0。
  lead().style.setProperty("--lead-start", "8px");
  lead().style.setProperty("--lead-end", "6px");
  lead().style.padding = "0";
  // 图标 14 + 箭头 12 + 内边距 14 + 名字至少 44 = 84。
  rerender(view(83));
  expect(lead().dataset.bare).toBe("");
  lead().style.padding = "0 6px 0 8px";
  rerender(view(84));
  expect(written()).toEqual(["横图"]);
});

it("连图标都放不下时整段让开，开着的卡片一起关上；放宽后原样回来", async () => {
  const view = at({ folder, libraryId: "L1" });
  const { rerender } = render(view(280));
  fireEvent.click(lead());
  await screen.findByRole("dialog", { name: "横图" });
  rerender(view(0));
  expect(lead().dataset.away).toBe("true");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "横图" })).toBeNull());
  rerender(view(280));
  expect(lead().dataset.away).toBeUndefined();
  expect(written()).toEqual(["横图", "整个图库", "“横”", "“天空”"]);
});

it("写着的几段没变、字变宽了，也让查找框重新排条件", () => {
  render(at({ folder, libraryId: "L1" })(900));
  const before = written();
  onFit.mockClear();
  act(() => resize(lead()));
  expect(onFit).toHaveBeenCalled();
  expect(written()).toEqual(before);
});

it("图库未连接时写在纸签上，条件不写；卡片里的编辑停用", async () => {
  render(at({ folder, libraryId: "L2" })(900));
  await waitFor(() => expect(lead().dataset.stateTone).toBe("offline"));
  expect(written()).toEqual(["横图", "未连接"]);
  expect(lead().querySelector(".kubai-icon-unplug")).toBeTruthy();
  fireEvent.click(lead());
  await screen.findByRole("dialog", { name: "横图" });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "编辑条件…" }).disabled).toBe(true);
});
