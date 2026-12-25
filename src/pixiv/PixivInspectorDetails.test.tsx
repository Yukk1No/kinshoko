// 订阅作品的详情：沿用主图库标本卡整体排法（名字与尺寸 → 标签 → 紧凑动作行 → 按需纯事实托盘），
// 动作与事实分离，去掉整宽重复按钮与两端对齐表格，保留一键双操作与两个独立动作。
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
    busy = false,
    unreadable = false,
    expired = false,
    bookmarkPending = false,
    followed = false,
  }: {
    held?: WorkReceipt;
    busy?: boolean;
    unreadable?: boolean;
    expired?: boolean;
    bookmarkPending?: boolean;
    followed?: boolean;
  } = {},
) {
  const collecting = {
    collected: new Map(held ? [["7", held]] : []),
    busy: new Set(busy ? ["7"] : []),
    batching: false,
    lookup: { unreadable: new Set(unreadable ? ["7"] : []) },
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
  const { container, rerender } = render(
    <TipProvider>
      <FeedbackContext value={feedback}>{view(collecting, feedback)}</FeedbackContext>
    </TipProvider>,
  );
  return {
    panel: container,
    collecting,
    feedback,
    rerender: (next: (c: Collecting, f: Feedback) => ReactNode, nextFeedback: Feedback = feedback) =>
      rerender(
        <TipProvider>
          <FeedbackContext value={nextFeedback}>{next(collecting, nextFeedback)}</FeedbackContext>
        </TipProvider>,
      ),
  };
}
const buttons = (root: Element | null) =>
  within(root as HTMLElement)
    .getAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);

