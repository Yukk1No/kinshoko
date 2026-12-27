import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { pickOption, pickerRows } from "../test/picker";
import type { ArtistDetail } from "../bindings/ArtistDetail";
import type { PixivWork } from "../bindings/PixivWork";
import { intersect } from "../test/platform";
import { fake, list, place, renderHome, setList, stored } from "./PixivSubscribe.fixtures";

// 单画师页卷首名片（#957）：嵌在作品墙的墙头，先出作品、资料后到；窄宽分档折叠，操作不清空墙选区。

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
  fake.on("subscription_browse", (args) => {
    const feed = args.feed;
    if (feed.kind === "following") return { works: [work("1", kobayashi, false)], next: null };
    if (feed.kind === "artist" && feed.userId === "2") return { works: [work("20", yamada, true)], next: null };
    if (feed.kind === "artist" && feed.userId === "77") return { works: [work("70", kobayashi, false)], next: null };
    return { works: [], next: null };
  });
}

function profile(userId: string, name: string, bio: string | null = null): ArtistDetail {
  return { kind: "fresh", artist: { userId, name, avatar: null }, bio };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const hero = () => document.querySelector(".pw-artist-hero") as HTMLElement;

/** 让卷首量到 `width`（jsdom 里别的元素仍是 1000 宽）：详情面板打开、窗口窄或界面放大时的样子。 */
function heroWidth(width: number) {
  const base = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("pw-artist-hero") ? width : (base?.get?.call(this) ?? 0);
    },
  });
}

async function openListed(name: string) {
  const artists = await screen.findByRole("listbox", { name: "画师" });
  fireEvent.click(within(artists).getByRole("button", { name: `看 ${name} 的作品` }));
}

/** 从关注流右键进一位没关注、没订阅的画师（小林）的画师页。 */
async function openKobayashi() {
  fireEvent.contextMenu(await screen.findByRole("option", { name: "作品1，小林" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "查看这位画师" }));
  await screen.findByRole("option", { name: "作品70，小林" });
}

async function openYamada() {
  fireEvent.click(place("画师"));
  await openListed("山田");
  await screen.findByRole("option", { name: "作品20，山田" });
}

