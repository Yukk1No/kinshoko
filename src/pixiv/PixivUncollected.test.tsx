import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { WorkPages } from "../bindings/WorkPages";
import { fakeBackend } from "../test/backend";
import { FeedView } from "./FeedView";
import { card, db, prepare, received, renderHome, type StoredPages, setup, work } from "./PixivCollect.fixtures";
import { useCollect } from "./useCollect";

// 我的收藏的“仅看未收”（#955）：未收是不是动图、还没有全页收齐的作品；读下一页受一轮 1 + 3 页的预算管着。

beforeEach(prepare);
afterEach(cleanup);

const BOOKMARKS = { kind: "bookmarks", private: false } as const;

function Harness({ on = true }: { on?: boolean }) {
  const collecting = useCollect();
  return <FeedView feed={BOOKMARKS} safe={false} collecting={collecting} onlyUncollected={on} />;
}

const twoPages = (id: string) => work(id, { pages: [work(id).pages[0], { ...work(id).pages[0], sourcePage: 1 }] });

/** 每页三件都已收齐的作品，一直有下一页。 */
function collectedForever(stored: StoredPages[]) {
  let page = 0;
  return fakeBackend.typed({
    subscription_browse: () => {
      page += 1;
      const works = [1, 2, 3].map((i) => work(`${page}${i}`));
      for (const w of works) stored.push({ workId: w.id, libraryId: "L", pages: [0] });
      return { works, next: `https://app-api.pixiv.net/v1/user/bookmarks/illust?offset=${page * 30}` };
    },
    subscription_collected: (args) => received(args.works as WorkPages[], stored),
  });
}

const browseCalls = (fake: ReturnType<typeof fakeBackend>) => fake.calls("subscription_browse").length;

describe("仅看未收", () => {
  it("一页没收与收了几页的留着，全页收齐的与动图不显示", async () => {
    const stored: StoredPages[] = [
      { workId: "1", libraryId: "L", pages: [0] },
      { workId: "2", libraryId: "L", pages: [0] },
    ];
    fakeBackend.typed({
      subscription_browse: {
        works: [
          work("1"),
          twoPages("2"),
          work("3"),
          work("4", { kind: "animation", pages: [{ ...work("4").pages[0], original: null }] }),
        ],
        next: null,
      },
      subscription_collected: (args) => received(args.works as WorkPages[], stored),
    });
    render(<Harness />);
    await screen.findByRole("option", { name: "作品3，画师" });
    expect(screen.getByRole("option", { name: "作品2，画师" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "作品1，画师" })).toBeNull();
    expect(screen.queryByRole("option", { name: "作品4，画师" })).toBeNull();
  });

  it("已收标记还没读回来时不显示、不读下一页；读不到时按未收显示", async () => {
    let answer: (rows: unknown) => void = () => {};
    let fail: (error: unknown) => void = () => {};
    const fake = fakeBackend.typed({
      subscription_browse: { works: [work("1"), work("2")], next: "https://app-api.pixiv.net/next" },
      subscription_collected: () =>
        new Promise((resolve, reject) => {
          answer = resolve;
          fail = reject;
        }),
    });
    render(<Harness />);
    await waitFor(() => expect(fake.calls("subscription_collected")).toHaveLength(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByRole("option")).toBeNull();
    expect(browseCalls(fake)).toBe(1);
    expect(screen.getByRole("status").textContent).toContain("正在读取");
    void answer;
    await act(async () => {
      fail({ code: "subscriptionSource", reason: { code: "network" } });
    });
    await screen.findByRole("option", { name: "作品1，画师" });
    expect(screen.getByRole("option", { name: "作品2，画师" })).toBeTruthy();
  });

  it("一轮最多读 1 + 3 页：读满了关上闸门，往下滚也不再读；点“继续加载”才开下一轮", async () => {
    const fake = collectedForever([]);
    render(<Harness />);
    const status = await screen.findByText("已检查前 4 页，暂未找到更多未收");
    expect(browseCalls(fake)).toBe(4);
    const wall = document.querySelector<HTMLElement>(".pw-wall");
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        if (wall) {
          wall.scrollTop = 100_000;
          fireEvent.scroll(wall);
        }
        await new Promise((r) => setTimeout(r, 10));
      });
    }
    expect(browseCalls(fake)).toBe(4);
    fireEvent.click(within(status.parentElement as HTMLElement).getByRole("button", { name: "继续加载" }));
    await screen.findByText("已检查前 8 页，暂未找到更多未收");
    expect(browseCalls(fake)).toBe(8);
  });

  it("关着时不筛也不受预算管", async () => {
    const fake = collectedForever([]);
    render(<Harness on={false} />);
    await screen.findByRole("option", { name: "作品11，画师" });
    await waitFor(() => expect(browseCalls(fake)).toBeGreaterThan(4));
    expect(screen.queryByText(/已检查前/)).toBeNull();
  });
});

describe("订阅页上的“仅看未收”", () => {
  it("开关在我的收藏胶囊里；这一轮收齐的作品留在墙上只换角标，再拨一次开关才拿下", async () => {
    setup({ libraryId: "L", folderId: "F" });
    db.stored = [{ workId: "5", libraryId: "L", pages: [0] }];
    const bookmarks = (args: { feed: unknown }) =>
      (args.feed as { kind: string }).kind === "bookmarks"
        ? { works: [twoPages("5"), work("6")], next: null }
        : { works: [], next: null };
    db.fake.on("subscription_browse", bookmarks as (args: Record<string, unknown>) => unknown);
    renderHome();
    await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: "我的收藏" }),
    );
    await screen.findByRole("option", { name: "作品6，画师" });
    fireEvent.click(screen.getByRole("button", { name: "仅看未收" }));
    await waitFor(() => expect(within(card("作品5，画师")).getByText("1/2")).toBeTruthy());
    const browsed = db.fake.calls("subscription_browse").length;

    fireEvent.click(screen.getByRole("button", { name: "收藏“作品5”" }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    await waitFor(() => expect(card("作品5，画师").querySelector(".pw-collected.is-all")).toBeTruthy());
    // 拨开关不换墙：已读的页不重读。
    fireEvent.click(screen.getByRole("button", { name: "仅看未收" }));
    fireEvent.click(screen.getByRole("button", { name: "仅看未收" }));
    expect(screen.queryByRole("option", { name: "作品5，画师" })).toBeNull();
    expect(screen.getByRole("option", { name: "作品6，画师" })).toBeTruthy();
    expect(db.fake.calls("subscription_browse")).toHaveLength(browsed);
  });
});