describe("订阅作品的详情", () => {
  it("未收未藏：名字与尺寸在前、标签居中、紧凑动作行在后，无空事实托盘，三个动作各自触发且不串扰", () => {
    const onArtist = vi.fn();
    const { panel, collecting, feedback } = show((c) => (
      <WorkDetails work={paged(5)} collecting={c} onArtist={onArtist} />
    ));
    const name = panel.querySelector<HTMLElement>(".insp-name")!;
    const size = panel.querySelector<HTMLElement>(".insp-size")!;
    const tags = panel.querySelector<HTMLElement>(".tag-panel")!;
    const actions = panel.querySelector<HTMLElement>(".pw-insp-actions")!;
    const both = within(actions).getByRole("button", { name: "在 pixiv 收藏并收图" });
    const bookmarkOnly = within(actions).getByRole("button", { name: "在 pixiv 收藏" });
    const collectOnly = within(actions).getByRole("button", { name: "收进图库" });

    expect(within(name).getByRole("heading", { name: "作品7" })).toBeTruthy();
    expect(within(name).getByRole("link", { name: "在 pixiv 打开" })).toBeTruthy();
    expect(within(name).getByRole("button", { name: "更多操作" })).toBeTruthy();
    expect(size.querySelector(".insp-dims")?.textContent).toBe("1000 × 1400");
    expect(size.querySelector(".insp-ratio")?.textContent).toBe("3:4");
    expect(within(size).getByText("5 页")).toBeTruthy();
    expect(panel.querySelector("details")).toBeNull();
    expect(tags.querySelector(":scope > h4")?.className).toBe("sr-only");
    expect(tags.querySelector("ul")?.className).toBe("tag-list k-tag-chips");

    // 顺序与主图库一致，且未收未藏、无异常时不画空事实托盘。
    expect(size.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tags.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.querySelector("dl.insp-facts.is-tray")).toBeNull();
    // 墨紫实底留给 Dock 与查看器，同一屏不出现两个。
    expect(panel.querySelector(".is-primary")).toBeNull();
    // 动作行里依次是一键双操作与两个独立动作；组合按钮只留文字，不与右侧独立图标重复。
    expect(buttons(actions)).toEqual(["在 pixiv 收藏并收图", "在 pixiv 收藏", "收进图库"]);
    expect(both.querySelector("svg")).toBeNull();
    expect(bookmarkOnly.querySelector("svg")).toBeTruthy();
    expect(collectOnly.querySelector("svg")).toBeTruthy();
    expect(actions.querySelectorAll("svg")).toHaveLength(2);

    // 画师跳转、关注、一键双操作、只收藏、只收图均按原契约触发。
    fireEvent.click(within(name).getByRole("button", { name: "画师" }));
    expect(onArtist).toHaveBeenCalledTimes(1);
    fireEvent.click(within(name).getByRole("button", { name: "关注" }));
    expect(feedback.setFollow).toHaveBeenCalledWith(expect.objectContaining({ userId: "9" }), true);
    fireEvent.click(both);
    expect(collecting.collect).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ bookmark: true }),
    );
    fireEvent.click(bookmarkOnly);
    expect(collecting.collect).toHaveBeenLastCalledWith(expect.objectContaining({ id: "7" }), { bookmark: "only" });
    fireEvent.click(collectOnly);
    expect(collecting.collect).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ missing: false }),
    );
  });

  it("已收藏、未收图：主动作收进图库紧邻已收藏心形，无空托盘，双击不重复取消", () => {
    const { panel, collecting, feedback } = show(
      (c) => <WorkDetails work={work("7", { bookmarked: true })} collecting={c} />,
      { followed: true },
    );
    const actions = panel.querySelector<HTMLElement>(".pw-insp-actions")!;
    expect(panel.querySelector("dl.insp-facts.is-tray")).toBeNull();
    expect(buttons(actions)).toEqual(["收进图库", "取消 pixiv 收藏"]);

    const heart = within(actions).getByRole("button", { name: "取消 pixiv 收藏" });
    expect(heart.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(heart, { detail: 2 });
    expect(feedback.unbookmark).not.toHaveBeenCalled();
    fireEvent.click(heart, { detail: 1 });
    expect(feedback.unbookmark).toHaveBeenCalledTimes(1);

    fireEvent.click(within(actions).getByRole("button", { name: "收进图库" }));
    expect(collecting.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ missing: false }),
    );
    fireEvent.click(within(panel).getByRole("button", { name: "已关注" }));
    expect(feedback.setFollow).toHaveBeenCalledWith(expect.objectContaining({ userId: "9" }), false);
  });

  it("部分收图：动作行保留双操作与补收缺页，下方纯事实托盘只列进度和所在图库且不含按钮", () => {
    const { panel, collecting } = show((c) => <WorkDetails work={paged(3)} collecting={c} />, {
      held: receipt([0], [1, 2]),
    });
    const actions = panel.querySelector<HTMLElement>(".pw-insp-actions")!;
    const tray = panel.querySelector<HTMLElement>("dl.insp-facts.is-tray")!;

    expect(actions.compareDocumentPosition(tray) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tray.querySelector("button")).toBeNull();
    expect(within(tray).getByText("已收 1 / 3 页")).toBeTruthy();
    expect(within(tray).getByLabelText("所在图库").textContent).toBe("「参考库」");

    const add = within(actions).getByRole("button", { name: "补收其余 2 页" });
    fireEvent.click(add);
    expect(collecting.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ missing: true }),
    );
  });

  it("已收齐（未收藏与已收藏）：事实托盘展示已收与库名且不含按钮；已收齐并已收藏时无重复主按钮", () => {
    const unliked = show((c) => <WorkDetails work={work("7")} collecting={c} />, { held: receipt([0], []) });
    const unlikedActions = unliked.panel.querySelector<HTMLElement>(".pw-insp-actions")!;
    const onlyBookmarkBtn = within(unlikedActions).getByRole("button", { name: "在 pixiv 收藏" });
    expect(buttons(unlikedActions)).toEqual(["在 pixiv 收藏"]);
    expect(onlyBookmarkBtn.querySelector("svg")).toBeTruthy();
    const unlikedTray = unliked.panel.querySelector<HTMLElement>("dl.insp-facts.is-tray")!;
    expect(unlikedTray.querySelector("button")).toBeNull();
    expect(within(unlikedTray).getByText("已收")).toBeTruthy();
    expect(within(unlikedTray).getByText("「参考库」")).toBeTruthy();
    cleanup();

    const bothDone = show((c) => <WorkDetails work={work("7", { bookmarked: true })} collecting={c} />, {
      held: receipt([0], []),
    });
    const actions = bothDone.panel.querySelector<HTMLElement>(".pw-insp-actions")!;
    expect(buttons(actions)).toEqual(["取消 pixiv 收藏"]);
    const quiet = within(actions).getByRole("button", { name: "取消 pixiv 收藏" });
    expect(quiet.classList.contains("is-quiet")).toBe(true);
    expect(quiet.getAttribute("aria-pressed")).toBe("true");
    const doneTray = bothDone.panel.querySelector<HTMLElement>("dl.insp-facts.is-tray")!;
    expect(doneTray.querySelector("button")).toBeNull();
    expect(within(doneTray).getByText("「参考库」")).toBeTruthy();
  });

  it("忙碌时禁用对应动作并标为忙碌，恢复（失败回退）后可继续点击", () => {
    const busyView = show((c) => <WorkDetails work={work("7")} collecting={c} />, {
      busy: true,
      bookmarkPending: true,
    });
    expect(busyView.panel.querySelector(".pw-insp-task")?.getAttribute("aria-busy")).toBe("true");
    for (const btn of within(busyView.panel.querySelector<HTMLElement>(".pw-insp-actions")!).getAllByRole("button")) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }
    // 模拟写入失败恢复：busy/bookmarkPending 复位后按钮恢复可点。
    busyView.collecting.busy = new Set();
    busyView.rerender((c) => <WorkDetails work={work("7")} collecting={c} />, {
      ...busyView.feedback,
      bookmarkPending: () => false,
    });
    expect(busyView.panel.querySelector(".pw-insp-task")?.getAttribute("aria-busy")).toBe("false");
    const retryCollect = within(busyView.panel.querySelector<HTMLElement>(".pw-insp-actions")!).getByRole("button", {
      name: "收进图库",
    });
    expect((retryCollect as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(retryCollect);
    expect(busyView.collecting.collect).toHaveBeenCalledTimes(1);
  });

  it("登录过期、动图与读不到记录：异常事实归托盘，可用动作留在紧凑动作行", () => {
    const expired = show((c) => <WorkDetails work={work("7")} collecting={c} />, { expired: true });
    const expTray = expired.panel.querySelector<HTMLElement>("dl.insp-facts.is-tray")!;
    expect(within(expTray).getByText("pixiv 登录已失效")).toBeTruthy();
    expect(expTray.querySelector("button")).toBeNull();
    expect(buttons(expired.panel.querySelector(".pw-insp-actions"))).toEqual(["收进图库"]);
    cleanup();

    const anim = show((c) => <WorkDetails work={work("7", { kind: "animation" })} collecting={c} />);
    const animTray = anim.panel.querySelector<HTMLElement>("dl.insp-facts.is-tray")!;
    expect(within(animTray).getByText("动图不收进图库")).toBeTruthy();
    expect(buttons(anim.panel.querySelector(".pw-insp-actions"))).toEqual(["在 pixiv 收藏"]);
    cleanup();

    const unread = show((c) => <WorkDetails work={work("7")} collecting={c} />, { unreadable: true });
    const unreadTray = unread.panel.querySelector<HTMLElement>("dl.insp-facts.is-tray")!;
    expect(within(unreadTray).getByText("无法读取收图记录")).toBeTruthy();
    expect(buttons(unread.panel.querySelector(".pw-insp-actions"))).toEqual([
      "在 pixiv 收藏并收图",
      "在 pixiv 收藏",
      "收进图库",
    ]);
  });

  it("选中托盘里的一页：动作行区分只收这一页与 pixiv 整作收藏，第 2 页不借第 1 页尺寸", () => {
    const at = (page: number) => show((c) => <PageDetails work={paged(3)} pages={[page]} collecting={c} />);
    const first = at(0);
    const second = at(1);
    expect(first.panel.querySelector(".insp-size")!.textContent).toBe("1000 × 14003:4第 1 页，共 3 页");
    expect(second.panel.querySelector(".insp-size")!.textContent).toBe("第 2 页，共 3 页");
    expect(buttons(second.panel.querySelector(".pw-insp-actions"))).toEqual(["只收这一页", "整件作品，在 pixiv 收藏"]);
    expect(within(second.panel.querySelector<HTMLElement>(".pw-insp-actions")!).getByText("pixiv 整作")).toBeTruthy();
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

  it("选了几件：不套事实托盘，三个批量动作同处一行紧凑动作带并各自触发", () => {
    const { panel, collecting } = show((c) => <ManyDetails works={[work("7"), work("8")]} collecting={c} />);
    expect(screen.getByRole("heading", { name: "已选 2 件" }).closest(".insp-name")).toBeTruthy();
    expect(panel.querySelector("dl.is-tray")).toBeNull();
    const actions = panel.querySelector<HTMLElement>(".pw-insp-actions")!;
    expect(buttons(actions)).toEqual(["在 pixiv 收藏并收图", "收进图库", "收到别处…"]);
    expect(within(actions).getByRole("button", { name: "在 pixiv 收藏并收图" }).querySelector("svg")).toBeNull();
    expect(actions.querySelectorAll("svg")).toHaveLength(2);
    expect(panel.querySelector(".is-primary")).toBeNull();

    fireEvent.click(within(actions).getByRole("button", { name: "在 pixiv 收藏并收图" }));
    expect(collecting.collectMany).toHaveBeenCalledWith(expect.any(Array), "favorite");
    fireEvent.click(within(actions).getByRole("button", { name: "收进图库" }));
    expect(collecting.collectMany).toHaveBeenCalledWith(expect.any(Array), "collect");
    fireEvent.click(within(actions).getByRole("button", { name: "收到别处…" }));
    expect(collecting.collectMany).toHaveBeenCalledWith(expect.any(Array), "collect", { choose: true });
  });

  it("选中托盘页正在写 pixiv 收藏时，任务区标为忙碌", () => {
    const { panel } = show((c) => <PageDetails work={paged(3)} pages={[1]} collecting={c} />, {
      bookmarkPending: true,
    });
    expect(panel.querySelector(".pw-insp-task")?.getAttribute("aria-busy")).toBe("true");
  });
});
