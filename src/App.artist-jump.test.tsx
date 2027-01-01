import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { setMedia } from "./test/platform";
import { work } from "./pixiv/PixivHome.fixtures";
import { App } from "./App";
import { backend, select, target, other, lastQuery, tile } from "./App.folder-directory.fixtures";
import { smartFoldersMirror } from "./state/smartFolders";
import { status, account } from "./subscriptions/subscriptions.fixtures";
import "./test/subscriptionsPage";
import type { Artist } from "./bindings/Artist";
import type { Feed } from "./bindings/Feed";
import type { ImageDetail } from "./bindings/ImageDetail";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(cleanup);

const resolve = "subscription_resolve_image_artist";
const artist = { userId: "9", name: "同名画师" };
const button = () => screen.findByRole("button", { name: "在订阅页查看这位画师" });
const detail = (libraryId: string, imageId: string): ImageDetail => ({
  id: imageId,
  originalName: libraryId + "/" + imageId,
  width: 10,
  height: 10,
  collectedAt: 0,
  sourceLinks: [],
  folders: [],
  note: { manual: null, sources: [] },
  deletedAt: null,
  versions: { previous: null, newer: [] },
  taggingFailure: null,
  rating: { imageId, manual: null, suggested: null, effective: null },
  pixivWorkId: libraryId === "L1" ? "41" : "42",
});
function start(initial = status(), multi = false, stack = false) {
  const fake = backend({
    cards: stack
      ? [{ ...other, set: { key: "pixiv:42", pages: [other, target] } }]
      : multi
        ? [{ ...other, sources: [...other.sources, ...target.sources] }]
        : [other, target],
  });
  fake.on("smart_folders", ({ libraryId }) =>
    libraryId === "L2"
      ? [
          {
            id: "SF1",
            name: "横图",
            parentId: null,
            folderId: null,
            ord: 0,
            scope: { kind: "library" },
            scopeBase: { kind: "library" },
            editToken: "token",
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
  fake.on("subscription_status", initial);
  fake.on("subscriptions", []);
  fake.on("subscription_browse", { works: [], next: null });
  fake.on("subscription_artist_profile", ({ userId }) => ({
    kind: "fresh",
    artist: { userId, name: null, avatar: null },
    bio: null,
  }));
  fake.on(resolve, artist);
  fake.on("image", ({ libraryId, imageId }) => detail(libraryId, imageId));
  render(<App />);
  return fake;
}
const back = async () => fireEvent.click((await screen.findAllByRole("button", { name: "返回图库" }))[0]!);

it.each(["all", "library", "viewer", "copies", "folder", "unassigned", "smart", "stack", "reduced"])(
  "从 %s 直达只读目标画师，回原来源和焦点",
  async (mode) => {
    if (mode === "reduced") setMedia("(prefers-reduced-motion: reduce)", true);
    const fake = start(status(), mode === "copies", mode === "stack");
    if (mode === "stack") {
      const badge = await screen.findByRole("button", { name: "2 张" });
      fireEvent.keyDown(tile(other.id), { key: " " });
      expect(screen.queryByText("画师页")).toBeNull();
      fireEvent.click(badge);
    }
    if (["library", "folder", "unassigned", "smart"].includes(mode))
      fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1]!);
    if (mode === "folder") fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
    if (mode === "unassigned") fireEvent.click(await screen.findByRole("button", { name: "未归类（0 张）" }));
    if (mode === "smart") {
      await waitFor(() => expect(document.querySelector('button[data-folder-id="SF1"]')).toBeTruthy());
      fireEvent.click(document.querySelector('button[data-folder-id="SF1"]')!);
      await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "smartFolder", id: "SF1" }));
      const field = screen.getByRole("combobox", { name: "查找参考图" });
      fireEvent.change(field, { target: { value: "夜空" } });
      fireEvent.keyDown(field, { key: "Enter" });
      await waitFor(() => expect(lastQuery(fake).conditions.conditions.length).toBeGreaterThan(0));
    }
    if (mode === "stack") {
      await waitFor(() => expect(tile(target.id)).toBeTruthy());
      fireEvent.keyDown(tile(target.id), { key: "Enter" });
    } else await select(mode === "copies" ? other.id : target.id);
    if (mode === "copies") fireEvent.click(await screen.findByRole("button", { name: "L2" }));
    if (mode === "viewer") fireEvent.keyDown(tile(target.id), { key: "Enter" });
    await screen.findByText("L2/j9", { selector: ".insp-file-name" });
    const before = lastQuery(fake);
    const entry = await button();
    fireEvent.mouseEnter(entry);
    entry.focus();
    expect(fake.calls(resolve)).toHaveLength(0);
    fireEvent.click(entry);
    await waitFor(() => expect(fake.calls("subscription_browse").length).toBeGreaterThan(0));
    expect(fake.calls(resolve).map((c) => c.args)).toEqual([
      { libraryId: "L2", imageId: "j9", expectedWorkId: "42", safeMode: false, ownerUserId: "1" },
    ]);
    for (const call of fake.calls("subscription_browse"))
      expect(call.args.feed).toMatchObject({ kind: "artist", userId: "9", manga: false });
    await back();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "在订阅页查看这位画师" })),
    );
    expect(screen.getByText("L2/j9", { selector: ".insp-file-name" })).toBeTruthy();
    expect(lastQuery(fake)).toEqual(before);
    if (mode === "viewer") expect(document.querySelector(".viewer")).toBeTruthy();
  },
);

