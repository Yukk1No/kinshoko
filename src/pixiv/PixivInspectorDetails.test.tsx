// 订阅作品的详情：沿用图库标本卡整体排法（名字与尺寸 → 标签 → 共用浅暖沙托盘 → 纸面组合按钮），保留全部订阅操作语义。
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PixivWork } from "../bindings/PixivWork";
import { TipProvider } from "../ui/Tip";
import { work } from "./PixivHome.fixtures";
import { ManyDetails, PageDetails, WorkDetails } from "./PixivInspectorDetails";
import type { Collecting } from "./useCollect";
import { type Feedback, FeedbackContext } from "./useFeedback";
import type { WorkReceipt } from "./workState";

afterEach(cleanup);

const paged = (count: number, extra: Partial<PixivWork> = {}) => {
  const base = work("7", extra);
  const pages = Array.from({ length: count }, (_, i) => ({ ...base.pages[0], sourcePage: i }));
  return { ...base, pageCount: count, pages };
};
const receipt = (pages: number[], missing: number[]): WorkReceipt => ({
  pages: new Set(pages),
  missing,
  unverified: false,
  names: ["参考库"],
  removed: 0,
});

function show(
  view: (collecting: Collecting, feedback: Feedback) => ReactNode,
  {
    held,
    expired = false,
    bookmarkPending = false,
    followed = false,
  }: { held?: WorkReceipt; expired?: boolean; bookmarkPending?: boolean; followed?: boolean } = {},
) {
  const collecting = {
    collected: new Map(held ? [["7", held]] : []),
    busy: new Set(),
    batching: false,
    lookup: { unreadable: new Set() },
    collect: vi.fn(),
    collectMany: vi.fn(),
  } as unknown as Collecting;
  const feedback = {
    expired,
    bookmarked: (w: PixivWork) => w.bookmarked,
    bookmarkPending: () => bookmarkPending,
    followed: () => followed,
    followPending: () => expired,
    setFollow: vi.fn(),
    unbookmark: vi.fn(),
  } as unknown as Feedback;
  const { container } = render(
    <TipProvider>
      <FeedbackContext value={feedback}>{view(collecting, feedback)}</FeedbackContext>
    </TipProvider>,
  );
  return { panel: container, collecting, feedback };
}
const buttons = (root: Element | null) =>
  within(root as HTMLElement)
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);

