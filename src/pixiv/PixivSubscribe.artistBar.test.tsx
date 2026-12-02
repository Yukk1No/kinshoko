import { describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import type { PixivWork } from "../bindings/PixivWork";
import { inspectWork } from "../test/pixiv";
import { fake, place, renderHome } from "./PixivSubscribe.fixtures";

// 画师页顶栏（#736）：左边返回、头像、名字与安静的关注状态，右边作品类型与在 pixiv 打开；订阅着与没订阅时同一个层级。

function work(id: string, artist: { userId: string; name: string }, followed: boolean): PixivWork {
  const page = {
    preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p0.jpg`,
    large: `https://i.pximg.net/c/600x1200_90/img-master/${id}_p0.jpg`,
    sourcePage: 0,
    original: `https://i.pximg.net/img-original/${id}_p0.png`,
  };
  return {
    id,
    kind: "illustration",
    title: `作品${id}`,
    artist,
    tags: [],
    explicit: false,
    width: 1000,
    height: 1400,
    pageCount: 1,
    pagesComplete: true,
    pages: [page],
    postedAt: 0,
    bookmarked: false,
    followed,
    pageUrl: `https://www.pixiv.net/artworks/${id}`,
  };
}

const yamada = { userId: "2", name: "山田" };
const kobayashi = { userId: "77", name: "小林" };

function browse() {
  fake.on("subscription_browse", (args: { feed?: unknown }) => {
    const feed = args.feed as { kind: string; userId?: string };
    if (feed.kind === "following") return { works: [work("1", kobayashi, false)], next: null };
    if (feed.kind === "artist" && feed.userId === "2") return { works: [work("20", yamada, true)], next: null };
    if (feed.kind === "artist" && feed.userId === "77") return { works: [work("70", kobayashi, false)], next: null };
    return { works: [], next: null };
  });
}

const bar = () => document.querySelector(".pw-artist-bar") as HTMLElement;

/** 让顶栏量到 `width`（jsdom 里别的元素仍是 1000 宽）：详情面板打开、窗口窄或界面放大时的样子。 */
function barWidth(width: number) {
  const base = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("pw-artist-bar") ? width : (base?.get?.call(this) ?? 0);
    },
  });
}

async function openYamada() {
  fireEvent.click(place("画师"));
  const list = await screen.findByRole("list", { name: "画师" });
  fireEvent.click(within(list).getByRole("button", { name: "看 山田 的作品" }));
  await screen.findByRole("option", { name: "作品20，山田" });
}
const names = (el: Element | null) =>
  [...(el?.querySelectorAll("button, a, [role=group], h2") ?? [])]
    .filter((node) => !node.closest(".k-seg") || node.matches("[role=group]"))
    .map((node) => node.getAttribute("aria-label") ?? node.textContent);

describe("画师页顶栏", () => {
  it("订阅着的画师：返回与身份在左，作品类型与在 pixiv 打开在右；没有实底按钮", async () => {
    browse();
    renderHome();
    await openYamada();

    const start = bar().querySelector(".pw-artist-bar-start");
    const end = bar().querySelector(".pw-artist-bar-end");
    expect(names(start)).toEqual(["全部画师", "山田", "已关注，自动收", "改收进的库，现在收进「参考库」"]);
    expect(names(end)).toEqual(["作品类型", "在 pixiv 打开"]);
    // 没有头像时用名字的第一个字。
    expect(start?.querySelector(".pw-artist-avatar")?.textContent).toBe("山");
    expect(bar().querySelectorAll(".is-primary")).toHaveLength(0);
    // 返回与在 pixiv 打开只有图标，名称在悬停提示与无障碍名称里。
    expect(within(bar()).getByRole("button", { name: "全部画师" }).textContent).toBe("");
    expect(within(bar()).getByRole("link", { name: "在 pixiv 打开" }).getAttribute("href")).toBe(
      "https://www.pixiv.net/users/2",
    );
  });

  it("窄时关注与收进哪个库收进“⋯”，在菜单里同样能做", async () => {
    barWidth(500);
    browse();
    renderHome();
    await openYamada();

    expect(names(bar().querySelector(".pw-artist-bar-start"))).toEqual(["全部画师", "山田"]);
    expect(names(bar().querySelector(".pw-artist-bar-end"))).toEqual(["作品类型", "在 pixiv 打开", "更多操作：山田"]);
    expect(bar().querySelector(".pw-artist-avatar")).toBeTruthy();
    fireEvent.click(within(bar()).getByRole("button", { name: "更多操作：山田" }));
    const menu = await screen.findByRole("menu", { name: "更多操作：山田" });
    const follow = within(menu).getByRole("menuitemcheckbox", { name: "关注" });
    expect(follow.getAttribute("aria-checked")).toBe("true");
    expect(within(menu).getByRole("menuitem", { name: /改收进的库/ })).toBeTruthy();
    expect(within(menu).queryByRole("menuitem", { name: "在 pixiv 打开" })).toBeNull();
  });

  it("最窄时去掉头像，在 pixiv 打开也收进“⋯”，名字仍在", async () => {
    barWidth(280);
    browse();
    renderHome();
    await openYamada();

    expect(names(bar().querySelector(".pw-artist-bar-start"))).toEqual(["全部画师", "山田"]);
    expect(names(bar().querySelector(".pw-artist-bar-end"))).toEqual(["作品类型", "更多操作：山田"]);
    expect(bar().querySelector(".pw-artist-avatar")).toBeNull();
    fireEvent.click(within(bar()).getByRole("button", { name: "更多操作：山田" }));
    const menu = await screen.findByRole("menu", { name: "更多操作：山田" });
    expect(within(menu).getByRole("menuitem", { name: "在 pixiv 打开" })).toBeTruthy();
  });

  it("没订阅的画师：同样的两组，只少了收进哪个库", async () => {
    browse();
    renderHome();
    const panel = await inspectWork("作品1，小林");
    fireEvent.click(within(panel).getByRole("button", { name: "小林" }));
    await screen.findByRole("option", { name: "作品70，小林" });

    expect(names(bar().querySelector(".pw-artist-bar-start"))).toEqual(["全部画师", "小林", "关注"]);
    expect(names(bar().querySelector(".pw-artist-bar-end"))).toEqual(["作品类型", "在 pixiv 打开"]);
    expect(bar().querySelectorAll(".is-primary")).toHaveLength(0);
  });

  it("没订阅的画师窄时，“⋯”里只有关注", async () => {
    barWidth(500);
    browse();
    renderHome();
    const panel = await inspectWork("作品1，小林");
    fireEvent.click(within(panel).getByRole("button", { name: "小林" }));
    await screen.findByRole("option", { name: "作品70，小林" });

    fireEvent.click(within(bar()).getByRole("button", { name: "更多操作：小林" }));
    const menu = await screen.findByRole("menu", { name: "更多操作：小林" });
    expect(within(menu).getByRole("menuitemcheckbox", { name: "关注" }).getAttribute("aria-checked")).toBe("false");
    expect(within(menu).queryByRole("menuitem", { name: /改收进的库/ })).toBeNull();
  });
});