it("到了画师页，焦点落在“返回图库”上，键盘和读屏接着用", async () => {
  start();
  await select(target.id);
  const entry = await button();
  entry.focus();
  fireEvent.click(entry);
  await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("返回图库"));
  expect(document.activeElement?.closest(".pw-top-island")).toBeTruthy();
});

it("返回时机器卡住，详情晚几帧才读回来：焦点仍回到原按钮，不改落到图片卡上", async () => {
  setMedia("(prefers-reduced-motion: reduce)", true);
  const fake = start();
  await select(target.id);
  fireEvent.click(await button());
  await screen.findAllByRole("button", { name: "返回图库" });
  const read = Promise.withResolvers<void>();
  fake.on("image", ({ libraryId, imageId }) => read.promise.then(() => detail(libraryId, imageId)));
  // 主线程一卡，两帧之间就过去一秒：按时刻算早已到点，其实只走了一两帧。
  let now = performance.now();
  const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 1000));
  try {
    await back();
    for (let i = 0; i < 5; i++) await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    await act(async () => read.resolve());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "在订阅页查看这位画师" })),
    );
  } finally {
    clock.mockRestore();
  }
});

it("慢请求 A B A 和双击不跳旧图", async () => {
  const fake = start(status(), true);
  let finish!: (artist: Artist) => void;
  fake.on(
    resolve,
    () =>
      new Promise<Artist>((res) => {
        finish = res;
      }),
  );
  await select(other.id);
  const entry = await button();
  fireEvent.click(entry);
  fireEvent.click(entry);
  expect(fake.calls(resolve)).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "L2" }));
  await screen.findByRole("heading", { name: "L2/j9" });
  fireEvent.click(screen.getByRole("button", { name: "L1" }));
  await screen.findByRole("heading", { name: "L1/i1" });
  await act(async () => finish(artist));
  expect(screen.queryByRole("main", { name: "订阅" })).toBeNull();
  expect((await button()).getAttribute("aria-busy")).toBe("false");
});

it("断网原处重试，不可读时不换页", async () => {
  const fake = start();
  fake.on(resolve, () => Promise.reject({ code: "subscriptionSource", reason: { code: "network" } }));
  await select(target.id);
  fireEvent.click(await button());
  await screen.findByText("无法连接 pixiv");
  fake.on(resolve, null);
  fireEvent.click(screen.getByText("重试"));
  await screen.findByText("无法查看这位画师");
  expect(fake.calls(resolve)).toHaveLength(2);
});

it("关闭、未登录、登录过期均不解析", async () => {
  const fake = start(status({ enabled: false }));
  await select(target.id);
  expect(screen.queryByText("画师页")).toBeNull();
  await act(() => emit("subscription-status", status({ login: { state: "loggedOut" } })));
  fireEvent.click(await button());
  await screen.findByText("登录 pixiv 后可以在这里看");
  expect(screen.getByText("去登录")).toBeTruthy();
  await act(() => emit("subscription-status", status({ login: { state: "expired", account } })));
  fireEvent.click(await button());
  expect(fake.calls(resolve)).toHaveLength(0);
});

