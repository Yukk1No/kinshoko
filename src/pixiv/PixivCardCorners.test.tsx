import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PixivWork } from "../bindings/PixivWork";
import type { SaveDestination } from "../bindings/SaveDestination";
import { SaveDestinationProvider } from "../library/SaveDestination";
import { tipText } from "../test/tip";
import { ToastProvider } from "../ui/Toast";
import { card, db, prepare, setup, work } from "./PixivCollect.fixtures";
import { PixivHome } from "./PixivHome";
import { PixivWall } from "./PixivWall";
import { workReceipt } from "./workState";

vi.mock("./imageSize", () => ({ loadImageSize: async () => ({ width: 800, height: 600 }) }));

// 卡片角上的东西（#955）：左下的图库标记说收没收、收了几页；已收藏的实心心形点了就取消收藏，带“撤销”；已收藏还没收齐时
// 心形左边是收图箭头；托盘里没收的页右下角是“只收这一页”。
// 角上的按钮在卡片后面的标记层里，不进 Tab 顺序。

beforeEach(prepare);
afterEach(cleanup);

const pages = (id: string, count: number) =>
  Array.from({ length: count }, (_, p) => ({ ...work(id).pages[0], sourcePage: p }));

/** 作品5 已收藏、两页里收了第 1 页；作品6 已收藏、一页没收；作品7 已收藏、收齐了；作品8 没收藏、没收。 */
function corners(destination: SaveDestination | null = { libraryId: "L", folderId: null }) {
  setup(destination);
  db.stored = [
    { workId: "5", libraryId: "L", pages: [0] },
    { workId: "7", libraryId: "L", pages: [0] },
  ];
  const works: PixivWork[] = [
    work("5", { bookmarked: true, pages: pages("5", 2) }),
    work("6", { bookmarked: true }),
    work("7", { bookmarked: true }),
    work("8"),
  ];
  db.fake.on("subscription_browse", (args) =>
    args.feed.kind === "following" ? { works, next: null } : { works: [], next: null },
  );
  render(
    <ToastProvider>
      <SaveDestinationProvider safe={false}>
        <PixivHome safe={false} />
      </SaveDestinationProvider>
    </ToastProvider>,
  );
}