describe("单画师页卷首名片", () => {
  it("作品墙先出；资料晚到后只刷新名片里的名字与 bio", async () => {
    const slow = deferred<ArtistDetail>();
    fake.on("subscription_artist_profile", () => slow.promise);
    browse();
    renderHome();
    await openYamada();

    expect(screen.getByRole("option", { name: "作品20，山田" })).toBeTruthy();
    expect(hero().querySelector(".pw-identity[data-size=hero] .pw-avatar")?.textContent).toBe("山");
    expect(hero().querySelector(".pw-dir-meta")?.textContent).toBeTruthy();
    expect(hero().textContent).toContain("山田");
    expect(hero().textContent).not.toContain("山田 太郎");

    await act(async () => slow.resolve(profile("2", "山田 太郎", "画植物与光线")));
    expect(await screen.findByText("山田 太郎")).toBeTruthy();
    expect(screen.getByText("画植物与光线")).toBeTruthy();
    expect(hero().closest("[role=listbox]")).toBeNull();
  });

  it("读到旧缓存时给一次非阻断轻提示，作品仍能浏览", async () => {
    fake.on("subscription_artist_profile", () => ({
      kind: "cached",
      artist: { userId: "2", name: "山田", avatar: null },
      bio: "缓存里的介绍",
      reason: { code: "message", message: "离线" },
    }));
    browse();
    renderHome();
    await openYamada();

    expect(await screen.findAllByText(/画师资料暂时用旧缓存/)).toHaveLength(1);
    expect(screen.getByRole("option", { name: "作品20，山田" })).toBeTruthy();
  });

  it("资料完全读不到时给一次轻提示，仍保留进来的名字并能逛作品", async () => {
    fake.on("subscription_artist_profile", () => Promise.reject({ code: "message", message: "网络失败" }));
    browse();
    renderHome();
    await openYamada();

    expect(await screen.findAllByText(/画师资料暂时读不到/)).toHaveLength(1);
    expect(hero().textContent).toContain("山田");
    expect(screen.getByRole("option", { name: "作品20，山田" })).toBeTruthy();
  });

  it("快速从 A 切到 B 时，A 迟到的资料不写进 B 的卷首", async () => {
    setList([
      ...list,
      stored(
        {
          target: { kind: "pixivArtist", userId: "77" },
          name: "小林",
          libraryId: "P",
          includeExplicit: true,
          includeManga: false,
          backlog: { kind: "newOnly" },
        },
        "s-77",
      ),
    ]);
    const slowA = deferred<ArtistDetail>();
    fake.on("subscription_artist_profile", (args) =>
      args.userId === "2" ? slowA.promise : profile("77", "小林 次郎"),
    );
    browse();
    renderHome();
    await openYamada();

    fireEvent.click(within(screen.getByRole("group", { name: "去处选项" })).getByRole("button", { name: "返回画师" }));
    await openListed("小林");
    await screen.findByRole("option", { name: "作品70，小林" });
    expect(await screen.findByText("小林 次郎")).toBeTruthy();

    await act(async () => slowA.resolve(profile("2", "山田 太郎")));
    expect(hero().textContent).toContain("小林 次郎");
    expect(hero().textContent).not.toContain("山田 太郎");
  });

  it("名片滚到顶行后面，左上的岛从“← 画师”展开成头像、名字与插画 / 漫画；离开画师页时复原", async () => {
    const report = (shown: boolean) => intersect(hero(), shown);
    browse();
    renderHome();
    await openYamada();
    const top = () => screen.getByRole("group", { name: "去处选项" });
    expect(top().textContent).toBe("画师");

    act(() => report(false));
    expect(top().textContent).toContain("山田");
    expect(within(top()).getByRole("button", { name: "漫画" })).toBeTruthy();
    act(() => report(true));
    // 头像、名字与插画 / 漫画收起时还挂着一会儿（#195），但已经碰不到；收完才从岛里拿掉。
    expect(within(top()).queryByRole("button", { name: "漫画" })).toBeNull();
    await waitFor(() => expect(top().textContent).toBe("画师"));

    act(() => report(false));
    fireEvent.click(within(top()).getByRole("button", { name: "返回画师" }));
    await openListed("山田");
    expect(screen.getByRole("group", { name: "去处选项" }).textContent).toBe("画师");
  });

  it("名片滚出后从速切托盘换一位画师：新的一页从“← 画师”开始，岛不从上一位的样子形变过来", async () => {
    setList([
      ...list,
      stored(
        {
          target: { kind: "pixivArtist", userId: "77" },
          name: "小林",
          libraryId: "P",
          includeExplicit: true,
          includeManga: false,
          backlog: { kind: "newOnly" },
        },
        "s-77",
      ),
    ]);
    browse();
    renderHome();
    await openYamada();
    const top = () => screen.getByRole("group", { name: "去处选项" });
    act(() => intersect(hero(), false));
    expect(top().querySelector(".pw-mini-avatar")).not.toBeNull();

    fireEvent.click(place("画师"));
    const tray = await screen.findByRole("region", { name: "速切画师" });
    fireEvent.click(within(tray).getByRole("button", { name: /小林/ }));
    expect(top().querySelector(".pw-mini-avatar, [inert]")).toBeNull();
    expect(top().textContent).toBe("画师");
  });

  it("点选库与关注不清空作品墙选区", async () => {
    browse();
    renderHome();
    await openYamada();
    const card = screen.getByRole("option", { name: "作品20，山田" });
    fireEvent.click(card);
    expect(card.getAttribute("aria-selected")).toBe("true");

    await pickOption(within(hero()).getByRole("button", { name: "改收进的库，现在收进「参考库」" }), "pixiv");
    await screen.findByRole("button", { name: "改收进的库，现在收进「pixiv」" });
    expect(card.getAttribute("aria-selected")).toBe("true");

    fireEvent.click(within(hero()).getByRole("button", { name: "已关注" }));
    await waitFor(() => expect(fake.calls("subscription_set_follow")).toHaveLength(1));
    expect(card.getAttribute("aria-selected")).toBe("true");
  });

  it("图库名单里悬停写路径，离线图库禁用但不消失", async () => {
    const registration = (id: string, name: string, root: string, offline: boolean) => ({
      library: { id, name, root },
      unavailable: offline ? ({ code: "message", message: "未连接" } as const) : null,
    });
    const registrations = [registration("L", "参考库", "C:/l", false), registration("P", "pixiv", "C:/p", true)];
    fake.on("workspace_directories", {
      status: { revision: "test", libraries: registrations },
      registrationOrder: [],
      providers: registrations.map((registration) => ({
        registration,
        sidebar: { all: 0, trash: 0, folders: [] },
        unassigned: 0,
        descendants: {},
      })),
    });
    browse();
    renderHome();
    await openYamada();

    fireEvent.click(within(hero()).getByRole("button", { name: "改收进的库，现在收进「参考库」" }));
    const offline = await screen.findByRole("option", { name: /^pixiv/ });
    expect(offline.getAttribute("aria-disabled")).toBe("true");
    expect(offline.title).toBe("C:/p");
    expect(offline.textContent).toContain("未连接");
    // 只选图库：没有文件夹那几行。
    expect(pickerRows()).toEqual([
      { name: "参考库", selected: true, disabled: false, depth: 0 },
      { name: "pixiv", selected: false, disabled: true, depth: 0 },
      { name: "新建图库…", selected: false, disabled: false, depth: 0 },
    ]);
  });

  it("窄时关注与选库收进“⋯”，bio 收起；最窄时去掉头像并把在 pixiv 打开也收进去", async () => {
    heroWidth(500);
    fake.on("subscription_artist_profile", () => profile("2", "山田", "这段介绍在窄宽收起"));
    browse();
    renderHome();
    await openYamada();

    expect(hero().dataset.fit).toBe("compact");
    expect(within(hero()).queryByRole("button", { name: "已关注" })).toBeNull();
    expect(within(hero()).queryByRole("button", { name: /改收进的库/ })).toBeNull();
    expect(hero().textContent).not.toContain("这段介绍在窄宽收起");
    expect(hero().querySelector(".pw-artist-hero-avatar")).toBeTruthy();
    fireEvent.click(within(hero()).getByRole("button", { name: "更多操作：山田" }));
    const menu = await screen.findByRole("menu", { name: "更多操作：山田" });
    expect(within(menu).getByRole("menuitemcheckbox", { name: "关注" }).getAttribute("aria-checked")).toBe("true");
    const change = within(menu).getByRole("menuitem", { name: /改收进的库/ });
    expect(change.textContent).toContain("参考库");
    // 菜单收起，名单挂到同一个“⋯”上；选完焦点回到“⋯”。
    fireEvent.click(change);
    fireEvent.click(await screen.findByRole("option", { name: "pixiv" }));
    await waitFor(() => expect(fake.calls("subscription_set_libraries")).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("listbox", { name: "收进哪个图库" })).toBeNull());
    expect(document.activeElement).toBe(within(hero()).getByRole("button", { name: "更多操作：山田" }));
  });

  it("最窄时去掉头像，在 pixiv 打开收进“⋯”", async () => {
    heroWidth(280);
    browse();
    renderHome();
    await openYamada();

    expect(hero().dataset.fit).toBe("tiny");
    expect(hero().querySelector(".pw-artist-hero-avatar")).toBeNull();
    expect(within(hero()).queryByRole("link", { name: "在 pixiv 打开" })).toBeNull();
    fireEvent.click(within(hero()).getByRole("button", { name: "更多操作：山田" }));
    const menu = await screen.findByRole("menu", { name: "更多操作：山田" });
    expect(within(menu).getByRole("menuitem", { name: "在 pixiv 打开" })).toBeTruthy();
  });

  it("安全模式下卷首照常显示，墙里的 R-18 作品仍不上屏", async () => {
    fake.on("subscription_browse", (args) => {
      const feed = args.feed;
      if (feed.kind === "artist" && feed.userId === "2")
        return { works: [work("20", yamada, true), { ...work("21", yamada, true), explicit: true }], next: null };
      return { works: [], next: null };
    });
    renderHome(true);
    await openYamada();

    expect(hero().textContent).toContain("山田");
    expect(screen.getByRole("option", { name: "作品20，山田" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "作品21，山田" })).toBeNull();
  });

  it("单行 bio 的悬停提示写出完整纯文本", async () => {
    const bio = "这是一段很长的画师介绍，用来确认悬停时能看到完整文字。";
    fake.on("subscription_artist_profile", () => profile("2", "山田", bio));
    browse();
    renderHome();
    await openYamada();

    const line = await screen.findByText(bio, { selector: ".pw-artist-hero-bio" });
    fireEvent.focus(line);
    expect(await screen.findByText(bio, { selector: ".k-tip" })).toBeTruthy();
  });

  it("“⋯”里有收取范围；取消订阅不动 pixiv 关注，名片上换回“订阅”", async () => {
    browse();
    renderHome();
    await openYamada();

    fireEvent.click(within(hero()).getByRole("button", { name: "更多操作：山田" }));
    const menu = await screen.findByRole("menu", { name: "更多操作：山田" });
    expect(within(menu).getByRole("menuitem", { name: "收取范围…" })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "取消订阅" }));

    await within(hero()).findByRole("button", { name: "订阅" });
    expect(within(hero()).getByRole("button", { name: "已关注" })).toBeTruthy();
    expect(fake.calls("subscription_set_follow")).toHaveLength(0);
    expect(fake.calls("artist_subscriptions_set")).toHaveLength(1);
  });

  it("名片上点关注不弹“已关注”轻提示：按钮原地变成“已关注”，旁边就是“订阅”", async () => {
    browse();
    renderHome();
    await openKobayashi();

    fireEvent.click(within(hero()).getByRole("button", { name: "关注" }));
    const followed = await within(hero()).findByRole("button", { name: "已关注" });
    await waitFor(() => expect(followed).toHaveProperty("disabled", false));
    expect(fake.calls("subscription_set_follow")[0].args).toEqual({ userId: "77", on: true, private: false });
    expect(screen.queryByText("已关注「小林」")).toBeNull();
    expect(within(hero()).getByRole("button", { name: "订阅" })).toBeTruthy();
  });

  it("名片上关注写失败时改回“关注”，仍给失败的轻提示", async () => {
    fake.on("subscription_set_follow", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    browse();
    renderHome();
    await openKobayashi();

    fireEvent.click(within(hero()).getByRole("button", { name: "关注" }));
    expect(await screen.findByText(/无法关注/)).toBeTruthy();
    expect(within(hero()).getByRole("button", { name: "关注" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText("已关注「小林」")).toBeNull();
  });

  it("窄时从“⋯”里关注也不弹“已关注”轻提示", async () => {
    heroWidth(340);
    browse();
    renderHome();
    await openKobayashi();

    expect(hero().dataset.fit).toBe("narrow");
    fireEvent.click(within(hero()).getByRole("button", { name: "更多操作：小林" }));
    const menu = await screen.findByRole("menu", { name: "更多操作：小林" });
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "关注" }));
    await waitFor(() => expect(fake.calls("subscription_set_follow")).toHaveLength(1));
    // 等写完：再打开“⋯”时关注已勾上、可再点。
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(within(hero()).getByRole("button", { name: "更多操作：小林" }));
    const again = await screen.findByRole("menu", { name: "更多操作：小林" });
    await waitFor(() => {
      const item = within(again).getByRole("menuitemcheckbox", { name: "关注" });
      expect(item.getAttribute("aria-checked")).toBe("true");
      expect(item.hasAttribute("data-disabled")).toBe(false);
    });
    expect(screen.queryByText("已关注「小林」")).toBeNull();
  });

  it("画师页翻到一半读不了：原因与重试也接在作品后面、在墙里一起滚，名片还在", async () => {
    browse();
    renderHome();
    await screen.findByRole("option", { name: "作品1，小林" });
    fake.on("subscription_browse", (args) => {
      if (args.next) throw { code: "subscriptionSource", reason: { code: "network" } };
      return { works: [work("70", kobayashi, false)], next: "https://app-api.pixiv.net/v1/user/illusts?offset=30" };
    });
    await openKobayashi();
    const retry = await screen.findByRole("button", { name: "重试" });
    const wall = retry.closest(".pw-wall") as HTMLElement;
    expect(wall.contains(hero())).toBe(true);
    expect(within(wall).getByRole("option", { name: "作品70，小林" })).toBeTruthy();
    // 在作品列表外面：列表里只有作品。
    expect(retry.closest('[role="listbox"]')).toBeNull();
  });
});