it("“pixiv 作品”在订阅页打开这件作品；关掉它就回到原图，焦点回到原按钮，心形记得收藏", async () => {
  const fake = start();
  fake.on("subscription_work", work("42", { bookmarked: true }));
  fake.on("subscription_collected", []);
  await select(target.id);
  const entry = await screen.findByRole("button", { name: "在订阅页查看这件作品" });
  expect(screen.getByRole("button", { name: "在 pixiv 收藏" })).toBeTruthy();
  entry.focus();
  expect(fake.calls("subscription_work")).toHaveLength(0);
  fireEvent.click(entry);
  await screen.findByRole("region", { name: "原图查看器" });
  expect(screen.getAllByText(/作品42/).length).toBeGreaterThan(0);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "在订阅页查看这件作品" })),
  );
  expect(screen.getByRole("heading", { name: "L2/j9" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "取消 pixiv 收藏" }).getAttribute("aria-pressed")).toBe("true");
});

it.each([
  ["一页", 1],
  ["多页", 3],
])("“pixiv 作品”从图片墙那一格飞出，关掉飞回那一格；%s的作品", async (_, pageCount) => {
  const at = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.dataset.wallItem === undefined ? new DOMRect(0, 0, 1000, 800) : new DOMRect(10, 20, 100, 140);
  });
  document.documentElement.style.setProperty("--t-slow", "260ms");
  document.documentElement.style.setProperty("--t-fast", "120ms");
  document.documentElement.style.setProperty("--t", "200ms");
  try {
    const fake = start();
    fake.on("subscription_work", work("42", { pageCount }));
    fake.on("subscription_collected", []);
    await select(target.id);
    Object.defineProperties(tile(target.id).querySelector("img")!, {
      naturalWidth: { value: 100 },
      naturalHeight: { value: 140 },
    });
    fireEvent.click(await screen.findByRole("button", { name: "在订阅页查看这件作品" }));
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    const flier = () => document.querySelector<HTMLElement>(".viewer-flier");
    const column = document.querySelector<HTMLElement>(".app-column")!;
    expect(column.dataset.swapOver).toBe("true");
    if (pageCount > 1) {
      expect(viewer.dataset.flight).toBe("fade-in");
      return;
    }
    expect(viewer.dataset.flight).toBe("fly-in");
    expect(flier()!.style.left).toBe("10px");
    expect(tile(target.id).closest<HTMLElement>("[data-wall-item]")!.dataset.flying).toBe("");
    await waitFor(() => expect(viewer.dataset.flight).toBeUndefined());
    await waitFor(() => expect(column.dataset.swapOver).toBeUndefined());
    fireEvent.keyDown(viewer, { key: "Escape" });
    expect(viewer.dataset.flight).toBe("land");
    expect(flier()).not.toBeNull();
    expect(column.dataset.swapOver).toBe("true");
    await waitFor(() => expect(flier()).toBeNull());
    expect(tile(target.id).closest<HTMLElement>("[data-wall-item]")!.dataset.flying).toBeUndefined();
  } finally {
    at.mockRestore();
    for (const name of ["--t-slow", "--t-fast", "--t"]) document.documentElement.style.removeProperty(name);
  }
});

