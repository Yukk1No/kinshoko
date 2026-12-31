import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import desktop from "../i18n/locales/zh-CN/desktop";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { resize, setMedia } from "../test/platform";
import { tipText } from "../test/tip";
import { CAPTURE_SHORTCUT_KEY, captureShortcutMirror } from "../state/settings";
import { card, deleteReceipt, entry, ipc, now, settle, shortcutView, tile } from "./CaptureHistoryPanel.fixtures";

// 截图侧栏的单列画廊（#149）：渲染、画幅、点卡片钉住与缺图。动作与收藏另见 .actions / .collect。
vi.mock("../ipc", async () => (await import("./CaptureHistoryPanel.fixtures")).ipcModule);
vi.mock("../library/SaveDestination", async () => (await import("./CaptureHistoryPanel.fixtures")).savingModule);
vi.mock(
  "../library/workspaceDirectoriesMirror",
  async () => (await import("./CaptureHistoryPanel.fixtures")).memoryModule,
);

import { CaptureHistoryPanel } from "./CaptureHistoryPanel";
import * as gallery from "./captureGallery";
import { retryCaptureHistory } from "./desktopMirrors";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

async function show(entries: CaptureEntry[]) {
  ipc.history.mockResolvedValue(entries);
  render(<CaptureHistoryPanel />);
  await settle();
}
const clock = (minutesAgo: number) =>
  new Date(now - minutesAgo * 60_000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });

describe("截图侧栏：单列画廊", () => {
  it("空的时候：画卷、“还没有记录”、说明、实底“框选屏幕”与“按 F1 随时开始”，按它开始框选", async () => {
    await show([]);
    const pane = screen.getByRole("region", { name: "截图" });
    const empty = pane.querySelector<HTMLElement>(".capture-empty")!;
    expect(empty.className).toBe("capture-empty");
    expect(empty.querySelector("svg.capture-empty-art.is-a2")!.getAttribute("aria-hidden")).toBe("true");
    expect(
      within(pane)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["框选屏幕"]);
    expect(pane.textContent).toBe("还没有记录框选屏幕后可钉在桌面或收藏框选屏幕按F1随时开始");
    // 侧栏标题已经写了“截图”，空态里不再重复。
    expect(empty.textContent).not.toContain("截图");
    const start = within(pane).getByRole("button", { name: "框选屏幕" });
    expect(start.className).toBe("k-btn is-primary capture-empty-btn");
    // 快捷键写在按钮下面一行，不嵌在按钮上。
    expect(start.querySelector("kbd")).toBeNull();
    const line = empty.querySelector(".capture-empty-shortcut")!;
    expect(line.className).toBe("k-description capture-empty-shortcut");
    expect([...line.querySelectorAll("kbd")].map((k) => k.textContent)).toEqual(["F1"]);
    await act(async () => {
      fireEvent.click(start);
    });
    expect(ipc.start).toHaveBeenCalledTimes(1);
  });

  it("空态的选区圆角 1.5，手柄压在角上；两份空态的 clipPath 与 mask 不撞 id", async () => {
    await show([]);
    render(<CaptureHistoryPanel />);
    await settle();
    const arts = [...document.querySelectorAll<SVGElement>(".capture-empty-art")];
    expect(arts).toHaveLength(2);
    for (const art of arts) {
      expect(art.querySelector(".a2-crop")!.getAttribute("rx")).toBe("1.5");
      expect(art.querySelector("mask rect[fill='black']")!.getAttribute("rx")).toBe("1.5");
      expect(art.querySelectorAll(".a2-handles rect")).toHaveLength(4);
    }
    const ids = arts.flatMap((art) => [...art.querySelectorAll("[id]")].map((el) => el.id));
    expect(new Set(ids).size).toBe(4);
    expect(ids.every((id) => !id.includes(":"))).toBe(true);
    expect(arts[0]!.querySelector("g[clip-path]")!.getAttribute("clip-path")).toBe(
      `url(#${arts[0]!.querySelector("clipPath")!.id})`,
    );
  });

  it("空态写当前的截图快捷键：改过的照写，悬停提示也带上", async () => {
    vi.useRealTimers();
    ipc.settings.mockResolvedValueOnce(shortcutView("Ctrl+Shift+A"));
    await show([]);
    const line = document.querySelector(".capture-empty-shortcut")!;
    expect([...line.querySelectorAll("kbd")].map((k) => k.textContent)).toEqual(["Ctrl", "Shift", "A"]);
    const tip = await tipText(screen.getByRole("button", { name: "框选屏幕" }));
    expect(tip).toBe("框选屏幕CtrlShiftA");
  });

  it("F1 被占用时不提示快捷键，仍可点按钮框选屏幕", async () => {
    vi.useRealTimers();
    const view = shortcutView("F1");
    view.shortcuts[0].problem = { kind: "taken" };
    ipc.settings.mockResolvedValueOnce(view);
    await show([]);
    expect(document.querySelector(".capture-empty-shortcut")).toBeNull();
    const start = screen.getByRole("button", { name: "框选屏幕" });
    expect(await tipText(start)).toBe("框选屏幕");
    await act(async () => {
      fireEvent.click(start);
    });
    expect(ipc.start).toHaveBeenCalledTimes(1);
  });

  it("快捷键被清掉了：不写“按 … 随时开始”，悬停提示也不带键", async () => {
    vi.useRealTimers();
    ipc.settings.mockResolvedValueOnce(shortcutView(null));
    await show([]);
    expect(document.querySelector(".capture-empty-shortcut")).toBeNull();
    const tip = await tipText(screen.getByRole("button", { name: "框选屏幕" }));
    expect(tip).toBe("框选屏幕");
  });

  it("设置里改了快捷键：开着的空态跟着换；读不到设置时报告一次，按 F1 写", async () => {
    ipc.settings.mockRejectedValueOnce({ code: "message", message: "设置读不出来" });
    await show([]);
    expect(await screen.findAllByText("设置读不出来", { selector: ".k-toast-title" })).toHaveLength(1);
    const keys = () =>
      [...document.querySelectorAll(".capture-empty-shortcut kbd")].map((k) => k.textContent).join(" ");
    expect(keys()).toBe("F1");
    act(() => captureShortcutMirror.accept(CAPTURE_SHORTCUT_KEY, { accelerator: "F2" }));
    expect(keys()).toBe("F2");
    act(() => captureShortcutMirror.accept(CAPTURE_SHORTCUT_KEY, { accelerator: null }));
    expect(document.querySelector(".capture-empty-shortcut")).toBeNull();
  });

  it("第一次读取时一列三块静止占位，面板标忙", async () => {
    ipc.history.mockReturnValue(new Promise(() => {}));
    render(<CaptureHistoryPanel />);
    const pane = screen.getByRole("region", { name: "截图" });
    expect(pane.getAttribute("aria-busy")).toBe("true");
    expect(pane.querySelectorAll(".capture-skeleton")).toHaveLength(3);
  });

  it("第一次就读不出来：面板里写原因，带“重试”", async () => {
    ipc.history.mockRejectedValueOnce({ code: "message", message: "读不出来" });
    render(<CaptureHistoryPanel />);
    await settle();
    // 错误不居中：在画廊的位置贴着纸顶（RetryNotice 的横条），也没有画卷与快捷键。
    const failed = screen.getByRole("alert");
    expect(failed.className).toBe("k-retry is-inline");
    expect(failed.textContent).toBe("读不出来重试");
    expect(failed.parentElement!.className).toBe("capture-gallery");
    expect(document.querySelector(".capture-empty, .capture-empty-art, .capture-empty-shortcut")).toBeNull();
    ipc.history.mockResolvedValue([entry("s1", 3)]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "重试" }));
    });
    await settle();
    expect(tile("s1")).toBeTruthy();
  });

  it("一列从新到旧；卡片带宽高比，比 0.85 还瘦的从顶上裁；缩略图按卡宽要", async () => {
    await show([
      entry("wide", 1),
      entry("tall", 2, { width: 300, height: 900 }),
      entry("square", 3, { width: 800, height: 800 }),
    ]);
    const tiles = [...document.querySelectorAll<HTMLElement>(".capture-gallery .capture-tile")];
    expect(tiles.map((t) => t.dataset.id)).toEqual(["wide", "tall", "square"]);
    expect(tiles.every((t) => t.classList.contains("k-media-card") && t.dataset.surface === "sheet")).toBe(true);
    expect(tile("wide").style.getPropertyValue("--capture-ratio")).toBe("1.7778");
    expect(tile("tall").dataset.crop).toBe("tall");
    expect(tile("square").dataset.crop).toBeUndefined();
    expect(tile("wide").querySelector("img")!.getAttribute("src")).toMatch(/^capture:\/\/wide\/thumb\?w=\d+$/);
  });

  it("拖宽时 Dock 立即切换，缩略图等最后一次变化满 120ms 才更新", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.stubGlobal("devicePixelRatio", 1);
    await show([entry("a", 1)]);
    fireEvent.click(within(tile("a")).getByRole("checkbox"));
    const pane = screen.getByRole("region", { name: "截图" });
    const drag = (width: number) => {
      Object.defineProperty(pane, "clientWidth", { configurable: true, value: width });
      act(() => resize(pane));
    };
    const src = () => tile("a").querySelector("img")!.getAttribute("src");
    const initial = src();
    const renderCard = vi.spyOn(gallery, "captureRatio");
    drag(190);
    expect(screen.getByRole("toolbar").textContent).not.toContain("已选 1");
    act(() => vi.advanceTimersByTime(90));
    drag(260);
    expect(screen.getByRole("toolbar").textContent).toContain("已选 1");
    act(() => vi.advanceTimersByTime(119));
    expect(src()).toBe(initial);
    expect(renderCard).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(src()).toBe("capture://a/thumb?w=234");
  });

  it("只变显示器缩放也更新缩略图设备宽度", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.stubGlobal("devicePixelRatio", 1);
    await show([entry("a", 1)]);
    vi.stubGlobal("devicePixelRatio", 2);
    act(() => setMedia("(resolution: 1dppx)", true));
    act(() => vi.advanceTimersByTime(120));
    expect(tile("a").querySelector("img")!.getAttribute("src")).toBe("capture://a/thumb?w=444");
  });

  it("多选中切换一张只重画这一张，沿用按天分组，后续操作读最新选择", async () => {
    await show([entry("a", 1), entry("b", 2), entry("c", 3)]);
    fireEvent.click(within(tile("a")).getByRole("checkbox"));
    const group = vi.spyOn(gallery, "captureDays");
    const renderCard = vi.spyOn(gallery, "captureRatio");
    fireEvent.click(card("b"), { detail: 1 });
    expect(renderCard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "b" }));
    expect(group).not.toHaveBeenCalled();
    fireEvent.click(card("c"), { detail: 1 });
    expect(screen.getByRole("toolbar").textContent).toContain("已选 3");
  });

  it("全在同一天不画分段头；跨天时写“今天”“昨天”", async () => {
    await show([entry("a", 3), entry("b", 30)]);
    expect(document.querySelector(".capture-day-head")).toBeNull();
    cleanup();
    await show([entry("a", 3), entry("b", 24 * 60 + 5)]);
    expect([...document.querySelectorAll(".capture-day-head")].map((h) => h.textContent)).toEqual(["今天", "昨天"]);
    expect(document.querySelector(".capture-day-head")!.className).toContain("k-description");
  });

  it("静置跨午夜只刷新相对日期，保留分组、焦点和选区", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const midnight = new Date(now).setHours(24, 0, 0, 0);
    vi.setSystemTime(midnight - 100);
    await show([entry("a", 1), entry("b", 1441)]);
    fireEvent.click(within(tile("a")).getByRole("checkbox"));
    const group = vi.spyOn(gallery, "captureDays");
    const draw = vi.spyOn(gallery, "captureRatio");
    act(() => vi.advanceTimersByTime(100));
    expect(document.querySelector(".capture-day-head")?.textContent).toBe("昨天");
    expect(group).not.toHaveBeenCalled();
    expect(draw).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a" }));
    expect(document.activeElement).toBe(card("a"));
    expect(card("a").getAttribute("aria-pressed")).toBe("true");
  });

  it("256 个日期段最多量 8 次，滚过分界线后按当前位置判断", () => {
    const list = document.createElement("div");
    let scroll = 0;
    const measure = vi.fn((i: number) => new DOMRect(0, i * 100 - scroll, 200, 100));
    for (let i = 0; i < 256; i++) {
      const day = document.createElement("section");
      day.className = "capture-day";
      day.setAttribute("aria-label", String(i));
      day.getBoundingClientRect = () => measure(i);
      list.append(day);
    }
    scroll = 25400;
    expect(gallery.dayAt(list, 100)).toBe("255");
    expect(measure).toHaveBeenCalledTimes(8);
    scroll--;
    expect(gallery.dayAt(list, 100)).toBe("254");
  });

  it("画廊在滚动区里；拖滑块时气泡写出滑块中点旁那一天，没有分段头时不出气泡", async () => {
    await show([entry("a", 3), entry("b", 24 * 60 + 5)]);
    const pane = document.querySelector<HTMLElement>(".capture-history")!;
    expect(pane.parentElement?.className).toBe("k-scroll capture-history-area");
    expect(pane.parentElement?.querySelector(".k-scrollbar > .k-scrollbar-bubble")).not.toBeNull();
    const [today, yesterday] = pane.querySelectorAll<HTMLElement>(".capture-day");
    vi.spyOn(today, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40, 200, 300));
    vi.spyOn(yesterday, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 356, 200, 300));
    const list = pane.querySelector<HTMLElement>(".capture-gallery")!;
    expect(gallery.dayAt(list, 20)).toBe("今天");
    expect(gallery.dayAt(list, 200)).toBe("今天");
    expect(gallery.dayAt(list, 356)).toBe("昨天");
    cleanup();
    await show([entry("a", 3), entry("b", 30)]);
    expect(gallery.dayAt(document.querySelector(".capture-gallery"), 200)).toBeNull();
  });

  it("卡片的读屏名称写时间、尺寸与状态；卡片上不再重复写“截图”", async () => {
    await show([
      entry("s1", 0, { pinned: true, collected: [{ libraryId: "B", imageId: "i1" }], collectionState: "collected" }),
      entry("s2", 27, { width: 412, height: 380 }),
    ]);
    expect(card("s1").getAttribute("aria-label")).toBe(`${clock(0)}，1600 × 900，已钉住，已收藏到「人物参考」`);
    expect(card("s2").getAttribute("aria-label")).toBe(`${clock(27)}，412 × 380`);
    expect(document.querySelector(".capture-gallery")!.textContent).not.toContain("截图");
    // 左下的状态胶囊：钉住与收藏合在一枚里，读屏已经从名称读到，不再读一遍。
    const status = tile("s1").querySelector(".capture-tile-status")!;
    expect(status.getAttribute("aria-hidden")).toBe("true");
    expect(status.children).toHaveLength(2);
    expect(tile("s2").querySelector(".capture-tile-status")).toBeNull();
  });

  it("悬停卡片：提示写主动作、尺寸与多久以前", async () => {
    vi.useRealTimers();
    await show([entry("s1", 0, { pinned: true, createdAt: Date.now() - 5 * 60_000 })]);
    const text = await tipText(card("s1"));
    expect(text).toContain("提到最前");
    expect(text).toContain("1600 × 900");
    expect(text).toMatch(/分钟前/);
  });

  it("四角的按钮只给指针用：每张卡片只占一个 Tab 位", async () => {
    await show([entry("s1", 3)]);
    const buttons = [...tile("s1").querySelectorAll("button")];
    expect(buttons.filter((b) => b.tabIndex !== -1)).toEqual([card("s1")]);
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      `${clock(3)}，1600 × 900`,
      "选择",
      `删除 ${clock(3)}`,
      "查看大图",
      "复制",
      "收藏",
    ]);
  });

  it("点卡片钉住：桌面上已有就提到最前（recallOrPin）；Enter 同样", async () => {
    await show([entry("s1", 3), entry("s2", 5, { pinned: true })]);
    await act(async () => {
      fireEvent.click(card("s1"), { detail: 1 });
    });
    expect(ipc.pin).toHaveBeenLastCalledWith("s1", "recallOrPin");
    card("s2").focus();
    await act(async () => {
      fireEvent.keyDown(card("s2"), { key: "Enter" });
    });
    expect(ipc.pin).toHaveBeenLastCalledWith("s2", "recallOrPin");
    expect(ipc.pin).toHaveBeenCalledTimes(2);
  });

  it("右键已钉住的卡片：提到最前 · 再钉一张（duplicate） · 查看大图 · 复制 · 收藏 · 收藏到… · ─ · 删除", async () => {
    await show([entry("s1", 3, { pinned: true })]);
    fireEvent.contextMenu(card("s1"));
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent?.replace(/(Enter|Space|Ctrl C|Delete)$/, "")),
    ).toEqual(["提到最前", "再钉一张", "查看大图", "复制", "收藏", "收藏到…", "删除"]);
    await act(async () => {
      fireEvent.click(within(menu).getByRole("menuitem", { name: /再钉一张/ }));
    });
    expect(ipc.pin).toHaveBeenCalledWith("s1", "duplicate");
  });

  it("读不出图：斜纹加警示图标，不显示裂图；点它不钉住，复制、收藏与查看大图不可用，删除还在", async () => {
    await show([entry("s1", 3)]);
    fireEvent.error(tile("s1").querySelector("img")!);
    expect(tile("s1").querySelector("img")).toBeNull();
    expect(tile("s1").querySelector(".capture-tile-missing .k-warn-icon")).toBeTruthy();
    await act(async () => {
      fireEvent.click(card("s1"), { detail: 1 });
    });
    expect(ipc.pin).not.toHaveBeenCalled();
    for (const name of ["复制", "收藏", "查看大图"])
      expect(within(tile("s1")).getByRole("button", { name }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(tile("s1")).getByRole("button", { name: "复制" }));
    expect(ipc.copy).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(tile("s1")).getByRole("button", { name: `删除 ${clock(3)}` }));
    });
    expect(ipc.remove).toHaveBeenCalledWith(["s1"]);
  });

  it("缩略图原地重试：只重挂这一张，再失败仍能重试，读成功才恢复动作", async () => {
    await show([entry("a", 1), entry("b", 2)]);
    const image = () => tile("a").querySelector("img")!;
    const first = image();
    const other = tile("b").querySelector("img");
    const label = card("a").getAttribute("aria-label");
    fireEvent.error(first);
    expect(card("a").getAttribute("aria-label")).toBe(
      [label, desktop.history.imageMissing].join(desktop.history.labelJoin),
    );
    const retry = () => fireEvent.click(within(tile("a")).getByRole("button", { name: "重试" }));
    retry();
    expect(card("a").getAttribute("aria-busy")).toBe("true");
    expect(card("a").getAttribute("aria-label")).toBe(label);
    expect(image()).not.toBe(first);
    expect(image().src).toBe(first.src);
    expect(document.activeElement).toBe(card("a"));
    fireEvent.keyDown(card("a"), { key: "Enter" });
    expect(ipc.pin).not.toHaveBeenCalled();
    fireEvent.error(image());
    retry();
    fireEvent.load(image());
    expect(card("a").hasAttribute("aria-busy")).toBe(false);
    expect(card("a").getAttribute("aria-label")).toBe(label);
    expect(tile("b").querySelector("img")).toBe(other);
    expect(within(tile("a")).queryByRole("button", { name: "重试" })).toBeNull();
    for (const name of ["复制", "收藏", "查看大图"])
      expect(within(tile("a")).getByRole("button", { name }).hasAttribute("aria-disabled")).toBe(false);
    fireEvent.click(card("a"), { detail: 1 });
    expect(ipc.pin).toHaveBeenCalledExactlyOnceWith("a", "recallOrPin");
  });

  it("缺图卡片也可以从右键菜单重试", async () => {
    await show([entry("a", 1)]);
    fireEvent.error(tile("a").querySelector("img")!);
    fireEvent.contextMenu(card("a"));
    const menu = await screen.findByRole("menu", { name: "截图菜单" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "重试" }));
    fireEvent.load(tile("a").querySelector("img")!);
    fireEvent.keyDown(card("a"), { key: "Enter" });
    expect(ipc.pin).toHaveBeenCalledExactlyOnceWith("a", "recallOrPin");
  });

  it.each(["Delete", "Backspace"])("按住 %s 删除后焦点落到下一张，不连删，原来那张仍可撤销", async (key) => {
    await show([entry("s1", 1), entry("s2", 2), entry("s3", 3)]);
    ipc.remove.mockResolvedValueOnce(deleteReceipt(["s2"], "tok-s2"));
    card("s2").focus();
    await act(async () => {
      fireEvent.keyDown(card("s2"), { key });
    });
    expect(ipc.remove).toHaveBeenCalledWith(["s2"]);
    // 后端删完发出变化，列表重读。
    ipc.history.mockResolvedValue([entry("s1", 1), entry("s3", 3)]);
    await act(async () => {
      retryCaptureHistory();
    });
    await settle();
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(document.activeElement).toBe(card("s3"));
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key, repeat: true });
    });
    expect(ipc.remove).toHaveBeenCalledExactlyOnceWith(["s2"]);
    expect(ipc.forget).not.toHaveBeenCalled();
    fireEvent.keyUp(card("s3"), { key });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    });
    expect(ipc.undo).toHaveBeenCalledExactlyOnceWith("tok-s2");
  });
});

it("tile action buttons keep native Enter and Space", async () => {
  await show([entry("s1", 3)]);
  const action = tile("s1").querySelector<HTMLButtonElement>("button.k-mark-act")!;
  action.focus();
  for (const key of ["Enter", " "]) expect(fireEvent.keyDown(action, { key })).toBe(true);
  expect(ipc.pin).not.toHaveBeenCalled();
});