const ready = async () => {
  await waitFor(() => expect(within(card("作品7，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
  await waitFor(() => expect(db.fake.calls("workspace_directories").length).toBeGreaterThan(0));
  await new Promise((r) => setTimeout(r, 0));
};

describe("卡片角上的角标与按钮", () => {
  it("封面列整件图库，托盘按原作页码列图库，互换所属图库后更新角标", async () => {
    const all = pages("55", 4);
    const item = work("55", { pages: [all[0], all[3]], pageCount: 4, pagesComplete: false });
    const sections = [{ key: "artist", works: [item] }];
    const wall = (swap: boolean) => {
      const receipt = workReceipt({
        workId: item.id,
        libraries: [
          { libraryId: "A", name: "人物库", pages: [swap ? 3 : 0] },
          { libraryId: "B", name: "场景库", pages: [swap ? 0 : 3] },
          { libraryId: "C", name: null, pages: [3] },
        ],
        coverage: { kind: "known", missing: [1, 2] },
      });
      return <PixivWall safe={false} sections={sections} collected={new Map([[item.id, receipt!]])} />;
    };
    const view = render(wall(false));
    expect(await tipText(screen.getByText("2/4").parentElement!)).toBe(
      "已收进「人物库」「场景库」，另有 1 个已移除的图库",
    );
    fireEvent.click(screen.getByRole("button", { name: "2 页" }));
    await screen.findByRole("option", { name: "作品55，第 4 页" });
    const badge = (page: number) => within(card(`作品55，第 ${page} 页`)).getByRole("img", { name: "已收" });
    expect(await tipText(badge(1))).toBe("已收进「人物库」");
    expect(await tipText(badge(4))).toBe("已收进「场景库」，另有 1 个已移除的图库");
    view.rerender(wall(true));
    expect(await tipText(badge(1))).toBe("已收进「场景库」");
  });

  it("收齐的只有图库图标，收了几页写“已收页/总页”；角上的按钮在卡片外面的标记层里，不进 Tab 顺序", async () => {
    corners();
    await ready();
    expect(within(card("作品7，画师")).getByRole("img", { name: "已收" }).textContent).toBe("");
    expect(within(card("作品5，画师")).getByText("1/2")).toBeTruthy();
    expect(within(card("作品6，画师")).queryByRole("img", { name: "已收" })).toBeNull();
    const buttons = [
      screen.getByRole("button", { name: "补收“作品5”其余 1 页" }),
      screen.getByRole("button", { name: "收进图库“作品6”" }),
      screen.getByRole("button", { name: "取消 pixiv 收藏“作品5”" }),
      screen.getByRole("button", { name: "在 pixiv 收藏并收图“作品8”" }),
    ];
    for (const button of buttons) {
      expect(button.getAttribute("tabindex")).toBe("-1");
      expect(button.closest('[role="option"]')).toBeNull();
      expect(button.closest(".k-marks")?.parentElement?.classList.contains("pw-canvas")).toBe(true);
    }
    // 收齐了的没有收图箭头。
    expect(screen.queryByRole("button", { name: /“作品7”/, hidden: false })?.getAttribute("aria-label")).toBe(
      "取消 pixiv 收藏“作品7”",
    );
  });

  it("收图箭头只补收没收的页，收齐后箭头收起、标记只剩图库图标", async () => {
    corners();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "补收“作品5”其余 1 页" }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    expect(db.fake.calls("subscription_collect")[0].args.selection).toEqual({ kind: "missing" });
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);
    await waitFor(() => expect(within(card("作品5，画师")).getByRole("img", { name: "已收" })).toBeTruthy());
    expect(screen.queryByRole("button", { name: /^补收“作品5”/ })).toBeNull();
  });

  it("点实心心形直接取消 pixiv 收藏，不动图库；不知道原可见性时撤销为非公开并说明", async () => {
    corners();
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "取消 pixiv 收藏“作品7”" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByText("已取消 pixiv 收藏");
    expect(db.fake.calls("subscription_set_bookmark")[0].args).toEqual({ illustId: "7", on: false, private: false });
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(within(card("作品7，画师")).getByRole("img", { name: "已收" })).toBeTruthy();
    // 取消以后心形回到悬停才出现的“在 pixiv 收藏”。
    expect(screen.getByRole("button", { name: "在 pixiv 收藏“作品7”" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2));
    expect(db.fake.calls("subscription_set_bookmark")[1].args).toEqual({ illustId: "7", on: true, private: true });
    await screen.findByText("已在 pixiv 非公开收藏");
    await screen.findByRole("button", { name: "取消 pixiv 收藏“作品7”" });
  });

  it("在我的收藏 › 非公开里取消收藏后“撤销”，仍收成非公开", async () => {
    corners();
    db.fake.on("subscription_browse", (args) => {
      const feed = args.feed;
      return feed.kind === "bookmarks" && feed.private
        ? { works: [work("9", { bookmarked: true })], next: null }
        : { works: [], next: null };
    });
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "订阅去处" })).getByRole("button", { name: "我的收藏" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "非公开" }));
    fireEvent.click(await screen.findByRole("button", { name: "取消 pixiv 收藏“作品9”" }));
    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
    await waitFor(() => expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(2));
    expect(db.fake.calls("subscription_set_bookmark").map((c) => c.args)).toEqual([
      { illustId: "9", on: false, private: false },
      { illustId: "9", on: true, private: true },
    ]);
  });

  it("预览图加载失败时显示占位回退，保留卡片选中、焦点与角标", async () => {
    corners();
    await ready();
    const target = card("作品7，画师");
    const img = target.querySelector<HTMLImageElement>("img")!;
    expect(document.querySelector(".pw-card-error")).toBeNull();

    fireEvent.error(img);
    expect(target.querySelector(".pw-card-error")?.textContent).toBe("无法显示图片");
    expect(document.querySelectorAll(".pw-card-error")).toHaveLength(1);
    // 卡片的名称是作品与画师，读不出来写在读屏的补充说明里。
    expect(target.getAttribute("aria-description")).toBe("无法显示图片");
    fireEvent.load(img);
    expect(target.querySelector(".pw-card-error")).toBeNull();
    expect(target.hasAttribute("aria-description")).toBe(false);
    fireEvent.error(img);

    // 卡片仍可选中、获焦，左下的图库标记与右下的心形按钮不变。
    fireEvent.click(target);
    expect(target.getAttribute("aria-selected")).toBe("true");
    expect(within(target).getByRole("img", { name: "已收" })).toBeTruthy();
    const heart = screen.getByRole("button", { name: "取消 pixiv 收藏“作品7”" });
    expect(heart.closest(".k-marks")?.previousElementSibling).toBe(target);
  });

  it("多选时画布带 data-multi，角上的按钮由样式藏起；选一件时不带", async () => {
    corners();
    await ready();
    const canvas = document.querySelector(".pw-canvas") as HTMLElement;
    fireEvent.click(card("作品5，画师"));
    expect(canvas.hasAttribute("data-multi")).toBe(false);
    fireEvent.click(card("作品8，画师"), { ctrlKey: true });
    expect(canvas.hasAttribute("data-multi")).toBe(true);
  });

  it("右上的勾只管选中：点它增减选择、不打开图，收没收都写“选择”", async () => {
    corners();
    await ready();
    const check = (id: string) => screen.getByRole("checkbox", { name: `选择“作品${id}”` });
    expect(check("7").getAttribute("aria-checked")).toBe("false");
    expect(check("7").tabIndex).toBe(-1);
    fireEvent.click(check("7"));
    expect(document.activeElement).toBe(card("作品7，画师"));
    fireEvent.click(check("8"));
    expect(card("作品7，画师").getAttribute("aria-selected")).toBe("true");
    expect(card("作品8，画师").getAttribute("aria-selected")).toBe("true");
    expect(check("7").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(check("7"));
    expect(card("作品7，画师").getAttribute("aria-selected")).toBe("false");
    expect(card("作品8，画师").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(card("作品8，画师"));
    for (const keys of [{ key: "Delete" }, { key: "p" }, { key: "c", ctrlKey: true }]) {
      fireEvent.keyDown(document.activeElement!, keys);
    }
    expect(db.fake.calls("subscription_collect")).toHaveLength(0);
    expect(db.fake.calls("subscription_set_bookmark")).toHaveLength(0);

    fireEvent.keyDown(document.activeElement!, { key: "i" });
    const panel = await screen.findByRole("complementary", { name: "详情" });
    fireEvent.click(within(panel).getByRole("button", { name: "收进图库" }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(1));
    expect(db.fake.calls("subscription_collect")[0].args.work).toMatchObject({ id: "8" });
  });

  it("详情面板里多选有“收到别处…”：先选保存目标，已收齐的也再收一次", async () => {
    corners();
    await ready();
    fireEvent.click(card("作品7，画师"));
    fireEvent.click(card("作品8，画师"), { ctrlKey: true });
    fireEvent.pointerDown(document.body, { button: 2 });
    fireEvent.keyDown(document.body, { key: "i" });
    const panel = await screen.findByRole("complementary", { name: "详情" });
    fireEvent.click(within(panel).getByRole("button", { name: "收到别处…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "收进图库" }));
    await waitFor(() => expect(db.fake.calls("subscription_collect")).toHaveLength(2));
    expect(db.fake.calls("subscription_collect").map((c) => c.args.selection)).toEqual([
      { kind: "all", again: true },
      { kind: "all", again: true },
    ]);
  });
});