it.each(["account", "section", "search"])("等待时切换 %s 丢弃旧结果", async (change) => {
  const fake = start();
  let finish!: (artist: Artist) => void;
  fake.on(
    resolve,
    () =>
      new Promise<Artist>((res) => {
        finish = res;
      }),
  );
  await select(target.id);
  fireEvent.click(await button());
  if (change === "account") {
    await act(() => emit("subscription-status", status({ login: { state: "loggedOut" } })));
    await act(() => emit("subscription-status", status()));
  } else if (change === "section") {
    fireEvent.click(screen.getByRole("button", { name: "参考组" }));
    fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
  } else {
    const field = screen.getByRole("combobox", { name: "查找参考图" });
    fireEvent.change(field, { target: { value: "新查找" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(fake.calls("workspace_resolve").length).toBeGreaterThan(0));
  }
  await act(async () => finish(artist));
  expect(screen.queryByRole("main", { name: "订阅" })).toBeNull();
  expect(fake.calls("subscription_browse")).toHaveLength(0);
});

it("登录入口沿用首次说明，不自动续跳", async () => {
  const fake = start(status({ login: { state: "loggedOut" } }));
  await select(target.id);
  fireEvent.click(await button());
  fireEvent.click(await screen.findByRole("button", { name: "去登录" }));
  await screen.findByRole("dialog");
  expect(fake.calls(resolve)).toHaveLength(0);
});

it("安全模式收起原图后返回不重新打开", async () => {
  const fake = start();
  await select(target.id);
  fireEvent.keyDown(tile(target.id), { key: "Enter" });
  await waitFor(() => expect(document.querySelector(".viewer")).toBeTruthy());
  fireEvent.click(await button());
  await screen.findAllByRole("button", { name: "返回图库" });
  fake.on("safe_mode", true);
  await act(() => emit("library-event", { kind: "safeModeChanged", libraryId: "L2", on: true }));
  await back();
  await screen.findByText("无法定位这张图");
  expect(document.querySelector(".viewer")).toBeNull();
  expect(screen.queryByText("画师页")).toBeNull();
});

it.each([true, false])("本机命中后断网也可返回，缓存首屏 %s", async (cached) => {
  const fake = start();
  fake.on("subscription_browse", ({ cacheOnly }) =>
    cacheOnly
      ? { works: cached ? [work("1")] : [], next: null }
      : Promise.reject({ code: "subscriptionSource", reason: { code: "network" } }),
  );
  fake.on("subscription_collected", []);
  await select(target.id);
  fireEvent.click(await button());
  await waitFor(() => expect(fake.calls("subscription_browse").some((c) => !c.args.cacheOnly)).toBe(true));
  if (cached) await screen.findByRole("option", { name: "作品1，画师" });
  await back();
  await button();
  expect(fake.calls(resolve)).toHaveLength(1);
});

it("直达后同账号失效保留画师页和返回，禁止再次解析", async () => {
  const fake = start();
  await select(target.id);
  fireEvent.click(await button());
  await screen.findAllByRole("button", { name: "返回图库" });
  await act(() => emit("subscription-status", status({ login: { state: "expired", account } })));
  await screen.findByText("重新登录");
  expect(screen.queryAllByRole("button", { name: "返回图库" }).length).toBeGreaterThan(0);
  expect(fake.calls("subscription_browse").map((c) => c.args.feed)).not.toContainEqual(
    expect.objectContaining({ kind: "following" }),
  );
  await back();
  fireEvent.click(await button());
  expect(fake.calls(resolve)).toHaveLength(1);
});

it("返回动画中聚焦查找框后不再抢回焦点", async () => {
  start();
  await select(target.id);
  fireEvent.click(await button());
  await back();
  expect(document.querySelector('[data-swap-under="return"]')).toBeTruthy();
  const field = screen.getByRole("combobox", { name: "查找参考图" });
  act(() => field.focus());
  expect(document.activeElement).toBe(field);
  await waitFor(() => expect(document.querySelector('[data-swap-under="return"]')).toBeNull());
  await button();
  await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
  expect(document.activeElement === field).toBe(true);
});

it("navigates between the wall, folder and artist once per side button gesture", async () => {
  const fake = start();
  fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1]!);
  fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
  await select(target.id);
  fireEvent.click(await button());
  await screen.findAllByRole("button", { name: "返回图库" });
  for (const type of ["pointerup", "mouseup", "auxclick"])
    expect(fireEvent(window, new MouseEvent(type, { button: 3, cancelable: true }))).toBe(false);
  await button();
  const folder = lastQuery(fake).scope;
  expect(folder).toMatchObject({ scope: { kind: "folderTree" } });
  const alt = (key: string) => fireEvent.keyDown(window, { key, altKey: true });
  expect(alt("ArrowLeft")).toBe(false);
  await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ scope: { kind: "all" } }));
  alt("ArrowLeft");
  await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));
  alt("ArrowRight");
  await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ scope: { kind: "all" } }));
  fireEvent.mouseUp(window, { button: 4 });
  await waitFor(() => expect(lastQuery(fake).scope).toEqual(folder));
  const before = fake.calls("subscription_browse").length;
  fireEvent.mouseUp(window, { button: 4 });
  await waitFor(() => expect(fake.calls("subscription_browse").length).toBeGreaterThan(before));
  expect(fake.calls("subscription_browse").at(-1)?.args.feed).toMatchObject({ kind: "artist", userId: "9" });
});

