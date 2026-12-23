import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dockProps, libraries, library, setUpDock } from "./compass.fixtures";
import { setMedia } from "../../test/platform";
import { CompassTop } from "./CompassTop";
import uiCss from "../../ui/uiCss";
import pixivCss from "../pixiv.css?raw";
import type { DirectoryTopControls } from "./DirectoryPill";

vi.mock("../../library/SaveDestination", async () =>
  (await import("./compassLibraries.fixtures")).saveDestinationMock(),
);

beforeEach(setUpDock);
afterEach(() => vi.restoreAllMocks());

type Props = Parameters<typeof CompassTop>[0];

/** 左上的岛；入参从罗盘 Dock 的测试入参里取，`over` 按块覆盖。 */
function renderTop(over: Partial<Props> = {}) {
  const { place, ranking, bookmarks, artists } = dockProps();
  const props: Props = { place, ranking, bookmarks, artists, fit: "wide", ...over };
  const view = render(<CompassTop {...props} />);
  const rerender = (next: Partial<Props>) => view.rerender(<CompassTop {...props} {...next} />);
  return { props, rerender };
}

const pick = () => {
  const { ranking, bookmarks, artists } = dockProps();
  return { ranking, bookmarks, artists };
};

const island = () => screen.getByRole("group", { name: "去处选项" });

