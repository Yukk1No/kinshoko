import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { PixivWork } from "../bindings/PixivWork";
import type { Subscription } from "../bindings/Subscription";
import { fakeBackend } from "../test/backend";
import { PixivHome } from "./PixivHome";

// 订阅页各处读完了一件也没有时的空状态：按这一处说一句话，有下一步时给一个按钮。

function artist(userId: string, name: string): Subscription {
  return {
    id: `s${userId}`,
    target: { kind: "pixivArtist", userId },
    name,
    libraryId: "lib",
    includeExplicit: true,
    includeManga: false,
    backlog: { kind: "newOnly" } as Subscription["backlog"],
    since: null,
    skipped: 0,
    createdAt: 0,
    lastCheckedAt: null,
    lastError: null,
    lastFailedAt: null,
  };
}

let fake: ReturnType<typeof fakeBackend.typed>;

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  HTMLElement.prototype.scrollTo = () => {};
  fake = fakeBackend.typed({
    subscription_status: {
      enabled: true,
      login: { state: "loggedIn", account: { userId: "1", name: "me", explicitAllowed: true, avatar: "" } },
      signingIn: false,
      checking: false,
      newCount: 0,
      backoffUntil: null,
    },
    subscription_browse: { works: [], next: null },
    subscription_search_artists: { artists: [], next: null },
    subscription_collected: [],
    subscriptions: [artist("2", "山田")],
  });
});
afterEach(cleanup);

const dock = () => screen.getByRole("toolbar", { name: "订阅去处" });
const place = (name: string) => within(dock()).getByRole("button", { name });
const searchBox = () => screen.getByRole("searchbox", { name: "搜索" });
/** 空状态是一个 status，标题是其中的标题。 */
const empty = async (title: string) => {
  const heading = await screen.findByRole("heading", { name: title });
  const status = heading.closest('[role="status"]');
  expect(status).toBeTruthy();
  return status as HTMLElement;
};
const search = (word: string, kind: "作品" | "画师" = "作品") => {
  fireEvent.click(within(dock()).getByRole("button", { name: /^搜索/ }));
  fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: kind }));
  fireEvent.change(searchBox(), { target: { value: word } });
  fireEvent.keyDown(searchBox(), { key: "Enter" });
};

describe("订阅页的空状态", () => {
  it("没有一处再写“没有作品”", async () => {
    render(<PixivHome safe={false} />);
    await empty("关注的画师还没有新作");
    expect(screen.queryByText("没有作品")).toBeNull();
  });

  it("搜作品没有结果：说没找到这个词，“清除搜索”回到原来的去处", async () => {
    render(<PixivHome safe={false} />);
    await empty("关注的画师还没有新作");
    search("夏");
    const status = await empty("没有找到“夏”的作品");
    fireEvent.click(within(status).getByRole("button", { name: "清除搜索" }));
    expect(screen.queryByRole("group", { name: "搜索“夏”" })).toBeNull();
    expect(place("新作").getAttribute("aria-current")).toBe("page");
    await empty("关注的画师还没有新作");
  });

  it("搜画师没有结果：说没找到这个名字，“清除搜索”收掉结果", async () => {
    render(<PixivHome safe={false} />);
    search("林", "画师");
    const status = await empty("没有找到“林”的画师");
    fireEvent.click(within(status).getByRole("button", { name: "清除搜索" }));
    expect(screen.queryByRole("group", { name: "搜索“林”" })).toBeNull();
  });

  it("新作是空的：给“搜画师”，打开搜索并换到找画师", async () => {
    render(<PixivHome safe={false} />);
    const status = await empty("关注的画师还没有新作");
    fireEvent.click(within(status).getByRole("button", { name: "搜画师" }));
    expect(searchBox()).toBeTruthy();
    const kind = within(screen.getByRole("group", { name: "找什么" }));
    expect(kind.getByRole("button", { name: "画师" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("推荐与榜单是空的：只说一句，没有按钮", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.click(place("推荐"));
    expect(within(await empty("暂时没有推荐")).queryByRole("button")).toBeNull();
    fireEvent.click(place("榜单"));
    expect(within(await empty("这一期榜单还没有作品")).queryByRole("button")).toBeNull();
  });

  it("我的收藏是空的：分公开与非公开；开着“仅看未收”时说没有未收的，“看全部”关掉它", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.click(place("我的收藏"));
    expect(within(await empty("pixiv 上还没有公开收藏")).queryByRole("button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "非公开" }));
    await empty("pixiv 上还没有非公开收藏");
    fireEvent.click(screen.getByRole("button", { name: "仅看未收" }));
    const status = await empty("收藏里没有未收的作品");
    fireEvent.click(within(status).getByRole("button", { name: "看全部" }));
    await empty("pixiv 上还没有非公开收藏");
    expect(screen.getByRole("button", { name: "仅看未收" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("画师作品是空的：按插画、漫画说，名片还在上面", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.click(place("画师"));
    const list = await screen.findByRole("listbox", { name: "画师" });
    fireEvent.click(within(list).getByRole("button", { name: "看 山田 的作品" }));
    await empty("这位画师还没有插画");
    expect(screen.getByRole("heading", { name: "山田" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "漫画" })[0]);
    await empty("这位画师还没有漫画");
  });

  it("安全模式藏起了读到的全部作品时不说“还没有”：读到了就不算空", async () => {
    const page = {
      preview: "https://i.pximg.net/p.jpg",
      large: "https://i.pximg.net/l.jpg",
      sourcePage: 0,
      original: null,
    };
    const r18: PixivWork = {
      id: "9",
      kind: "illustration",
      title: "作品9",
      artist: { userId: "77", name: "小林" },
      tags: [],
      explicit: true,
      width: 1000,
      height: 1400,
      pageCount: 1,
      pagesComplete: true,
      pages: [page],
      postedAt: 0,
      bookmarked: true,
      followed: false,
      pageUrl: "https://www.pixiv.net/artworks/9",
    };
    fake.on("subscription_browse", () => ({ works: [r18], next: null }));
    render(<PixivHome safe />);
    await waitFor(() => expect(fake.calls("subscription_browse").length).toBeGreaterThan(0));
    await waitFor(() => expect(screen.queryByText("正在读取")).toBeNull());
    expect(screen.queryByRole("heading", { name: "关注的画师还没有新作" })).toBeNull();
  });

  it("画师名录是空的：整页空状态，“订阅画师”打开订阅画师的对话框", async () => {
    fake.on("subscriptions", []);
    render(<PixivHome safe={false} />);
    fireEvent.click(place("画师"));
    const status = await empty("还没有订阅画师");
    fireEvent.click(within(status).getByRole("button", { name: "订阅画师" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("画师名录筛完了：整页空状态，“清空筛选”把名单找回来", async () => {
    render(<PixivHome safe={false} />);
    fireEvent.click(place("画师"));
    await screen.findByRole("listbox", { name: "画师" });
    fireEvent.change(screen.getByRole("searchbox", { name: "按名字筛选画师" }), { target: { value: "没有这个人" } });
    const status = await empty("没有符合筛选的画师");
    fireEvent.click(within(status).getByRole("button", { name: "清空筛选" }));
    const list = await screen.findByRole("listbox", { name: "画师" });
    expect(within(list).getByRole("button", { name: "看 山田 的作品" })).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "按名字筛选画师" })).toHaveProperty("value", "");
  });
});