it("keeps input and modal focus, then closes the viewer without moving the history cursor", async () => {
  const fake = start();
  fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1]!);
  await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ libraryId: "L2" }));
  const field = screen.getByRole("combobox", { name: "查找参考图" });
  act(() => field.focus());
  expect(fireEvent.keyDown(field, { key: "ArrowLeft", altKey: true })).toBe(false);
  expect(fireEvent.mouseUp(window, { button: 3 })).toBe(false);
  act(() => field.blur());
  const modal = document.createElement("div");
  modal.setAttribute("role", "dialog");
  document.body.append(modal);
  try {
    expect(fireEvent.mouseUp(window, { button: 3 })).toBe(false);
  } finally {
    modal.remove();
  }
  await select(target.id);
  fireEvent.keyDown(tile(target.id), { key: "Enter" });
  await waitFor(() => expect(document.querySelector(".viewer")).toBeTruthy());
  fireEvent.mouseUp(window, { button: 4 });
  expect(document.querySelector(".viewer")).toBeTruthy();
  fireEvent.mouseUp(window, { button: 3 });
  await waitFor(() => expect(document.querySelector(".viewer")).toBeNull());
  expect(lastQuery(fake).scope).toMatchObject({ libraryId: "L2" });
  fireEvent.mouseUp(window, { button: 3 });
  await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));
});

it("discards a restricted folder when safe mode changes", async () => {
  const fake = start();
  fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1]!);
  fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
  await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ scope: { kind: "folderTree" } }));
  fireEvent.click(screen.getByRole("button", { name: /全部图片/ }));
  await waitFor(() => expect(lastQuery(fake).scope).toEqual({ kind: "all" }));
  fake.on("safe_mode", true);
  await act(() => emit("safe-mode-setting", true));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /安全模式/ }).getAttribute("aria-pressed")).toBe("true"),
  );
  fireEvent.mouseUp(window, { button: 3 });
  fireEvent.keyDown(window, { key: "ArrowRight", altKey: true });
  expect(lastQuery(fake).scope).toEqual({ kind: "all" });
});

it("returns to a smart folder after traversing subscription tabs", async () => {
  const fake = start();
  fireEvent.click((await screen.findAllByRole("button", { name: "甲库（2 张）" }))[1]!);
  const smart = () => document.querySelector('button[data-folder-id="SF1"]');
  await waitFor(() => expect(smart()).toBeTruthy());
  fireEvent.click(smart()!);
  const scope = { kind: "smartFolder", libraryId: "L2", id: "SF1" };
  await waitFor(() => expect(lastQuery(fake).scope).toEqual(scope));
  fireEvent.keyDown(window, { ctrlKey: true, key: "4" });
  const tab = (name: string) => document.querySelector(`.pw-main button[aria-label="${name}"]`);
  await waitFor(() => expect(tab("新作")?.getAttribute("aria-current")).toBe("page"));
  fireEvent.click(tab("推荐")!);
  expect(tab("推荐")?.getAttribute("aria-current")).toBe("page");
  fireEvent.mouseUp(window, { button: 3 });
  expect(tab("新作")?.getAttribute("aria-current")).toBe("page");
  fireEvent.mouseUp(window, { button: 3 });
  await waitFor(() => expect(document.querySelector(".pw-main")).toBeNull());
  expect(lastQuery(fake).scope).toEqual(scope);
  fireEvent.mouseUp(window, { button: 3 });
  await waitFor(() => expect(lastQuery(fake).scope).toMatchObject({ kind: "library", libraryId: "L2" }));
  fireEvent.mouseUp(window, { button: 4 });
  await waitFor(() => expect(lastQuery(fake).scope).toEqual(scope));
});