describe("订阅作品的详情", () => {
  it("沿用主图库标本卡顺序：名字与尺寸在前、标签居中、浅暖沙托盘在后，组合按钮落在托盘外", () => {
    const onArtist = vi.fn();
    const { panel, collecting, feedback } = show((c) => (
      <WorkDetails work={paged(5)} collecting={c} onArtist={onArtist} />
    ));
    const name = panel.querySelector<HTMLElement>(".insp-name")!;
    const size = panel.querySelector<HTMLElement>(".insp-size")!;
    const tags = panel.querySelector<HTMLElement>(".tag-panel")!;
    const tray = panel.querySelector<HTMLElement>("dl.insp-facts.is-tray")!;
    const both = within(panel).getByRole("button", { name: "在 pixiv 收藏并收图" });

    expect(within(name).getByRole("heading", { name: "作品7" })).toBeTruthy();
    expect(within(name).getByRole("link", { name: "在 pixiv 打开" })).toBeTruthy();
    expect(within(name).getByRole("button", { name: "更多操作" })).toBeTruthy();
    expect(size.querySelector(".insp-dims")?.textContent).toBe("1000 × 1400");
    expect(size.querySelector(".insp-ratio")?.textContent).toBe("3:4");
    expect(within(size).getByText("5 页")).toBeTruthy();
    expect(panel.querySelector("details")).toBeNull();
    expect(tags.querySelector(":scope > h4")?.className).toBe("sr-only");
    expect(tags.querySelector("ul")?.className).toBe("tag-list k-tag-chips");

    // 顺序与主图库一致：名字 → 尺寸 → 标签 → 浅暖沙托盘 → 组合按钮；托盘内不塞 .k-btn。
    expect(size.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tags.compareDocumentPosition(tray) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tray.compareDocumentPosition(both) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tray.contains(both)).toBe(false);
    expect(tray.querySelector(".k-btn")).toBeNull();
    // 托盘行尾动作按钮与主图库事实托盘一样是 24 px 轻图标（.is-sm）。
    for (const btn of tray.querySelectorAll("button.k-icon-btn")) expect(btn.classList.contains("is-sm")).toBe(true);
    // 墨紫实底留给 Dock 与查看器，同一屏不出现两个。
    expect(panel.querySelector(".is-primary")).toBeNull();

    // 画师跳转、关注、收藏、收图、组合动作均正常触发。
    fireEvent.click(within(name).getByRole("button", { name: "画师" }));
    expect(onArtist).toHaveBeenCalledTimes(1);
    fireEvent.click(within(name).getByRole("button", { name: "关注" }));
    expect(feedback.setFollow).toHaveBeenCalledWith(expect.objectContaining({ userId: "1" }), true);
    fireEvent.click(within(tray).getByRole("button", { name: "在 pixiv 收藏" }));
    expect(collecting.collect).toHaveBeenCalledWith(expect.objectContaining({ id: "7" }), { bookmark: "only" });
    fireEvent.click(within(tray).getByRole("button", { name: "收进图库" }));
    expect(collecting.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ missing: false }),
    );
    fireEvent.click(both);
    expect(collecting.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ bookmark: true }),
    );
  });

  it("已收藏、已关注时点击对应按钮触发取消收藏与取消关注，双击不重复触发", () => {
    const { panel, feedback } = show(
      (c) => <WorkDetails work={work("7", { bookmarked: true })} collecting={c} />,
      { followed: true },
    );
    const heart = within(panel).getByRole("button", { name: "取消 pixiv 收藏" });
    fireEvent.click(heart, { detail: 2 });
    expect(feedback.unbookmark).not.toHaveBeenCalled();
    fireEvent.click(heart, { detail: 1 });
    expect(feedback.unbookmark).toHaveBeenCalledTimes(1);
    fireEvent.click(within(panel).getByRole("button", { name: "已关注" }));
    expect(feedback.setFollow).toHaveBeenCalledWith(expect.objectContaining({ userId: "1" }), false);
  });

  it("收了几页时，进度和所在图库写在共用托盘的图库一行里，点补收只补缺页", () => {
    const { panel, collecting } = show((c) => <WorkDetails work={paged(3)} collecting={c} />, {
      held: receipt([0], [1, 2]),
    });
    const [, library] = panel.querySelectorAll<HTMLElement>("dl.insp-facts.is-tray dd");
    const status = within(library).getByRole("status");
    expect(within(status).getByText("已收 1 / 3 页")).toBeTruthy();
    expect(within(status).getByLabelText("所在图库").textContent).toBe("「参考库」");
    const add = within(library).getByRole("button", { name: "补收其余 2 页" });
    expect(add.textContent).toBe("");
    fireEvent.click(add);
    expect(collecting.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ missing: true }),
    );
  });

  it("登录过期时 pixiv 一行写明，心形不出现，仍能只收进图库", () => {
    const { panel } = show((c) => <WorkDetails work={work("7")} collecting={c} />, { expired: true });
    expect(within(panel).getByText("pixiv 登录已失效")).toBeTruthy();
    expect(buttons(panel.querySelector(".pw-insp-task"))).toEqual(["收进图库"]);
  });

  it("选中托盘里的一页：第几页写在尺寸行；pixiv 只给第一页的尺寸，别的页不借用，点收图只收该页", () => {
    const at = (page: number) => show((c) => <PageDetails work={paged(3)} pages={[page]} collecting={c} />);
    const first = at(0);
    const second = at(1);
    expect(first.panel.querySelector(".insp-size")!.textContent).toBe("1000 × 14003:4第 1 页，共 3 页");
    expect(second.panel.querySelector(".insp-size")!.textContent).toBe("第 2 页，共 3 页");
    fireEvent.click(within(second.panel).getByRole("button", { name: "只收这一页" }));
    expect(second.collecting.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ pages: [1] }),
    );
  });

  it("选中几页时标题写页数，下面写是哪件作品，不列这件作品的标签", () => {
    const { panel } = show((c) => <PageDetails work={paged(3)} pages={[0, 2]} collecting={c} />);
    const name = within(panel.querySelector<HTMLElement>(".insp-name")!);
    expect(name.getByRole("heading", { name: "已选 2 页" })).toBeTruthy();
    expect(name.getByText("作品7")).toBeTruthy();
    expect(panel.querySelector(".tag-panel")).toBeNull();
  });

  it("选了几件：不套事实托盘，直接放主动作与次要行，三个批量按钮各自触发对应动作", () => {
    const { panel, collecting } = show((c) => <ManyDetails works={[work("7"), work("8")]} collecting={c} />);
    expect(screen.getByRole("heading", { name: "已选 2 件" }).closest(".insp-name")).toBeTruthy();
    expect(panel.querySelector("dl.is-tray")).toBeNull();
    expect(buttons(panel.querySelector(".pw-insp-task"))).toEqual(["收藏 + 收图", "收进图库", "收到别处…"]);
    expect(panel.querySelector(".is-primary")).toBeNull();

    fireEvent.click(within(panel).getByRole("button", { name: "收藏 + 收图" }));
    expect(collecting.collectMany).toHaveBeenCalledWith(expect.any(Array), "favorite");
    fireEvent.click(within(panel).getByRole("button", { name: "收进图库" }));
    expect(collecting.collectMany).toHaveBeenCalledWith(expect.any(Array), "collect");
    fireEvent.click(within(panel).getByRole("button", { name: "收到别处…" }));
    expect(collecting.collectMany).toHaveBeenCalledWith(expect.any(Array), "collect", { choose: true });
  });

  it("选中托盘页正在写 pixiv 收藏时，任务区标为忙碌", () => {
    const { panel } = show((c) => <PageDetails work={paged(3)} pages={[1]} collecting={c} />, {
      bookmarkPending: true,
    });
    expect(panel.querySelector(".pw-insp-task")?.getAttribute("aria-busy")).toBe("true");
  });
});