describe("左上的岛：去处的选项", () => {
  it("新作、推荐与画师名录没有岛", () => {
    const { rerender } = renderTop({ place: "following" });
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
    rerender({ place: "recommended" });
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
    rerender({ place: "artists" });
    expect(screen.queryByRole("group", { name: "去处选项" })).toBeNull();
  });

  it("岛是同心玻璃岛：一层 .pw-top-island，分段不再套凹槽", () => {
    renderTop({ place: "ranking" });
    expect(island().classList.contains("pw-top-island")).toBe(true);
    expect(island().querySelector(":scope > .k-seg")).not.toBeNull();
  });

  it("画师名录与画师页滚出后的分段也在岛里：不套凹槽，不撑出岛的内边距", () => {
    const style = document.createElement("style");
    style.textContent = `${uiCss}\n${pixivCss}`;
    document.head.append(style);
    const noop = () => {};
    const view = {
      counts: { all: 607, subscribed: 5, unsubscribed: 602 },
      relation: "all",
      setRelation: noop,
      search: "",
      setSearch: noop,
      library: "",
      setLibrary: noop,
      quiet: "0",
      setQuiet: noop,
      sort: "name",
      setSort: noop,
      mode: "grid",
      setMode: noop,
      selecting: false,
      setSelecting: noop,
    } as unknown as DirectoryTopControls["view"];
    const directory: DirectoryTopControls = { view, sync: null, onSyncFull: noop, onCancelSync: noop, onAdd: noop };
    try {
      const scrolledOut = { ...pick().artists, current: { userId: "11", name: "Alice" }, heroShown: false };
      for (const place of ["ranking", "artists", "artist"] as const) {
        const { unmount } = render(
          place === "artist" ? (
            <CompassTop place="artists" {...pick()} artists={scrolledOut} fit="wide" />
          ) : (
            <CompassTop place={place} {...pick()} directory={directory} fit="wide" />
          ),
        );
        const seg = island().querySelector<HTMLElement>(".k-seg");
        expect(seg, place).not.toBeNull();
        expect(getComputedStyle(seg as HTMLElement).paddingTop, place).toBe("0px");
        expect(getComputedStyle(seg as HTMLElement).boxShadow, place).toBe("none");
        unmount();
      }
    } finally {
      style.remove();
    }
  });

  it("榜单：日榜、周榜、月榜与自动收图", () => {
    const { props } = renderTop({ place: "ranking" });
    fireEvent.click(within(island()).getByRole("button", { name: "周榜" }));
    expect(props.ranking.onPeriod).toHaveBeenCalledWith("week");
    expect(within(island()).getByRole("button", { name: "自动收日榜，已关闭" }).textContent).toContain("自动收图");
  });

  it("自动收图向下弹菜单：开关，开着时选图库或新建", async () => {
    const { props, rerender } = renderTop({ place: "ranking" });
    fireEvent.click(screen.getByRole("button", { name: "自动收日榜，已关闭" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitemradio")).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "自动收日榜" }));
    expect(props.ranking.onToggle).toHaveBeenCalledWith(true);

    rerender({ ranking: { ...props.ranking, auto: { subscriptionId: "sub-1", libraryId: "lib-a" } } });
    const on = await screen.findByRole("button", { name: "自动收日榜，收进「参考」" });
    expect(on.dataset.state).toBe("on");
    // 菜单里只写现在收进哪里，图库在另一层名单里选。
    const change = await screen.findByRole("menuitem", { name: "改收进的库" });
    expect(screen.getByRole("menu").textContent).toContain("收进「参考」");
    fireEvent.click(change);
    expect((await screen.findByRole("option", { name: "参考" })).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "照片" }));
    expect(props.ranking.onPickLibrary).toHaveBeenCalledWith("sub-1", "lib-b");
    expect(document.activeElement).toBe(on);
  });

  it("图库多了名单里能查，按 Esc 收起后焦点回到按钮", async () => {
    libraries.list = Array.from({ length: 12 }, (_, i) => library(`lib-${i}`, `图库${i}`, `D:/refs/${i}`));
    const { props } = renderTop({
      place: "ranking",
      ranking: { ...dockProps().ranking, auto: { subscriptionId: "sub-1", libraryId: "lib-0" } },
    });
    const trigger = screen.getByRole("button", { name: "自动收日榜，收进「图库0」" });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "改收进的库" }));
    const search = await screen.findByRole("combobox", { name: "查找图库" });
    fireEvent.change(search, { target: { value: "图库11" } });
    expect(screen.getAllByRole("option").map((row) => row.textContent)).toEqual(["图库11"]);
    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(props.ranking.onPickLibrary).not.toHaveBeenCalled();
  });

  it("新建图库交给页面", async () => {
    const { props } = renderTop({
      place: "ranking",
      ranking: { ...dockProps().ranking, auto: { subscriptionId: "sub-1", libraryId: "lib-a" } },
    });
    fireEvent.click(screen.getByRole("button", { name: "自动收日榜，收进「参考」" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "改收进的库" }));
    fireEvent.click(await screen.findByRole("option", { name: "新建图库…" }));
    expect(props.ranking.onCreateLibrary).toHaveBeenCalledWith("sub-1");
  });

  it("收进的图库未连接时带警示，名单里列出但不能选；同名图库带路径", async () => {
    libraries.list = [
      library("lib-a", "参考", "D:/work/one/refs/参考"),
      library("lib-c", "参考", "D:/work/two/refs/参考"),
      library("lib-x", "旧盘", "F:/old", true),
    ];
    renderTop({
      place: "bookmarks",
      bookmarks: { ...dockProps().bookmarks, auto: { subscriptionId: "s", libraryId: "lib-x" } },
    });
    const trigger = screen.getByRole("button", { name: "同步收藏到图库，图库未连接" });
    expect(trigger.dataset.state).toBe("offline");
    expect(trigger.querySelector(".k-warn-icon")).not.toBeNull();
    fireEvent.click(trigger);
    const change = await screen.findByRole("menuitem", { name: "改收进的库" });
    expect(screen.getByRole("menu").textContent).toContain("收进「旧盘」，未连接");
    fireEvent.click(change);
    const gone = await screen.findByRole("option", { name: /^旧盘/ });
    expect(gone.getAttribute("aria-disabled")).toBe("true");
    expect(gone.textContent).toContain("未连接");
    expect(screen.getByRole("option", { name: /…\/one\/refs\/参考/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /…\/two\/refs\/参考/ })).toBeTruthy();
  });

  it("收进的图库已移除时写“图库已移除”；图库名单还在读时不示警", () => {
    const removed = { ...dockProps().bookmarks, auto: { subscriptionId: "s", libraryId: "lib-zzz" } };
    const { rerender } = renderTop({ place: "bookmarks", bookmarks: removed });
    const trigger = screen.getByRole("button", { name: "同步收藏到图库，图库已移除" });
    expect(trigger.textContent).toContain("图库已移除");
    expect(trigger.querySelector(".k-warn-icon")).not.toBeNull();

    libraries.ready = false;
    libraries.list = [];
    rerender({ bookmarks: { ...removed, auto: { subscriptionId: "s", libraryId: "lib-a" } } });
    const loading = screen.getByRole("button", { name: "同步收藏到图库" });
    expect(loading.dataset.state).toBe("on");
    expect(loading.querySelector(".k-warn-icon")).toBeNull();
    expect(loading.textContent).toBe("自动收图");
  });

  it("我的收藏：公开或非公开、仅看未收", () => {
    const { props } = renderTop({ place: "bookmarks" });
    fireEvent.click(within(island()).getByRole("button", { name: "非公开" }));
    expect(props.bookmarks.onVisibility).toHaveBeenCalledWith("private");
    const only = within(island()).getByRole("button", { name: "仅看未收" });
    expect(only.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(only);
    expect(props.bookmarks.onOnlyUncollected).toHaveBeenCalledWith(true);
  });

  it("图库直达时箭头只回图库", () => {
    const artists = { ...dockProps().artists, current: { userId: "11", name: "Alice" }, onBackToLibrary: vi.fn() };
    renderTop({ place: "artists", artists, fit: "narrow" });
    fireEvent.click(screen.getByRole("button", { name: "返回图库" }));
    expect(artists.onBackToLibrary).toHaveBeenCalledOnce();
    expect(artists.onOpenDirectory).not.toHaveBeenCalled();
  });
  it("看一位画师、卷首名片还露着：只有“← 画师”，名字与作品类型在名片上", () => {
    const { props } = renderTop({
      place: "artists",
      artists: { ...dockProps().artists, current: { userId: "11", name: "Alice" } },
    });
    const back = within(island()).getByRole("button", { name: "返回画师" });
    expect(back.textContent).toBe("画师");
    expect(island().textContent).not.toContain("Alice");
    expect(within(island()).queryByRole("button", { name: "漫画" })).toBeNull();
    fireEvent.click(back);
    expect(props.artists.onOpenDirectory).toHaveBeenCalled();
  });

  it("卷首名片滚出后展开：← 头像 名字 | 插画或漫画；返回钮只剩箭头", () => {
    const { props } = renderTop({
      place: "artists",
      artists: { ...dockProps().artists, current: { userId: "11", name: "Alice" }, heroShown: false },
    });
    expect(within(island()).getByRole("button", { name: "返回画师" }).textContent).toBe("");
    expect(island().querySelector(".pw-mini-avatar")?.textContent).toBe("A");
    expect(island().textContent).toContain("Alice");
    fireEvent.click(within(island()).getByRole("button", { name: "漫画" }));
    expect(props.artists.onKind).toHaveBeenCalledWith("manga");
  });

  it("主区窄于 400 px：短文字", () => {
    const { rerender } = renderTop({ place: "ranking", fit: "compact" });
    expect(within(island()).getByRole("button", { name: "周榜" }).textContent).toBe("周");
    expect(within(island()).getByRole("button", { name: "自动收日榜，已关闭" }).textContent).toBe("自动");
    rerender({ place: "bookmarks" });
    expect(screen.getByRole("button", { name: "仅看未收" }).textContent).toBe("未收");
  });

  it("主区窄于 360 px：榜单收成一颗按钮，点开是周期与自动收图", async () => {
    const { props } = renderTop({ place: "ranking", fit: "narrow" });
    const only = within(island()).getByRole("button", { name: "日榜，自动收日榜，已关闭" });
    expect(within(island()).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(only);
    const menu = await screen.findByRole("menu");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "周榜" }));
    expect(props.ranking.onPeriod).toHaveBeenCalledWith("week");
  });

  it("主区窄于 360 px：我的收藏收成一颗按钮，菜单里有仅看未收与同步收藏", async () => {
    const { props } = renderTop({ place: "bookmarks", fit: "narrow" });
    fireEvent.click(within(island()).getByRole("button", { name: /^公开，/ }));
    const menu = await screen.findByRole("menu");
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "同步收藏到图库" }));
    expect(props.bookmarks.onToggle).toHaveBeenCalledWith(true);
    expect(within(menu).getByRole("menuitemcheckbox", { name: "仅看未收" })).toBeTruthy();
  });

  it("主区窄于 360 px、卷首名片滚出：只有 ← 与头像", () => {
    renderTop({
      place: "artists",
      fit: "narrow",
      artists: { ...dockProps().artists, current: { userId: "11", name: "Alice" }, heroShown: false },
    });
    expect(island().querySelector(".pw-mini-avatar")).not.toBeNull();
    expect(island().textContent).not.toContain("Alice");
    expect(within(island()).queryByRole("button", { name: "漫画" })).toBeNull();
  });
});

