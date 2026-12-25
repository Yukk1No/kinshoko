// 订阅作品的详情：名字、尺寸、标签沿用图库的共用排法；收藏、收图与两样一起做放在同一块里。
import { cleanup, render, screen, within } from "@testing-library/react";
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
  view: (collecting: Collecting) => ReactNode,
  {
    held,
    expired = false,
    bookmarkPending = false,
  }: { held?: WorkReceipt; expired?: boolean; bookmarkPending?: boolean } = {},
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
    followed: () => false,
    followPending: () => expired,
  } as unknown as Feedback;
  const { container } = render(
    <TipProvider>
      <FeedbackContext value={feedback}>{view(collecting)}</FeedbackContext>
    </TipProvider>,
  );
  return container;
}
const buttons = (root: Element | null) =>
  within(root as HTMLElement)
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);

describe("订阅作品的详情", () => {
  it("作品名在名字一栏，尺寸和图库一样直接写出，标签没有另起的标题", () => {
    const panel = show((collecting) => <WorkDetails work={paged(5)} collecting={collecting} onArtist={vi.fn()} />);
    const name = panel.querySelector<HTMLElement>(".insp-name")!;
    expect(within(name).getByRole("heading", { name: "作品7" })).toBeTruthy();
    expect(within(name).getByRole("button", { name: "画师" })).toBeTruthy();
    expect(within(name).getByRole("button", { name: "关注" })).toBeTruthy();
    expect(within(name).getByRole("link", { name: "在 pixiv 打开" })).toBeTruthy();
    expect(within(name).getByRole("button", { name: "更多操作" })).toBeTruthy();
    expect(panel.querySelector(".insp-size .insp-dims")?.textContent).toBe("1000 × 1400");
    expect(panel.querySelector(".insp-size .insp-ratio")?.textContent).toBe("3:4");
    expect(within(panel.querySelector<HTMLElement>(".insp-size")!).getByText("5 页")).toBeTruthy();
    expect(panel.querySelector("details")).toBeNull();
    // 标题只给读屏，标签和图库的只读标签同一个列表样式。
    expect(panel.querySelector(".tag-panel > h4")?.className).toBe("sr-only");
    expect(panel.querySelector(".tag-panel ul")?.className).toBe("tag-list k-tag-chips");
  });

  it("pixiv、图库两个去向和两样一起做在同一块里，次序固定", () => {
    const panel = show((collecting) => <WorkDetails work={work("7")} collecting={collecting} />);
    const task = panel.querySelector(".pw-insp-task");
    expect([...task!.querySelectorAll("dt")].map((node) => node.textContent)).toEqual(["pixiv", "图库"]);
    expect(buttons(task)).toEqual(["在 pixiv 收藏", "收进图库", "在 pixiv 收藏并收图"]);
    // 墨紫实底留给 Dock 与查看器，同一屏不出现两个。
    expect(panel.querySelector(".is-primary")).toBeNull();
  });

  it("收了几页时，进度和所在图库写在图库一行里，读屏读得到", () => {
    const panel = show((collecting) => <WorkDetails work={paged(3)} collecting={collecting} />, {
      held: receipt([0], [1, 2]),
    });
    const [, library] = panel.querySelectorAll<HTMLElement>(".pw-insp-task dd");
    const status = within(library).getByRole("status");
    expect(within(status).getByText("已收 1 / 3 页")).toBeTruthy();
    expect(within(status).getByLabelText("所在图库").textContent).toBe("「参考库」");
    expect(within(library).getByRole("button", { name: "补收其余 2 页" }).textContent).toBe("");
  });

  it("登录过期时 pixiv 一行写明，心形不出现，仍能只收进图库", () => {
    const panel = show((collecting) => <WorkDetails work={work("7")} collecting={collecting} />, { expired: true });
    expect(within(panel).getByText("pixiv 登录已失效")).toBeTruthy();
    expect(buttons(panel.querySelector(".pw-insp-task"))).toEqual(["收进图库"]);
  });

  it("选中托盘里的一页：第几页写在尺寸行；pixiv 只给第一页的尺寸，别的页不借用", () => {
    const at = (page: number) =>
      show((collecting) => <PageDetails work={paged(3)} pages={[page]} collecting={collecting} />).querySelector(
        ".insp-size",
      )!;
    expect(at(0).textContent).toBe("1000 × 14003:4第 1 页，共 3 页");
    expect(at(1).textContent).toBe("第 2 页，共 3 页");
  });

  it("选中几页时标题写页数，下面写是哪件作品，不列这件作品的标签", () => {
    const panel = show((collecting) => <PageDetails work={paged(3)} pages={[0, 2]} collecting={collecting} />);
    const name = within(panel.querySelector<HTMLElement>(".insp-name")!);
    expect(name.getByRole("heading", { name: "已选 2 页" })).toBeTruthy();
    expect(name.getByText("作品7")).toBeTruthy();
    expect(panel.querySelector(".tag-panel")).toBeNull();
  });

  it("选了几件：同一块里先是只收图和收到别处，最后是两样一起做", () => {
    const panel = show((collecting) => <ManyDetails works={[work("7"), work("8")]} collecting={collecting} />);
    expect(screen.getByRole("heading", { name: "已选 2 件" }).closest(".insp-name")).toBeTruthy();
    expect(buttons(panel.querySelector(".pw-insp-task"))).toEqual(["收进图库", "收到别处…", "收藏 + 收图"]);
    expect(panel.querySelector(".is-primary")).toBeNull();
  });

  it("选中托盘页正在写 pixiv 收藏时，任务托盘标为忙碌", () => {
    const panel = show((collecting) => <PageDetails work={paged(3)} pages={[1]} collecting={collecting} />, {
      bookmarkPending: true,
    });
    expect(panel.querySelector(".pw-insp-task")?.getAttribute("aria-busy")).toBe("true");
  });
});
