import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { CommandFailure } from "../ipc/commandError";
import { forgetPageSizes } from "./pageSizes";
import { acceptSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { PixivStatus } from "./Status";
import { PixivHome } from "./PixivHome";
import { homeBackend, homeFeed, work } from "./PixivHome.fixtures";

// 新作与推荐（#955）：各是一面墙，去过就一直挂着；藏着的墙不读下一页，新作一直读到 pixiv 给的最后一页。

let fake: ReturnType<typeof homeBackend>;
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  forgetPageSizes();
  fake = homeBackend();
});
afterEach(cleanup);

describe("pixiv 限流", () => {
  const failure = { code: "subscriptionSource", reason: { code: "rateLimited" } };
  const status = (backoffUntil: number | null) => ({
    enabled: true,
    checking: false,
    signingIn: false,
    newCount: 0,
    backoffUntil,
    login: { state: "loggedIn" as const, account: { userId: "1", name: "me", explicitAllowed: true, avatar: "" } },
  });
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 28, 14, 29, 58) });
    fake.on("subscription_status", status(null));
  });
  afterEach(() => vi.useRealTimers());

  it.each([true, false])("显示可重试时间，截止前禁用，到期只恢复按钮（整页 %s）", (page) => {
    const retry = vi.fn();
    render(<PixivStatus page={page} failed={failure} retry={retry} />);
    const button = screen.getByRole("button", { name: "重试" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    act(() => acceptSubscriptionStatus(status(Date.now() + 2000)));
    expect(screen.getByRole("alert").textContent).toContain("14:30:00");
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    act(() => vi.advanceTimersByTime(1999));
    expect(button.disabled).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(button.disabled).toBe(false);
    expect(screen.getByRole("alert").textContent).not.toContain("14:30:00");
    expect(retry).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(retry).toHaveBeenCalledOnce();
  });

  it("按最新截止时间等待，解除限流或卸载时清掉计时器", () => {
    const { unmount } = render(<PixivStatus failed={failure} />);
    const button = screen.getByRole("button", { name: "重试" }) as HTMLButtonElement;
    const timers = vi.getTimerCount();
    act(() => acceptSubscriptionStatus(status(Date.now() + 1000)));
    act(() => acceptSubscriptionStatus(status(Date.now() + 4000)));
    act(() => vi.advanceTimersByTime(1000));
    expect(button.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("14:30:02");
    act(() => acceptSubscriptionStatus(status(null)));
    expect(button.disabled).toBe(false);
    expect(vi.getTimerCount()).toBe(timers);
    act(() => acceptSubscriptionStatus(status(Date.now() + 5000)));
    expect(button.disabled).toBe(true);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("命令包装的限流错误跨天时显示日期，提示向上取整，解锁仍精确到毫秒", () => {
    vi.setSystemTime(new Date(2026, 11, 28, 23, 59, 59));
    render(
      <PixivStatus failed={new CommandFailure({ code: "subscriptionSource", reason: { code: "rateLimited" } })} />,
    );
    act(() => acceptSubscriptionStatus(status(Date.now() + 1250)));
    const text = screen.getByRole("alert").textContent;
    expect(text).toContain("12月29日");
    expect(text).toContain("00:00:01");
    act(() => vi.advanceTimersByTime(1250));
    expect(screen.getByRole("button", { name: "重试" })).toHaveProperty("disabled", false);
  });

  it("已过期或其他错误不拦截重试", () => {
    const { rerender } = render(<PixivStatus failed={failure} />);
    act(() => acceptSubscriptionStatus(status(Date.now() - 1)));
    expect(screen.getByRole("button", { name: "重试" })).toHaveProperty("disabled", false);
    act(() => acceptSubscriptionStatus(status(Date.now() + 2000)));
    rerender(<PixivStatus failed={{ code: "subscriptionSource", reason: { code: "network" } }} />);
    expect(screen.getByRole("button", { name: "重试" })).toHaveProperty("disabled", false);
    expect(screen.getByRole("alert").textContent).not.toContain("14:30:00");
  });
});

describe("新作与推荐两面墙", () => {
  it("换走以后藏着的墙不再读下一页，回来才接着读", async () => {
    let recommended = 0;
    // 第 2 页先挂着：换走时它还在路上，换走以后才回来。
    let releaseSecond: () => void = () => {};
    const second = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    fake.on("subscription_browse", async (args) => {
      if (args.feed.kind !== "recommended") return { works: [work("1")], next: null };
      recommended += 1;
      const page = recommended;
      if (page === 2) await second;
      return {
        works: [work(`r${page}`)],
        next: `https://app-api.pixiv.net/v1/illust/recommended?p=${page}`,
      };
    });
    render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品1，画师" });
    const place = (name: string) =>
      within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name });
    fireEvent.click(place("推荐"));
    await screen.findByRole("option", { name: "作品r1，画师" });
    await waitFor(() => expect(recommended).toBe(2));
    fireEvent.click(place("新作"));
    // 换走时正在读的那一页可以回来，之后不再读。
    await act(async () => {
      releaseSecond();
      await new Promise((r) => setTimeout(r, 50));
    });
    const read = recommended;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(recommended).toBe(read);
    fireEvent.click(place("推荐"));
    await waitFor(() => expect(recommended).toBeGreaterThan(read));
  });

  it("新作与推荐各是一面墙：先只读新作，第一次去推荐才读推荐；回到新作时墙停在原处，不重读", async () => {
    render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品10，画师" });
    const kinds = () => fake.calls("subscription_browse").map((c) => (c.args.feed as { kind: string }).kind);
    // 墙不满一屏时接着读新作的下一页，但不碰推荐。
    expect(new Set(kinds())).toEqual(new Set(["following"]));
    expect(screen.queryByRole("option", { name: "作品50，画师" })).toBeNull();
    const place = (name: string) =>
      within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name });
    fireEvent.click(place("推荐"));
    await screen.findByRole("option", { name: "作品50，画师" });
    // 新作那面墙藏起来保活，读屏与键盘都碰不到。
    expect(screen.queryByRole("option", { name: "作品10，画师" })).toBeNull();
    expect(kinds().filter((k) => k === "recommended")).toHaveLength(1);
    const read = kinds().length;
    fireEvent.click(place("新作"));
    expect(screen.getByRole("option", { name: "作品10，画师" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "作品50，画师" })).toBeNull();
    fireEvent.click(place("推荐"));
    expect(kinds()).toHaveLength(read);
  });

  it("同一条流里重复的作品只留第一次出现的那一份；多页作品叠成一摞", async () => {
    render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品10，画师" });
    expect(screen.getAllByRole("option", { name: "作品1，画师" })).toHaveLength(1);
    // 多页作品叠成一摞，左上角是张数按钮（#734）。
    expect(screen.getByRole("option", { name: "作品3，画师" }).classList.contains("is-stack")).toBe(true);
    expect(screen.getByRole("button", { name: "2 页" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "作品1，画师" }).classList.contains("is-stack")).toBe(false);
  });

  it("滚到墙底附近时读新作的下一页，一直读到 pixiv 给的最后一页就停；藏着的推荐墙不读", async () => {
    render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品10，画师" });
    const wall = document.querySelector<HTMLElement>(".pw-wall");
    if (!wall) throw new Error("没有墙");
    // 上一页还在读时的滚动不算数，所以一直滚到读满三页，不按固定次数（CI 慢的时候固定四次会少读一页）。
    for (let i = 0; i < 50 && homeFeed.followingPages < 3; i++) {
      await act(async () => {
        wall.scrollTop = 100_000;
        fireEvent.scroll(wall);
        await new Promise((done) => setTimeout(done, 10));
      });
    }
    expect(homeFeed.followingPages).toBe(3);
    await act(async () => {
      fireEvent.scroll(wall);
    });
    expect(fake.calls("subscription_browse")).toHaveLength(3);
    expect(screen.getAllByRole("option", { name: "作品1，画师" })).toHaveLength(1);
  });

  it("读不了时说明原因，可以重试", async () => {
    fake.on("subscription_browse", () => {
      throw { code: "subscriptionSource", reason: { code: "network" } };
    });
    render(<PixivHome safe={false} />);
    const retry = await screen.findByRole("button", { name: "重试" });
    // 一件也没读到：占住墙的位置，不留一面空墙；底下也不再重复一行。
    const failed = screen.getByRole("alert");
    expect(failed.textContent).toContain("读取失败");
    expect(failed.className).toBe("k-retry is-block");
    expect(failed.parentElement!.className).toContain("pw-wall");
    expect(document.querySelector(".pw-status")).toBeNull();
    fake.on("subscription_browse", { works: [work("5")], next: null });
    fireEvent.click(retry);
    await screen.findByRole("option", { name: "作品5，画师" });
  });

  it("翻到一半读不了：原因与重试接在作品后面、在墙里一起滚，墙的底内边距让它停在 Dock 上方", async () => {
    fake.on("subscription_browse", (args) => {
      if (args.next) throw { code: "subscriptionSource", reason: { code: "network" } };
      return { works: [work("5")], next: "https://app-api.pixiv.net/v1/illust/recommended?p=2" };
    });
    render(<PixivHome safe={false} />);
    await screen.findByRole("option", { name: "作品5，画师" });
    const retry = await screen.findByRole("button", { name: "重试" });
    const failed = screen.getByRole("alert");
    expect(failed.className).toBe("k-retry is-inline");
    expect(failed.contains(retry)).toBe(true);
    expect(failed.closest(".pw-wall")).toBeTruthy();
    // 在作品列表外面：列表里只有作品。
    expect(failed.closest('[role="listbox"]')).toBeNull();
  });
});

it("日榜交接给周榜时保留旧墙，快速切回沿用原节点", async () => {
  const week = Promise.withResolvers<{ works: []; next: null }>();
  fake.on("subscription_browse", ({ feed }) =>
    feed.kind === "ranking" && feed.period === "week" ? week.promise : { works: [work(feed.kind)], next: null },
  );
  render(<PixivHome safe={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "榜单" }));
  const day = await screen.findByRole("option", { name: "作品ranking，画师" });
  fireEvent.click(screen.getByRole("button", { name: "周榜" }));
  expect(day.closest(".pw-view")?.getAttribute("data-held")).toBe("held");
  fireEvent.click(screen.getByRole("button", { name: "日榜" }));
  expect(screen.getByRole("option", { name: "作品ranking，画师" })).toBe(day);
  await act(async () => week.resolve({ works: [], next: null }));
});