// 名片滚出、滚回时左上的岛（#195）：返回钮的字与“头像 名字 | 插画 / 漫画”按宽度展开、收起，岛跟着伸缩，箭头不动。
describe("左上的岛：卷首名片进退时的形变", () => {
  const alice = { userId: "11", name: "Alice" };
  const artistTop = (heroShown: boolean, fit: Props["fit"] = "wide", current = alice) => ({
    place: "artists" as const,
    fit,
    artists: { ...dockProps().artists, current, heroShown },
  });
  const back = () => within(island()).getByRole("button", { name: "返回画师" });
  const label = () => island().querySelector<HTMLElement>(".pw-top-text");
  const folds = () => [...island().querySelectorAll<HTMLElement>(".pw-top-fold")];
  /** 动画都停下：没有正在退场的一段，展开的几段宽度回到 auto，不留下写死的像素宽。 */
  const settled = () =>
    waitFor(() => {
      expect(island().querySelector("[inert]")).toBeNull();
      for (const fold of folds()) {
        expect(fold.hasAttribute("data-moving")).toBe(false);
        expect(fold.style.width).toBe("auto");
      }
    });

  it("名片滚出：返回钮的字收起、头像名字与插画 / 漫画从 0 宽展开；停下后是终态，宽度回到 auto", async () => {
    const { rerender } = renderTop(artistTop(true));
    const text = label();
    expect(text?.textContent).toBe("画师");

    rerender(artistTop(false));
    // 收起中的字还在，但读屏与焦点都碰不到；展开的一段从 0 宽开始，按钮当下就能用。
    expect(text?.isConnected).toBe(true);
    expect(text?.getAttribute("aria-hidden")).toBe("true");
    const reveal = island().querySelector<HTMLElement>(".pw-top-fold:has(.pw-mini-avatar)");
    expect(reveal?.style.width).toBe("0px");
    expect(within(island()).getByRole("button", { name: "漫画" })).toBeTruthy();

    await settled();
    expect(text?.isConnected).toBe(false);
    expect(back().textContent).toBe("");
    expect(island().textContent).toContain("Alice");
  });

  it("名片滚回：插画 / 漫画退场时读屏与焦点都碰不到，返回钮的字展开；停下后只剩“← 画师”", async () => {
    const { rerender } = renderTop(artistTop(false));
    rerender(artistTop(true));
    expect(within(island()).queryByRole("button", { name: "漫画" })).toBeNull();
    expect(island().querySelector(".pw-mini-avatar")?.closest("[inert]")).not.toBeNull();
    expect(label()?.style.width).toBe("0px");

    await settled();
    expect(island().querySelector(".pw-mini-avatar")).toBeNull();
    expect(island().textContent).toBe("画师");
  });

  it("上下快速来回越过名片：中途反向接着同一个节点走，停下后不留重影", async () => {
    const { rerender } = renderTop(artistTop(true));
    const text = label();
    rerender(artistTop(false));
    rerender(artistTop(true));
    rerender(artistTop(false));
    rerender(artistTop(true));

    await settled();
    expect(label()).toBe(text);
    expect(island().querySelectorAll(".pw-top-text")).toHaveLength(1);
    expect(island().querySelector(".pw-mini-avatar")).toBeNull();
    expect(island().textContent).toBe("画师");
  });

  it("滚出后主区变窄：名字与插画 / 漫画收起只剩 ← 头像；变宽再展开", async () => {
    const { rerender } = renderTop(artistTop(false));
    rerender(artistTop(false, "narrow"));
    expect(within(island()).queryByRole("button", { name: "漫画" })).toBeNull();
    await settled();
    expect(island().querySelector(".pw-mini-avatar")).not.toBeNull();
    expect(island().textContent).not.toContain("Alice");

    rerender(artistTop(false, "wide"));
    expect(within(island()).getByRole("button", { name: "漫画" })).toBeTruthy();
    await settled();
    expect(island().textContent).toContain("Alice");
  });

  it("减弱动效：直接换成终态，不留退场节点、不写过渡中的宽度", () => {
    setMedia("(prefers-reduced-motion: reduce)", true);
    const { rerender } = renderTop(artistTop(true));
    rerender(artistTop(false));
    expect(label()).toBeNull();
    expect(island().querySelector("[inert]")).toBeNull();
    expect(folds().length).toBeGreaterThan(0);
    expect(folds().every((fold) => fold.style.width === "")).toBe(true);
    rerender(artistTop(false, "narrow"));
    expect(island().textContent).not.toContain("Alice");
    rerender(artistTop(true));
    expect(island().querySelector(".pw-mini-avatar")).toBeNull();
    expect(island().textContent).toBe("画师");
  });

  it("换去处或换一位画师不形变：新内容当下就是终态", () => {
    const { rerender } = renderTop(artistTop(false));
    rerender({ place: "ranking" });
    expect(island().querySelector(".pw-mini-avatar, .pw-top-fold")).toBeNull();

    rerender(artistTop(false));
    expect(island().querySelector("[inert]")).toBeNull();
    expect(folds().length).toBeGreaterThan(0);
    expect(folds().every((fold) => fold.style.width === "auto")).toBe(true);

    rerender(artistTop(true, "wide", { userId: "12", name: "Bob" }));
    expect(island().querySelector(".pw-mini-avatar")).toBeNull();
    expect(island().querySelector("[inert]")).toBeNull();
    expect(label()?.textContent).toBe("画师");
    expect(label()?.style.width).toBe("auto");
  });
});