it.each(["all", "other library", "deleted", "safe mode"])(
  "validates smart-folder history after leaving for %s",
  async (destination) => {
    const fake = start();
    const libraries = () => screen.findAllByRole("button", { name: "甲库（2 张）" });
    fireEvent.click((await libraries())[1]!);
    const smart = () => document.querySelector('button[data-folder-id="SF1"]');
    await waitFor(() => expect(smart()).toBeTruthy());
    fireEvent.click(smart()!);
    const scope = { kind: "smartFolder", libraryId: "L2", id: "SF1" };
    await waitFor(() => expect(lastQuery(fake).scope).toEqual(scope));
    const rows = smartFoldersMirror.snapshot("L2").value!;
    expect(rows.map((row) => row.id)).toContain("SF1");
    if (destination === "other library") fireEvent.click((await libraries())[0]!);
    else fireEvent.click(screen.getByRole("button", { name: /全部图片/ }));
    await waitFor(() => expect(smart()).toBeNull());
    expect(smartFoldersMirror.snapshot("L2").value).toBeNull();
    const reload = Promise.withResolvers<typeof rows>();
    fake.on("smart_folders", ({ libraryId }) => (libraryId === "L2" ? reload.promise : []));
    const before = lastQuery(fake).scope;
    if (destination === "other library") fireEvent.keyDown(window, { altKey: true, key: "ArrowLeft" });
    else fireEvent.mouseUp(window, { button: 3 });
    await waitFor(() => expect(smartFoldersMirror.snapshot("L2").loading).toBe(true));
    expect(lastQuery(fake).scope).toEqual(before);
    if (destination === "safe mode") {
      fake.on("safe_mode", true);
      await act(() => emit("safe-mode-setting", true));
    }
    await act(async () => reload.resolve(destination === "deleted" ? [] : rows));
    if (destination === "safe mode") {
      expect(lastQuery(fake).scope).toEqual({ kind: "all" });
      return;
    }
    const expected = destination === "deleted" ? { kind: "library", libraryId: "L2", scope: { kind: "all" } } : scope;
    await waitFor(() => expect(lastQuery(fake).scope).toEqual(expected));
  },
);

it("图库里取消收藏时打开“我的收藏”，公开列表晚到，从卡片再取消并撤销仍是非公开", async () => {
  const fake = start();
  const saved = work("42", { bookmarked: true });
  fake.on("subscription_work", saved);
  fake.on("subscription_collected", []);
  const writes = () => fake.calls("subscription_set_bookmark").map(({ args }) => args);
  const removed = Promise.withResolvers<null>();
  fake.on("subscription_set_bookmark", () => removed.promise);
  const page = Promise.withResolvers<{ works: (typeof saved)[]; next: null }>();
  // 本地缓存的第一页马上返回，只卡住联网那次。
  fake.on("subscription_browse", ({ feed, cacheOnly }) =>
    feed.kind === "bookmarks" && !cacheOnly ? page.promise : { works: [], next: null },
  );
  await select(target.id);
  fireEvent.click(await screen.findByRole("button", { name: "在 pixiv 收藏" }));
  fireEvent.click(await screen.findByRole("button", { name: "取消 pixiv 收藏" }));
  await waitFor(() => expect(writes()).toHaveLength(1));

  fireEvent.click(screen.getByRole("button", { name: "订阅" }));
  fireEvent.click(
    within(await screen.findByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: "我的收藏" }),
  );
  await waitFor(() =>
    expect(
      fake.calls("subscription_browse").some(({ args }) => (args.feed as Feed).kind === "bookmarks" && !args.cacheOnly),
    ).toBe(true),
  );
  await act(async () => removed.resolve(null));
  fake.on("subscription_set_bookmark", null);
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await screen.findByText("已在 pixiv 非公开收藏");

  await act(async () => page.resolve({ works: [saved], next: null }));
  fireEvent.click(await screen.findByRole("button", { name: "取消 pixiv 收藏“作品42”" }));
  await waitFor(() => expect(writes()).toHaveLength(3));
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  await waitFor(() => expect(writes()).toHaveLength(4));
  expect(writes()).toEqual([
    { illustId: "42", on: false, private: false, ownerUserId: "1" },
    { illustId: "42", on: true, private: true, ownerUserId: "1" },
    { illustId: "42", on: false, private: expect.any(Boolean), ownerUserId: "1" },
    { illustId: "42", on: true, private: true, ownerUserId: "1" },
  ]);
});
