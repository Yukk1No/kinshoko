// 订阅作品的详情：和主图库单图是同一套排版——名字、尺寸与一笔色卡、标签、来源 / 位置 / 分级的托盘、文件与详情。
// 收藏在来源一行，收图在位置一行，互不触发；不放“收藏 + 收图”组合按钮。
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PixivWork } from "../bindings/PixivWork";
import { pixelsOf, stubOffscreenImages } from "../test/offscreenImage";
import { TipProvider } from "../ui/Tip";
import { work } from "./PixivHome.fixtures";
import { ManyDetails, PageDetails, WorkDetails } from "./PixivInspectorDetails";
import type { Collecting } from "./useCollect";
import { type Feedback, FeedbackContext } from "./useFeedback";
import type { WorkReceipt } from "./workState";

const COLORS = pixelsOf([[56, 72, 106], 50], [[138, 107, 90], 30], [[196, 71, 58], 20]);
let images: ReturnType<typeof stubOffscreenImages>;
beforeEach(() => {
  mockConvertFileSrc("windows");
  images = stubOffscreenImages(COLORS);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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
    reading = false,
    expired = false,
    bookmarkPending = false,
    followed = false,
  }: {
    held?: WorkReceipt;
    busy?: boolean;
    unreadable?: boolean;
    /** 收图记录还没读到。 */
    reading?: boolean;
    expired?: boolean;
    bookmarkPending?: boolean;
    followed?: boolean;
  } = {},
) {
  const collecting = {
    collected: new Map(held ? [["7", held]] : []),
    busy: new Set(busy ? ["7"] : []),
    collectDisabled: expired,
    batchDisabled: expired,
    lookup: {
      resolved: new Set(unreadable || reading ? [] : ["7", "8"]),
      unreadable: new Set(unreadable ? ["7"] : []),
    },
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
    .queryAllByRole("button")
    .map((button) => button.getAttribute("aria-label") ?? button.textContent);
/** 事实托盘里的一行；和图库一样写“来源”“位置”“分级”。 */
const row = (panel: Element, label: string) => {
  const names = [...panel.querySelectorAll("dl.insp-facts.is-tray > dt")];
  return (names.find((dt) => dt.textContent === label)?.nextElementSibling ?? null) as HTMLElement | null;
};
const labels = (panel: Element) =>
  [...panel.querySelectorAll("dl.insp-facts.is-tray > dt")].map((dt) => dt.textContent);
const before = (a: Element, b: Element) =>
  expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

describe("订阅作品的详情：和主图库单图同一套排版", () => {
  it("单标签、未收未藏：标题、色卡、标签、来源、位置、分级、日期和文件信息都在", async () => {
    const onArtist = vi.fn();
    const one = work("7", {
      title: "skeb",
      tags: [{ name: "skeb" }],
      artist: { userId: "9", name: "画师もち" },
      postedAt: new Date(2026, 11, 18, 9, 30).getTime(),
    });
    const { panel, feedback } = show((c) => <WorkDetails work={one} collecting={c} onArtist={onArtist} />);
    const name = panel.querySelector<HTMLElement>(".insp-name")!;

    // 作者是标题，作品名在下一行；行尾是关注与更多操作。
    const title = name.querySelector<HTMLElement>(".insp-prop[data-namespace='artist'] .is-primary-tag.is-title")!;
    expect(title.textContent).toBe("画师もち");
    fireEvent.click(within(title).getByRole("button", { name: "画师もち" }));
    expect(onArtist).toHaveBeenCalledTimes(1);
    expect(within(name).getByRole("heading", { name: "skeb" }).classList.contains("k-title")).toBe(false);
    expect(buttons(name.querySelector(".insp-acts"))).toEqual(["关注", "更多操作"]);
    fireEvent.click(within(name).getByRole("button", { name: "关注" }));
    expect(feedback.setFollow).toHaveBeenCalledWith(expect.objectContaining({ userId: "9" }), true);

    // 尺寸和真实取色的一笔色卡：只读这一件作品的预览图，不碰原图。
    const look = panel.querySelector<HTMLElement>(".insp-look")!;
    expect(look.querySelector(".insp-dims")?.textContent).toBe("1000 × 1400");
    expect(images.asked).toHaveLength(1);
    expect(images.asked[0].src).toContain("540x540_70");
    await images.load(0);
    expect(within(look).getByRole("button", { name: "复制 #38486A" })).toBeTruthy();
    expect(within(look).getByRole("button", { name: "复制整组配色" })).toBeTruthy();

    const tags = panel.querySelector<HTMLElement>(".tag-panel")!;
    expect(within(tags).getAllByRole("listitem")).toHaveLength(1);

    // 托盘与图库同样三行。来源行尾是心形与浏览器，位置行尾是收图。
    const tray = panel.querySelector("dl.insp-facts.is-tray")!;
    expect(labels(panel)).toEqual(["来源", "位置", "分级"]);
    const source = row(panel, "来源")!;
    expect(within(source).getByText("pixiv 作品")).toBeTruthy();
    expect(buttons(source)).toEqual(["画师页", "在 pixiv 收藏"]);
    expect(within(source).getByRole("link", { name: "在 pixiv 打开" }).getAttribute("href")).toBe(one.pageUrl);
    fireEvent.click(within(source).getByRole("button", { name: "画师页" }));
    expect(onArtist).toHaveBeenCalledTimes(2);
    const place = row(panel, "位置")!;
    expect(within(place).getByText("未收")).toBeTruthy();
    expect(buttons(place)).toEqual(["收进图库"]);
    const rating = row(panel, "分级")!;
    expect(within(rating).getByText("全年龄")).toBeTruthy();
    expect(within(rating).queryByRole("combobox")).toBeNull();
    expect(rating.querySelector("time")?.textContent).toBe("2026-12-18");

    // 文件与详情收在纸底，写 pixiv 给的真实信息。
    const info = panel.querySelector<HTMLElement>(".insp-single > .insp-file-info")!;
    expect(info.querySelector(".insp-file-brief")?.textContent).toBe("7_p0.png");
    expect([...info.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["文件", "尺寸", "发布", "来源"]);
    expect(within(info).getByRole("link", { name: one.pageUrl, hidden: true })).toBeTruthy();

    before(name, look);
    before(look, tags);
    before(tags, tray);
    before(tray, info);
    // 图库才有的：备注、可改的分级、添加标签。这里没有，也不留空位。
    expect(panel.querySelector("textarea, input, .k-note")).toBeNull();
  });

  it("读不到预览图时没有色卡，其余照常", async () => {
    // 色卡按地址记住，这里换一个没读过的地址。
    const [page] = work("7").pages;
    const unread = { ...page!, preview: "https://i.pximg.net/c/540x540_70/img-master/unread_p0.jpg" };
    const { panel } = show((c) => <WorkDetails work={work("7", { id: "7", pages: [unread] })} collecting={c} />);
    await images.fail(0);
    expect(panel.querySelector(".insp-stroke")).toBeNull();
    expect(panel.querySelector(".insp-dims")?.textContent).toBe("1000 × 1400");
    expect(labels(panel)).toEqual(["来源", "位置", "分级"]);
  });

  it("R-18 写 R-18；在画师自己的页上没有画师页的去处", () => {
    const { panel } = show((c) => <WorkDetails work={work("7", { explicit: true })} collecting={c} />);
    expect(within(row(panel, "分级")!).getByText("R-18")).toBeTruthy();
    expect(within(row(panel, "分级")!).queryByText("全年龄")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "画师页" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: "画师" })).toBeNull();
  });

  it("心形只写 pixiv 收藏，收图只进图库，都能用键盘聚焦，没有组合按钮", () => {
    const { panel, collecting } = show((c) => <WorkDetails work={paged(5)} collecting={c} />);
    const heart = within(row(panel, "来源")!).getByRole("button", { name: "在 pixiv 收藏" });
    const collect = within(row(panel, "位置")!).getByRole("button", { name: "收进图库" });
    expect(within(panel).queryByRole("button", { name: /收藏并收图|收藏 \+ 收图/ })).toBeNull();
    expect(panel.querySelector(".is-primary")).toBeNull();
    expect(panel.querySelector(".insp-reading")?.textContent).toBe("5 页");
    for (const button of [heart, collect]) {
      expect(button.classList.contains("k-icon-btn")).toBe(true);
      button.focus();
      expect(document.activeElement).toBe(button);
    }
    fireEvent.click(heart);
    expect(collecting.collect).toHaveBeenLastCalledWith(expect.objectContaining({ id: "7" }), { bookmark: "only" });
    fireEvent.click(collect);
    expect(collecting.collect).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ missing: false }),
    );
    expect(collecting.collect).toHaveBeenCalledTimes(2);
    expect(collecting.collect).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ bookmark: true }));
  });

  it("已收藏：实心心形，双击不重复取消", () => {
    const { panel, feedback } = show((c) => <WorkDetails work={work("7", { bookmarked: true })} collecting={c} />, {
      followed: true,
    });
    const heart = within(row(panel, "来源")!).getByRole("button", { name: "取消 pixiv 收藏" });
    expect(heart.getAttribute("aria-pressed")).toBe("true");
    expect(heart.classList.contains("pw-heart-filled")).toBe(true);
    fireEvent.click(heart, { detail: 2 });
    expect(feedback.unbookmark).not.toHaveBeenCalled();
    fireEvent.click(heart, { detail: 1 });
    expect(feedback.unbookmark).toHaveBeenCalledTimes(1);
    fireEvent.click(within(panel).getByRole("button", { name: "已关注" }));
    expect(feedback.setFollow).toHaveBeenCalledWith(expect.objectContaining({ userId: "9" }), false);
  });

  it("收了几页：位置写进度和所在图库，行尾只补收缺的页", () => {
    const { panel, collecting } = show((c) => <WorkDetails work={paged(3)} collecting={c} />, {
      held: receipt([0], [1, 2]),
    });
    const place = row(panel, "位置")!;
    expect(within(place).getByText("已收 1 / 3 页")).toBeTruthy();
    expect(within(place).getByLabelText("所在图库").textContent).toBe("「参考库」");
    expect(within(place).queryByText("未收")).toBeNull();
    fireEvent.click(within(place).getByRole("button", { name: "补收其余 2 页" }));
    expect(collecting.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ missing: true }),
    );
  });

  it("收齐后位置写所在图库，收图按钮原处换成勾；心形不动", () => {
    const { panel } = show((c) => <WorkDetails work={work("7")} collecting={c} />, { held: receipt([0], []) });
    const place = row(panel, "位置")!;
    expect(within(place).getByLabelText("所在图库").textContent).toBe("「参考库」");
    expect(within(place).getByText("已收").closest(".insp-source-acts")).toBeTruthy();
    expect(buttons(place)).toEqual([]);
    expect(buttons(row(panel, "来源"))).toEqual(["在 pixiv 收藏"]);
  });

  it("收图记录还没读到时不说未收，读不到时写明；收图照样能点", () => {
    const reading = show((c) => <WorkDetails work={work("7")} collecting={c} />, { reading: true });
    expect(within(reading.panel).queryByText("未收")).toBeNull();
    expect(buttons(row(reading.panel, "位置"))).toEqual(["收进图库"]);
    cleanup();
    const unread = show((c) => <WorkDetails work={work("7")} collecting={c} />, { unreadable: true });
    expect(within(row(unread.panel, "位置")!).getByText("无法读取收图记录")).toBeTruthy();
    expect(within(unread.panel).queryByText("未收")).toBeNull();
    expect(buttons(row(unread.panel, "位置"))).toEqual(["收进图库"]);
  });

  it("登录过期写在来源一行并禁用位置一行的收图，动图写在位置一行而来源心形照旧", () => {
    const expired = show((c) => <WorkDetails work={work("7")} collecting={c} />, { expired: true });
    const source = row(expired.panel, "来源")!;
    expect(within(source).getByText("pixiv 登录已失效")).toBeTruthy();
    expect(buttons(source)).toEqual([]);
    const place = row(expired.panel, "位置")!;
    expect(buttons(place)).toEqual(["收进图库"]);
    const collectBtn = within(place).getByRole<HTMLButtonElement>("button", { name: "收进图库" });
    expect(collectBtn.disabled).toBe(true);
    expect(collectBtn.getAttribute("aria-busy")).toBe("false");
    cleanup();
    const anim = show((c) => <WorkDetails work={work("7", { kind: "animation" })} collecting={c} />);
    expect(within(row(anim.panel, "位置")!).getByText("动图不收进图库")).toBeTruthy();
    expect(buttons(row(anim.panel, "位置"))).toEqual([]);
    expect(buttons(row(anim.panel, "来源"))).toEqual(["在 pixiv 收藏"]);
  });

  it("写入时先不能点，失败恢复后能再点", () => {
    const busy = show((c) => <WorkDetails work={work("7")} collecting={c} />, { busy: true, bookmarkPending: true });
    const tray = () => busy.panel.querySelector<HTMLElement>("dl.insp-facts.is-tray")!;
    expect(tray().closest(".insp-single")?.getAttribute("aria-busy")).toBe("true");
    for (const button of within(tray()).getAllByRole("button")) expect(button).toHaveProperty("disabled", true);
    busy.collecting.busy = new Set();
    busy.rerender((c) => <WorkDetails work={work("7")} collecting={c} />, {
      ...busy.feedback,
      bookmarkPending: () => false,
    });
    expect(tray().closest(".insp-single")?.getAttribute("aria-busy")).toBe("false");
    const retry = within(row(busy.panel, "位置")!).getByRole("button", { name: "收进图库" });
    expect(retry).toHaveProperty("disabled", false);
    fireEvent.click(retry);
    expect(busy.collecting.collect).toHaveBeenCalledTimes(1);
  });

  it("只有正在做的那个动作转圈：收藏时收图不转，收图时心形不转，两个都先不能点", () => {
    const spinning = (root: Element) =>
      within(root.querySelector<HTMLElement>("dl.insp-facts.is-tray")!)
        .getAllByRole("button")
        .map((button) => {
          expect(button).toHaveProperty("disabled", true);
          expect(button.getAttribute("aria-busy")).toBe(String(button.querySelector(".k-spinner") !== null));
          return button.querySelector(".k-spinner") !== null;
        });
    // 只写 pixiv 收藏时，这件作品同样记在 busy 里（useCollect 的 run）。
    const views = [
      (c: Collecting) => <WorkDetails work={paged(3)} collecting={c} />,
      (c: Collecting) => <PageDetails work={paged(3)} pages={[1]} collecting={c} />,
    ];
    for (const view of views) {
      expect(spinning(show(view, { busy: true, bookmarkPending: true }).panel)).toEqual([true, false]);
      cleanup();
      expect(spinning(show(view, { busy: true }).panel)).toEqual([false, true]);
      cleanup();
    }
  });

  it("托盘里的一页：同一套排版，写这一页的进度；第 2 页不借第 1 页的尺寸和颜色", () => {
    const pages = Array.from({ length: 3 }, (_, i) => ({
      ...work("7").pages[0],
      sourcePage: i,
      preview: `https://i.pximg.net/c/540x540_70/img-master/7_p${i}.jpg`,
      original: `https://i.pximg.net/img-original/7_p${i}.png`,
    }));
    const { panel, collecting } = show(
      (c) => <PageDetails work={{ ...work("7"), pageCount: 3, pages }} pages={[1]} collecting={c} />,
      { held: receipt([0], [1, 2]) },
    );
    expect(panel.querySelector(".insp-size")!.textContent).toBe("第 2 页，共 3 页");
    expect(images.asked.map((image) => image.src.includes("7_p1.jpg"))).toEqual([true]);
    const place = row(panel, "位置")!;
    expect(within(place).getByText("本页未收")).toBeTruthy();
    expect(within(place).getByText("已收 1 / 3 页")).toBeTruthy();
    expect(buttons(row(panel, "来源"))).toEqual(["整件作品，在 pixiv 收藏"]);
    expect(panel.querySelector(".insp-file-brief")?.textContent).toBe("7_p1.png");
    const facts = [...panel.querySelectorAll(".insp-file-info dt")].map((dt) => dt.textContent);
    expect(facts).toEqual(["文件", "发布", "来源"]);
    fireEvent.click(within(place).getByRole("button", { name: "只收这一页" }));
    expect(collecting.collect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "7" }),
      expect.objectContaining({ pages: [1] }),
    );
  });

  it("选中几页：和图库选中几张一样并排放图，标题写页数，下面是画师与作品名", () => {
    const { panel } = show((c) => <PageDetails work={paged(3)} pages={[0, 2]} collecting={c} />);
    const name = panel.querySelector<HTMLElement>(".insp-name")!;
    expect(name.querySelectorAll(".insp-many .insp-strip img")).toHaveLength(2);
    expect(within(name).getByRole("heading", { name: "已选 2 页" }).classList.contains("insp-headline")).toBe(true);
    expect(within(name).getByText("作品7")).toBeTruthy();
    expect(panel.querySelector(".insp-look, .insp-file-info")).toBeNull();
    expect(images.asked).toHaveLength(0);
    expect(labels(panel)).toEqual(["来源", "位置", "分级"]);
  });

  it("选了几件：并排放图、共同的标签、位置与分级；只收进图库或收到别处", () => {
    const works = [work("7"), work("8", { explicit: true, tags: [{ name: "オリジナル" }, { name: "夜" }] })];
    const pagesByWork = new Map([["8", [0]]]);
    const { panel, collecting } = show((c) => <ManyDetails pagesByWork={pagesByWork} works={works} collecting={c} />, {
      held: receipt([0], []),
    });
    expect(screen.getByRole("heading", { name: "已选 2 件" }).closest(".insp-many")).toBeTruthy();
    expect(panel.querySelectorAll(".insp-strip img")).toHaveLength(2);
    // 只显示、不读像素：跨域读不了时小图照样在。
    expect(panel.querySelector(".insp-strip img[crossorigin]")).toBeNull();
    expect(within(panel).getByRole("list", { name: "每件都有" }).textContent).toBe("オリジナル");
    expect(labels(panel)).toEqual(["位置", "分级"]);
    const place = row(panel, "位置")!;
    expect(within(place).getByText("已收 1 / 2 件")).toBeTruthy();
    expect(row(panel, "分级")!.textContent).toBe("不一样");
    expect(within(panel).queryByRole("button", { name: /收藏并收图|收藏 \+ 收图/ })).toBeNull();
    expect(buttons(place)).toEqual(["收到别处…", "收进图库"]);
    fireEvent.click(within(place).getByRole("button", { name: "收进图库" }));
    expect(collecting.collectMany).toHaveBeenLastCalledWith(works, "collect", { pagesByWork });
    fireEvent.click(within(place).getByRole("button", { name: "收到别处…" }));
    expect(collecting.collectMany).toHaveBeenLastCalledWith(works, "collect", { pagesByWork, choose: true });
    expect(collecting.collectMany).not.toHaveBeenCalledWith(expect.anything(), "favorite");
  });
});
