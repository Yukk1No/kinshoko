import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { ArtistsPage } from "../bindings/ArtistsPage";
import type { Feed } from "../bindings/Feed";
import type { PixivWork } from "../bindings/PixivWork";
import type { Subscription } from "../bindings/Subscription";
import type { WorksPage } from "../bindings/WorksPage";
import { fakeBackend } from "../test/backend";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { acceptSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { ArtistVisit } from "../subscriptions/artistJump";
import { PixivHome } from "./PixivHome";
import { inspectWork } from "../test/pixiv";
import { queryViewer, viewerTitle } from "./PixivViewer.fixtures";

// 应用内浏览（#461 第 5 步）：搜索作品与画师、“画师”页里原地筛选、在 pixiv 上关注。

function work(id: string, artist = { userId: "77", name: "小林" }, followed = false): PixivWork {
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

function preview(id: string) {
  return work(id, { userId: "31", name: "林一号" });
}

function artistSubscription(userId: string, name: string): Subscription {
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
const library = { library: { id: "L", name: "参考库", root: "C:/l" }, unavailable: null };

function renderHome(safe = false) {
  return render(
    <SaveDestinationProvider safe={safe}>
      <PixivHome safe={safe} />
    </SaveDestinationProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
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
    // 关注同时订阅，要先读到能收进去的资料库。
    workspace_directories: {
      status: { revision: "test", libraries: [library] },
      registrationOrder: [],
      providers: [
        { registration: library, sidebar: { all: 0, trash: 0, folders: [] }, unassigned: 0, descendants: {} },
      ],
    },
    save_memory: {
      importDestination: null,
      newLibraryParent: null,
      pixivDestination: null,
      subscriptionDestination: null,
      captureDestination: null,
    },
    subscription_browse: (args) => {
      const feed = args.feed as Feed;
      if (feed.kind === "search") return { works: [work(`搜${feed.word}`)], next: null } satisfies WorksPage;
      if (feed.kind === "artist")
        return { works: [work(`画${feed.userId}`, { userId: feed.userId, name: "x" }, true)], next: null };
      return { works: [work(feed.kind)], next: null } satisfies WorksPage;
    },
    subscription_search_artists: (args) =>
      ({
        artists: [
          {
            userId: "31",
            name: `${args.word}一号`,
            avatar: null,
            followed: false,
            works: [
              work("89"),
              { ...preview("90"), explicit: true },
              preview("91"),
              preview("91"),
              preview("92"),
              preview("93"),
              preview("94"),
            ],
          },
          {
            userId: "32",
            name: `${args.word}二号`,
            avatar: "https://i.pximg.net/avatar.jpg",
            followed: true,
            works: [],
          },
        ],
        next: null,
      }) satisfies ArtistsPage,
    subscription_find_artist: (args) => ({ userId: String(args.input), name: "按 ID 找到的" }),
    subscription_set_follow: null,
    subscription_collected: [],
    subscriptions: [artistSubscription("2", "山田"), artistSubscription("1", "阿部")],
  });
});
afterEach(cleanup);

const places = () => screen.queryByRole("toolbar", { name: "订阅去处" });
const place = (name: string) => within(places() as HTMLElement).getByRole("button", { name });
const searchButton = () => within(places() as HTMLElement).getByRole("button", { name: /^搜索/ });
const searchBox = () => screen.getByRole("searchbox", { name: "搜索" });
const openSearch = () => fireEvent.click(searchButton());

function searchArtists(word = "林") {
  openSearch();
  fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
  fireEvent.change(searchBox(), { target: { value: word } });
  fireEvent.keyDown(searchBox(), { key: "Enter" });
}

function artist(userId: string) {
  return { userId, name: `画师${userId}`, avatar: null, followed: false, works: [] };
}

const cursors = () => fake.calls("subscription_search_artists").map((call) => call.args.next);

describe("从画师页返回搜索", () => {
  it.each(["顶栏", "Dock"])("%s 返回同名画师的原卡片，保留翻页和滚动位置", async (entry) => {
    fake.on("subscription_search_artists", ({ next }) => ({
      artists: [{ ...artist(next ? "32" : "31"), name: "林" }],
      next: next ? null : "page2",
    }));
    renderHome();
    searchArtists();
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    const row = screen.getAllByRole("listitem")[1];
    const target = within(row).getByRole("button", { name: entry === "Dock" ? "林" : "看 林 的作品" });
    const scroller = row.closest(".pw-results")!;
    scroller.scrollTop = 8200;
    fireEvent.click(target);
    await screen.findByRole("option", { name: "作品画32，x" });
    const back =
      entry === "Dock"
        ? place("返回搜索")
        : within(screen.getByRole("group", { name: "去处选项" })).getByRole("button", { name: "返回搜索" });
    await waitFor(() => expect(row.closest("[data-away]")).toBeTruthy());
    expect(row.closest("[inert]")).toBeTruthy();
    scroller.scrollTop = 0;
    back.focus();
    fireEvent.click(back);
    expect(document.activeElement).toBe(target);
    expect(scroller.scrollTop).toBe(8200);
    expect(screen.getByRole("group", { name: "搜索“林”" })).toBeTruthy();
    expect(cursors()).toEqual([null, "page2"]);
    fireEvent.click(screen.getByRole("button", { name: "搜索“林”" }));
    expect(searchBox()).toHaveProperty("value", "林");
  });

  it("从作品搜索右键查看画师，返回时焦点仍在原作品，关闭搜索回到原去处", async () => {
    renderHome();
    await screen.findByRole("option", { name: "作品following，小林" });
    openSearch();
    fireEvent.change(searchBox(), { target: { value: "夏" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    const tile = await screen.findByRole("option", { name: "作品搜夏，小林" });
    fireEvent.contextMenu(tile);
    fireEvent.click(await screen.findByRole("menuitem", { name: "查看这位画师" }));
    await screen.findByRole("option", { name: "作品画77，x" });
    fireEvent.click(place("返回搜索"));
    expect(screen.getByRole("option", { name: "作品搜夏，小林" })).toBe(tile);
    expect(document.activeElement).toBe(tile);
    expect(fake.calls("subscription_browse").filter((call) => (call.args.feed as Feed).kind === "search")).toHaveLength(
      1,
    );
    fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
    expect(place("新作").getAttribute("aria-current")).toBe("page");
  });

  it("画师作品尚未加载就返回，仍能再次进出另一张卡片", async () => {
    renderHome();
    await screen.findByRole("option", { name: "作品following，小林" });
    const late = Promise.withResolvers<WorksPage>();
    fake.on("subscription_browse", () => late.promise);
    searchArtists();
    const first = await screen.findByRole("button", { name: "林一号" });
    const second = screen.getByRole("button", { name: "林二号" });
    for (const target of [first, second]) {
      fireEvent.click(target);
      fireEvent.click(place("返回搜索"));
      expect(document.activeElement).toBe(target);
    }
    expect(cursors()).toEqual([null]);
    fireEvent.click(second);
    fireEvent.click(place("推荐"));
    await act(async () => late.resolve({ works: [work("推荐")], next: null }));
    expect(screen.queryByRole("button", { name: "返回搜索" })).toBeNull();
    await waitFor(() => expect(second.isConnected).toBe(false));
  });

  it.each(["安全模式", "账号"])("切换%s 当场释放搜索，不再提供返回", async (change) => {
    const { rerender } = renderHome();
    await screen.findByRole("option", { name: "作品following，小林" });
    searchArtists();
    const target = await screen.findByRole("button", { name: "林一号" });
    fireEvent.click(target);
    expect(place("返回搜索")).toBeTruthy();
    if (change === "安全模式") {
      rerender(
        <SaveDestinationProvider safe>
          <PixivHome safe />
        </SaveDestinationProvider>,
      );
    } else {
      act(() =>
        acceptSubscriptionStatus({
          enabled: true,
          checking: false,
          signingIn: false,
          newCount: 0,
          backoffUntil: null,
          login: { state: "loggedIn", account: { userId: "2", name: "me", explicitAllowed: true, avatar: "" } },
        }),
      );
    }
    expect(target.isConnected).toBe(false);
    expect(screen.queryByRole("button", { name: "返回搜索" })).toBeNull();
  });
});

describe("画师搜索分页", () => {
  it("首屏空页继续读，同页和跨页都只留第一次出现的画师，循环游标停下", async () => {
    fake.on("subscription_search_artists", ({ next }) => {
      if (cursors().length > 3) return { artists: [], next: null };
      if (next === null) return { artists: [], next: "a" };
      if (next === "a") return { artists: [artist("31"), artist("31")], next: "b" };
      return { artists: [artist("31"), artist("32")], next: "a" };
    });
    renderHome();
    searchArtists();
    await screen.findByRole("button", { name: "画师32" });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(cursors()).toEqual([null, "a", "b"]);
  });

  it("同一轮连续滚动只读一次，只有重复画师的页也续读，失败时原地重试", async () => {
    const first = Promise.withResolvers<ArtistsPage>();
    const second = Promise.withResolvers<ArtistsPage>();
    fake.on("subscription_search_artists", ({ next }) => {
      if (next === null) return first.promise;
      if (next === "a") return second.promise;
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    renderHome();
    searchArtists();
    const scroller = document.querySelector(".pw-results")!;
    Object.defineProperty(scroller, "scrollHeight", { value: 3000 });
    await act(async () => first.resolve({ artists: [artist("31")], next: "a" }));
    act(() => {
      scroller.scrollTop = 2200;
      fireEvent.scroll(scroller);
      fireEvent.scroll(scroller);
    });
    expect(cursors()).toEqual([null, "a"]);
    scroller.scrollTop = 0;
    await act(async () => second.resolve({ artists: [artist("31")], next: "b" }));
    const retry = await screen.findByRole("button", { name: "重试" });
    expect(screen.getByRole("button", { name: "画师31" })).toBeTruthy();
    fake.on("subscription_search_artists", { artists: [artist("32")], next: null });
    fireEvent.click(retry);
    await screen.findByRole("button", { name: "画师32" });
    expect(cursors()).toEqual([null, "a", "b", "b"]);
  });

  it("空页游标原地重复时结束，显示已经读完的空状态", async () => {
    fake.on("subscription_search_artists", { artists: [], next: "same" });
    renderHome();
    searchArtists();
    await screen.findByText("没有找到“林”的画师");
    expect(cursors()).toEqual([null, "same"]);
  });

  it("连续空页有上限，保留下一页给手动继续加载", async () => {
    fake.on("subscription_search_artists", ({ next }) =>
      next === "4" ? { artists: [artist("32")], next: null } : { artists: [], next: String(Number(next) + 1) },
    );
    renderHome();
    searchArtists();
    const resume = await screen.findByRole("button", { name: "继续加载" });
    expect(cursors()).toEqual([null, "1", "2", "3"]);
    expect(screen.queryByText(/没有找到/)).toBeNull();
    fireEvent.click(resume);
    await screen.findByRole("button", { name: "画师32" });
    expect(cursors()).toEqual([null, "1", "2", "3", "4"]);
  });

  it("旧查询在切换时迟到，不再续读也不干扰新查询", async () => {
    const late = Promise.withResolvers<ArtistsPage>();
    const current = Promise.withResolvers<ArtistsPage>();
    fake.on("subscription_search_artists", ({ word, next }) => {
      if (next === "stale") return { artists: [], next: null };
      if (word === "新") return current.promise;
      return next === null ? { artists: [artist("31")], next: "a" } : late.promise;
    });
    renderHome();
    searchArtists("旧");
    await waitFor(() => expect(cursors()).toEqual([null, "a"]));
    fireEvent.click(screen.getByRole("button", { name: "搜索“旧”" }));
    fireEvent.change(searchBox(), { target: { value: "新" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await act(async () => late.resolve({ artists: [], next: "stale" }));
    await act(async () => current.resolve({ artists: [artist("32")], next: null }));
    await screen.findByRole("button", { name: "画师32" });
    expect(cursors()).toEqual([null, "a", null]);
  });
});

describe("订阅页的搜索", () => {
  it("点图标展开搜索，五个去处让开；回车后墙换成结果；Esc 只收起编辑条，结果留在胶囊里", async () => {
    renderHome();
    await screen.findByRole("option", { name: "作品following，小林" });
    openSearch();
    expect(places()).toBeNull();
    expect(screen.getByRole("group", { name: "找什么" })).toBeTruthy();
    fireEvent.change(searchBox(), { target: { value: "夏" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await screen.findByRole("option", { name: "作品搜夏，小林" });
    expect(screen.queryByRole("option", { name: "作品following，小林" })).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("group", { name: "搜索“夏”" })).toBeTruthy();

    // 点胶囊重新编辑；Esc 收起编辑条后结果仍留，胶囊上的 × 才清掉结果。
    fireEvent.click(screen.getByRole("button", { name: "搜索“夏”" }));
    expect(searchBox()).toHaveProperty("value", "夏");
    fireEvent.keyDown(searchBox(), { key: "Escape" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("option", { name: "作品搜夏，小林" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
    expect(place("新作").getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("option", { name: "作品following，小林" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "作品搜夏，小林" })).toBeNull();
  });

  it("Ctrl+F 和 / 都能打开搜索；框空着点到别处时收回", async () => {
    renderHome();
    await screen.findByRole("option", { name: "作品following，小林" });
    fireEvent.keyDown(window, { key: "f", ctrlKey: true });
    expect(searchBox()).toBeTruthy();
    fireEvent.blur(searchBox(), { relatedTarget: document.body });
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.keyDown(window, { key: "/" });
    expect(searchBox()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("代表作读不出时用同一回包里的候选补齐，耗尽后恢复原占位", async () => {
    renderHome(true);
    searchArtists();
    const list = await screen.findByRole("list", { name: "画师" });
    const thumbs = list.querySelector(".pw-dir-works")!;
    const images = () => Array.from(thumbs.querySelectorAll("img"));
    expect(images().map((img) => img.src.split("/").at(-1))).toEqual(["91_p0.jpg", "92_p0.jpg", "93_p0.jpg"]);
    const [first, second, third] = images();
    fireEvent.error(second);
    expect(images().map((img) => img.src.split("/").at(-1))).toEqual(["91_p0.jpg", "93_p0.jpg", "94_p0.jpg"]);
    expect(images()[1]).toBe(third);
    fireEvent.error(first);
    // 没有候选可补：不留空格，剩下的几扇重新铺开。
    expect(thumbs.getAttribute("data-count")).toBe("2");
    for (const image of images()) fireEvent.error(image);
    expect(images()).toHaveLength(0);
    expect(thumbs.getAttribute("data-count")).toBe("0");
    expect(thumbs.querySelector(".pw-dir-blank svg")).toBeTruthy();
    expect(fake.calls("subscription_search_artists")).toHaveLength(1);
    expect(fake.calls("subscription_work")).toHaveLength(0);
  });

  it("画师卡右边是“关注”：已订阅的只写“已订阅”，不写一行放不下的近况", async () => {
    fake.on("subscriptions", [{ ...artistSubscription("31", "林一号"), lastError: { code: "network" } }]);
    renderHome(true);
    searchArtists();
    const results = await screen.findByRole("list", { name: "画师" });
    const card = within(results).getAllByRole("listitem")[0].querySelector<HTMLElement>(".pw-dir-card")!;
    await waitFor(() => expect(card.classList.contains("is-subscribed")).toBe(true));
    expect(card.querySelector(".pw-dir-meta")?.textContent).toBe("已订阅");
  });

  it("找画师：列出 pixiv 上的画师，可以关注；点一位看作品", async () => {
    renderHome(true);
    searchArtists();
    const list = await screen.findByRole("list", { name: "画师" });
    const rows = within(list).getAllByRole("listitem");
    const card = rows[0].querySelector(".pw-dir-card")!;
    expect(card.querySelector(".pw-identity[data-size=card] .pw-avatar")?.textContent).toBe("林");
    expect(Array.from(card.querySelectorAll("img"), (img) => img.src.split("/").at(-1))).toEqual([
      "91_p0.jpg",
      "92_p0.jpg",
      "93_p0.jpg",
    ]);
    const avatar = rows[1].querySelector(".pw-avatar")!;
    const image = avatar.querySelector("img")!;
    expect(image.src).toContain("avatar.jpg");
    // 头像与读不出时的首字圆是同一个元素。
    expect(avatar.closest(".pw-dir-card .pw-identity")?.getAttribute("data-size")).toBe("card");
    fireEvent.error(image);
    expect(avatar.isConnected).toBe(true);
    expect(avatar.textContent).toBe("林");
    expect(rows[1].querySelector('.pw-dir-works[data-count="0"]')).toBeTruthy();
    expect(list.textContent).not.toMatch(/pixiv ID|31|32/);
    expect(within(rows[1]).getByRole("button", { name: "已关注" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(rows[0]).getByRole("button", { name: "关注" }));
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "31", on: true, private: false });
    expect(within(rows[0]).getByRole("button", { name: "已关注" })).toBeTruthy();
    fireEvent.click(within(rows[0]).getByRole("button", { name: "林一号" }));
    expect(screen.getByRole("heading", { name: "林一号" })).toBeTruthy();
    expect(place("画师").getAttribute("aria-current")).toBe("page");
    await screen.findByRole("option", { name: "作品画31，x" });
  });

  it("最近搜索只记关键词，链接与 ID 不记；回来时类型回到作品，画师的记录照样列出，点它按画师搜；安全模式开着也列出", async () => {
    fake.on("subscription_work", (args) => work(args.illustId));
    renderHome(true);
    const submit = (value: string) => {
      openSearch();
      fireEvent.change(searchBox(), { target: { value } });
      fireEvent.keyDown(searchBox(), { key: "Enter" });
    };
    openSearch();
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    fireEvent.change(searchBox(), { target: { value: "青野" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await screen.findByRole("list", { name: "画师" });
    fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
    submit("12345");
    await screen.findByRole("heading", { name: "按 ID 找到的" });
    submit("https://www.pixiv.net/artworks/99");
    await waitFor(() => expect(viewerTitle()).toBe("作品99"));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(place("新作"));

    openSearch();
    const recent = screen.getByRole("listbox", { name: "最近搜索" });
    expect(
      within(recent)
        .getAllByRole("option")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["青野，画师"]);
    fireEvent.click(within(recent).getByRole("option"));
    await screen.findByRole("list", { name: "画师" });
    expect(fake.calls("subscription_search_artists").map((c) => c.args.word)).toEqual(["青野", "青野"]);
  });

  it("找画师时输入数字 ID 直接打开这位画师", async () => {
    renderHome();
    openSearch();
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    fireEvent.change(searchBox(), { target: { value: "12345" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "按 ID 找到的" })).toBeTruthy();
    expect(fake.calls("subscription_search_artists")).toHaveLength(0);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("找作品时输入作品链接直接打开查看器，不发关键词搜索", async () => {
    fake.on("subscription_work", (args) => work(args.illustId));
    renderHome();
    openSearch();
    fireEvent.change(searchBox(), { target: { value: "https://www.pixiv.net/artworks/99" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await waitFor(() => expect(viewerTitle()).toBe("作品99"));
    expect(fake.calls("subscription_work")[0].args).toEqual({ illustId: "99" });
    expect(fake.calls("subscription_browse").some((c) => (c.args.feed as Feed).kind === "search")).toBe(false);
    expect(screen.queryByRole("searchbox")).toBeNull();

    fireEvent.contextMenu(document.querySelector(".viewer-stage") as HTMLElement);
    const menu = await screen.findByRole("menu", { name: "查看器菜单" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "查看这位画师" }));
    expect(queryViewer()).toBeNull();
    expect(screen.getByRole("heading", { name: "小林" })).toBeTruthy();
  });

  it("安全模式下认出 R-18 作品链接时不打开", async () => {
    fake.on("subscription_work", () => ({ ...work("99"), explicit: true }));
    renderHome(true);
    openSearch();
    fireEvent.change(searchBox(), { target: { value: "https://www.pixiv.net/artworks/99" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await screen.findByText(/无法打开这个作品/);
    expect(queryViewer()).toBeNull();
    expect(fake.calls("subscription_browse").some((c) => (c.args.feed as Feed).kind === "search")).toBe(false);
  });

  it("按 ID 找画师失败时发一条轻提示，不占墙面", async () => {
    fake.on("subscription_find_artist", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    renderHome();
    await screen.findByRole("option", { name: "作品following，小林" });
    openSearch();
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    fireEvent.change(searchBox(), { target: { value: "12345" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    expect(await screen.findByText(/无法读取画师/)).toBeTruthy();
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
    expect(document.querySelector(".pw-status")).toBeNull();
  });

  it("在“画师”页里罗盘搜索仍是全站搜索；名录自己的筛选框才按名字筛名单", async () => {
    renderHome();
    fireEvent.click(place("画师"));
    await screen.findByRole("listbox", { name: "画师" });
    fireEvent.change(screen.getByRole("searchbox", { name: "按名字筛选画师" }), { target: { value: "山" } });
    const names = [...screen.getByRole("listbox", { name: "画师" }).querySelectorAll(".pw-dir-name")].map(
      (b) => b.textContent,
    );
    expect(names).toEqual(["山田"]);

    openSearch();
    expect(screen.getByRole("group", { name: "找什么" })).toBeTruthy();
    fireEvent.change(searchBox(), { target: { value: "夏" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await screen.findByRole("option", { name: "作品搜夏，小林" });
    expect(fake.calls("subscription_browse").some((c) => (c.args.feed as Feed).kind === "search")).toBe(true);
  });
});

describe("搜索的边角", () => {
  it("输入法选字时的回车和 Esc 不算", async () => {
    renderHome();
    openSearch();
    fireEvent.change(searchBox(), { target: { value: "なつ" } });
    fireEvent.keyDown(searchBox(), { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(searchBox(), { key: "Escape", keyCode: 229 });
    expect(searchBox()).toHaveProperty("value", "なつ");
    expect(fake.calls("subscription_browse").some((c) => (c.args.feed as Feed).kind === "search")).toBe(false);
  });

  async function startLookup(value: string, command: "subscription_find_artist" | "subscription_work") {
    openSearch();
    fireEvent.change(searchBox(), { target: { value } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await waitFor(() => expect(fake.calls(command)).toHaveLength(1));
  }

  it.each(["查无作品", "Esc 后迟到", "成功打开"])(
    "从图库直达画师，作品 ID %s 时按实际导航决定能否返回",
    async (outcome) => {
      const back = vi.fn();
      const late = Promise.withResolvers<PixivWork | null>();
      fake.on("subscription_work", () => late.promise);
      render(
        <ArtistVisit
          value={{
            visitId: 1,
            ownerUserId: "1",
            artist: { userId: "9", name: "画师" },
            from: { via: "artist", libraryId: "L", imageId: "i", cardId: "c", expectedWorkId: "7" },
            back,
            tile: () => null,
          }}
        >
          <PixivHome safe={false} />
        </ArtistVisit>,
      );
      await screen.findByRole("option", { name: "作品画9，x" });
      await startLookup("99", "subscription_work");
      if (outcome === "Esc 后迟到") fireEvent.keyDown(searchBox(), { key: "Escape" });
      await act(async () => late.resolve(outcome === "查无作品" ? null : work("99")));
      if (outcome === "成功打开") {
        await waitFor(() => expect(viewerTitle()).toBe("作品99"));
        expect(screen.queryAllByRole("button", { name: "返回图库", hidden: true })).toHaveLength(0);
        return;
      }
      if (outcome === "查无作品") {
        await screen.findByText(/无法打开这个作品/);
        fireEvent.keyDown(searchBox(), { key: "Escape" });
      }
      expect(queryViewer()).toBeNull();
      fireEvent.click(screen.getAllByRole("button", { name: "返回图库" })[0]!);
      expect(back).toHaveBeenCalledOnce();
    },
  );

  it("提交画师链接后继续改字，迟到的画师不打断编辑", async () => {
    const late = Promise.withResolvers<{ userId: string; name: string }>();
    fake.on("subscription_find_artist", () => late.promise);
    renderHome();
    await startLookup("https://www.pixiv.net/users/12345", "subscription_find_artist");
    fireEvent.change(searchBox(), { target: { value: "新词" } });
    await act(async () => late.resolve({ userId: "12345", name: "迟到的" }));
    expect(screen.queryByRole("heading", { name: "迟到的" })).toBeNull();
    expect(searchBox()).toHaveProperty("value", "新词");
  });

  it("提交作品 ID 后切到画师，旧查询失败不提示，同一数字能按画师提交", async () => {
    const late = Promise.withResolvers<never>();
    fake.on("subscription_work", () => late.promise);
    renderHome();
    await startLookup("12345", "subscription_work");
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    await act(async () => late.reject({ code: "subscriptionSource", reason: { code: "network" } }));
    expect(document.querySelector('.k-toast[data-tone="error"]')).toBeNull();
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await screen.findByRole("heading", { name: "按 ID 找到的" });
    expect(fake.calls("subscription_find_artist")[0].args).toEqual({ input: "12345" });
  });

  it("切到安全模式后，旧视角的作品不打开也不收起编辑条", async () => {
    const late = Promise.withResolvers<PixivWork>();
    fake.on("subscription_work", () => late.promise);
    const { rerender } = renderHome();
    await startLookup("99", "subscription_work");
    rerender(
      <SaveDestinationProvider safe>
        <PixivHome safe />
      </SaveDestinationProvider>,
    );
    await act(async () => late.resolve(work("99")));
    expect(queryViewer()).toBeNull();
    expect(searchBox()).toHaveProperty("value", "99");
  });

  it("搜索页卸载后，迟到的查找失败不弹提示", async () => {
    const late = Promise.withResolvers<never>();
    fake.on("subscription_find_artist", () => late.promise);
    const { rerender } = renderHome();
    await startLookup("https://www.pixiv.net/users/12345", "subscription_find_artist");
    rerender(<div />);
    await act(async () => late.reject({ code: "subscriptionSource", reason: { code: "network" } }));
    expect(document.querySelector('.k-toast[data-tone="error"]')).toBeNull();
  });

  it("按 ID 找画师还没回来时收起了搜索，回来也不再打开这位画师", async () => {
    let answer: (artist: { userId: string; name: string }) => void = () => {};
    fake.on("subscription_find_artist", () => new Promise<{ userId: string; name: string }>((done) => (answer = done)));
    renderHome();
    await screen.findByRole("option", { name: "作品following，小林" });
    openSearch();
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    fireEvent.change(searchBox(), { target: { value: "12345" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await waitFor(() => expect(fake.calls("subscription_find_artist")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
    await act(async () => answer({ userId: "12345", name: "迟到的" }));
    expect(screen.queryByRole("heading", { name: "迟到的" })).toBeNull();
    expect(place("新作").getAttribute("aria-current")).toBe("page");
  });

  it("搜到的画师一页放不满时接着读下一页", async () => {
    fake.on("subscription_search_artists", (args) =>
      args.next === null
        ? {
            artists: [{ userId: "31", name: "一号", avatar: null, followed: false, works: [] }],
            next: "https://app-api.pixiv.net/v1/search/user?word=x&offset=30",
          }
        : { artists: [{ userId: "41", name: "二页", avatar: null, followed: false, works: [] }], next: null },
    );
    renderHome();
    openSearch();
    fireEvent.click(within(screen.getByRole("group", { name: "找什么" })).getByRole("button", { name: "画师" }));
    fireEvent.change(searchBox(), { target: { value: "x" } });
    fireEvent.keyDown(searchBox(), { key: "Enter" });
    await screen.findByRole("button", { name: "二页" });
    expect(fake.calls("subscription_search_artists")).toHaveLength(2);
  });
});

describe("在 pixiv 上关注", () => {
  it("详情面板里关注画师；画师页顶上的关注按读到的作品显示", async () => {
    renderHome();
    const band = await inspectWork("作品following，小林");
    fireEvent.click(within(band).getByRole("button", { name: "关注" }));
    await waitFor(() => expect(fake.calls("subscription_set_follow")).toHaveLength(1));
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "77", on: true, private: false });
    expect(within(band).getByRole("button", { name: "已关注" })).toBeTruthy();

    fireEvent.click(place("画师"));
    fireEvent.click(
      within(await screen.findByRole("listbox", { name: "画师" })).getByRole("button", { name: /^山田/ }),
    );
    await screen.findByRole("option", { name: "作品画2，x" });
    // 画师 2 的作品里带着“已关注”：卷首名片上写“已关注”。订阅与关注分开，按钮上不再写自动收。
    const hero = await screen.findByRole("region", { name: "画师 山田" });
    expect((await within(hero).findByRole("button", { name: "已关注" })).getAttribute("aria-pressed")).toBe("true");
  });

  it("写的时候按钮不能再点；失败时回到写之前的样子", async () => {
    let fail: (error: unknown) => void = () => {};
    fake.on("subscription_set_follow", () => new Promise((_, reject) => (fail = reject)));
    renderHome();
    const band = await inspectWork("作品following，小林");
    fireEvent.click(within(band).getByRole("button", { name: "关注" }));
    const button = within(band).getByRole("button", { name: "已关注" });
    expect(button).toHaveProperty("disabled", true);
    fireEvent.click(button);
    expect(fake.calls("subscription_set_follow")).toHaveLength(1);
    await act(async () => fail({ code: "subscriptionSource", reason: { code: "network" } }));
    expect(within(band).getByRole("button", { name: "关注" })).toHaveProperty("disabled", false);
  });

  it("关注写失败时改回来并说明", async () => {
    fake.on("subscription_set_follow", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    renderHome();
    const band = await inspectWork("作品following，小林");
    fireEvent.click(within(band).getByRole("button", { name: "关注" }));
    expect(await screen.findByText(/无法关注/)).toBeTruthy();
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
    expect(document.querySelector(".pw-status")).toBeNull();
    expect(within(band).getByRole("button", { name: "关注" }).getAttribute("aria-pressed")).toBe("false");
  });
});
