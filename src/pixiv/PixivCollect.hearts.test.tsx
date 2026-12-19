import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { inspectWork } from "../test/pixiv";
import { card, db, prepare, renderHome, setup, work } from "./PixivCollect.fixtures";

// 勾形与心形（#736）：勾形只说收进了图库，心形只说 pixiv 收藏或收藏动作。四种组合下卡片与详情面板的状态、
// 按钮名称和点下去写的东西都分开。

beforeEach(prepare);
afterEach(cleanup);

/** 四种组合：作品1 未收未收藏，作品2 已收未收藏（自动订阅收的），作品3 未收已收藏，作品4 已收已收藏。 */
function quadrants() {
  // 没有记住的保存目标：走收图的动作会先问“收进哪里”，只写 pixiv 收藏的不会。
  setup(null);
  db.stored = [
    { workId: "2", libraryId: "L", pages: [0] },
    { workId: "4", libraryId: "L", pages: [0] },
  ];
  db.fake.on("subscription_browse", (args) =>
    args.feed.kind === "following"
      ? {
          works: [work("1"), work("2"), work("3", { bookmarked: true }), work("4", { bookmarked: true })],
          next: null,
        }
      : { works: [], next: null },
  );
  renderHome();
}

/** 已在 pixiv 收藏：右下角的实心心形是取消收藏的按钮（卡片的兄弟元素）。 */
const heartState = (name: string) => screen.queryByRole("button", { name: `取消 pixiv 收藏“${name.split("，")[0]}”` });
const checkState = (name: string) => within(card(name)).queryByRole("img", { name: "已收" });
/** 卡片右下角的心形按钮（卡片的兄弟元素）。 */
const heartButton = (title: string) =>
  screen.queryByRole("button", { name: `收藏“${title}”` }) ??
  screen.queryByRole("button", { name: `在 pixiv 收藏“${title}”` });

describe("卡片上的勾形与心形", () => {
  it("四种组合各自的状态与心形按钮", async () => {
    quadrants();
    await waitFor(() => expect(checkState("作品2，画师")).toBeTruthy());
    await waitFor(() => expect(checkState("作品4，画师")).toBeTruthy());

    // 未收未收藏：没有勾形和心形状态；心形按钮是“收藏”（写 pixiv 收藏并收进图库）。
    expect(checkState("作品1，画师")).toBeNull();
    expect(heartState("作品1，画师")).toBeNull();
    expect(heartButton("作品1")?.getAttribute("aria-label")).toBe("收藏“作品1”");

    // 已收未收藏：只有勾形；心形按钮只在 pixiv 收藏，不显示成已收藏。
    expect(heartState("作品2，画师")).toBeNull();
    expect(heartButton("作品2")?.getAttribute("aria-label")).toBe("在 pixiv 收藏“作品2”");

    // 未收已收藏：只有心形状态，没有心形按钮。
    expect(checkState("作品3，画师")).toBeNull();
    expect(heartState("作品3，画师")).toBeTruthy();
    expect(heartButton("作品3")).toBeNull();

    // 已收已收藏：勾形与心形都在，没有按钮。
    expect(heartState("作品4，画师")).toBeTruthy();
    expect(heartButton("作品4")).toBeNull();

    // 卡片上不再有“收藏”文字胶囊：心形按钮只有图标，名称在悬停提示与无障碍名称里。
    expect(heartButton("作品1")?.textContent).toBe("");
    expect(screen.queryByRole("button", { name: "收藏" })).toBeNull();
  });

  it("已收未收藏的心形只写 pixiv 收藏：不收图，也不问收进哪里", async () => {
    quadrants();
    await waitFor(() => expect(heartButton("作品2")?.getAttribute("aria-label")).toBe("在 pixiv 收藏“作品2”"));
    fireEvent.click(heartButton("作品2") as HTMLElement);
    await waitFor(() => expect(heartState("作品2，画师")).toBeTruthy());
    expect(db.fake.calls("subscription_set_bookmark")[0].args).toEqual({ illustId: "2", on: true, private: false });
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    // 收藏好了，心形成了状态，按钮收起。
    expect(heartButton("作品2")).toBeNull();
  });

  it("未收未收藏的心形是“收藏”：先选收进哪里，再写 pixiv 收藏并收图", async () => {
    quadrants();
    fireEvent.click((await screen.findByRole("button", { name: "收藏“作品1”" })) as HTMLElement);
    expect(await screen.findByRole("dialog", { name: "收进哪里" })).toBeTruthy();
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
  });
});

describe("详情面板的按钮层级", () => {
  /** 面板里的实底按钮。 */
  const primaries = (panel: HTMLElement) => [...panel.querySelectorAll(".k-btn.is-primary")].map((b) => b.textContent);

  it("四种组合下至多一个实底主按钮，在 pixiv 打开是安静的图标链接", async () => {
    quadrants();
    await waitFor(() => expect(checkState("作品2，画师")).toBeTruthy());
    const panel = await inspectWork("作品1，画师");
    expect(primaries(panel)).toEqual(["收藏"]);
    const open = within(panel).getByRole("link", { name: "在 pixiv 打开" });
    expect(open.className).toBe("k-icon-btn");
    expect(open.textContent).toBe("");

    fireEvent.click(card("作品2，画师"));
    await waitFor(() => expect(within(panel).getByRole("heading", { name: "作品2" })).toBeTruthy());
    expect(primaries(panel)).toEqual(["在 pixiv 收藏"]);
    expect(within(panel).getByRole("button", { name: "在 pixiv 收藏" }).closest("div")).toBe(
      within(panel).getByText("未收藏").closest("div"),
    );
    expect(within(panel).getByText("未收藏")).toBeTruthy();

    fireEvent.click(card("作品3，画师"));
    await waitFor(() => expect(within(panel).getByRole("heading", { name: "作品3" })).toBeTruthy());
    expect(primaries(panel)).toEqual(["收进图库"]);
    expect(within(panel).getByRole("button", { name: "收进图库" }).closest("div")).toBe(
      within(panel).getByText("图库").closest("div"),
    );
    expect(within(panel).getByText("已收藏")).toBeTruthy();

    fireEvent.click(card("作品4，画师"));
    await waitFor(() => expect(within(panel).getByRole("heading", { name: "作品4" })).toBeTruthy());
    expect(primaries(panel)).toEqual([]);
    expect(within(panel).getByRole("link", { name: "在 pixiv 打开" })).toBeTruthy();
  });

  it("面板里已收未收藏的“在 pixiv 收藏”不收图，也不问收进哪里", async () => {
    quadrants();
    await waitFor(() => expect(checkState("作品2，画师")).toBeTruthy());
    const panel = await inspectWork("作品2，画师");
    fireEvent.click(within(panel).getByRole("button", { name: "在 pixiv 收藏" }));
    await waitFor(() => expect(within(panel).getByText("已收藏")).toBeTruthy());
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(1);
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
