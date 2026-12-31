import { HeldViews, useViewReady } from "./HeldViews";
import * as browse from "../ipc/pixivBrowse";
import { FeedbackContext, useFeedback } from "./useFeedback";
import { Profiler } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { PixivWork } from "../bindings/PixivWork";
import { PixivWall, type WallSection } from "./PixivWall";
import { resize } from "../test/platform";

function makeWork(i: number): PixivWork {
  const id = String(i);
  return {
    id,
    kind: "illustration",
    title: `作品${id}`,
    artist: { userId: "9", name: "画师" },
    tags: [{ name: "オリジナル" }],
    explicit: false,
    width: 1000,
    height: 1500,
    pageCount: 1,
    pagesComplete: true,
    pages: [
      {
        preview: `https://i.pximg.net/c/540x540_70/img-master/${id}_p0.jpg`,
        large: `https://i.pximg.net/c/600x1200_90/img-master/${id}_p0.jpg`,
        sourcePage: 0,
        original: `https://i.pximg.net/img-original/${id}_p0.png`,
      },
    ],
    postedAt: 0,
    bookmarked: false,
    followed: false,
    pageUrl: `https://www.pixiv.net/artworks/${id}`,
  };
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});

describe("PixivWall 滚动性能与边沿触发", () => {
  it("announces a final size only when the feed finishes, even if loading is paused", () => {
    const sections = [{ key: "rec", works: [makeWork(1), makeWork(2)] }];
    const status = { loading: false, done: false, failed: null, retry: vi.fn(), empty: false };
    const view = render(<PixivWall sections={sections} safe={false} status={status} />);
    const option = screen.getAllByRole("option")[1];
    expect(option.getAttribute("aria-posinset")).toBe("2");
    expect(option.getAttribute("aria-setsize")).toBe("-1");
    view.rerender(
      <PixivWall sections={sections} safe={false} status={{ ...status, done: true }} onNearEnd={vi.fn()} />,
    );
    expect(option.getAttribute("aria-setsize")).toBe("2");
  });

  it("列表缩短把滚动位置夹回顶部时同步挂载窗口", () => {
    const longSections: WallSection[] = [
      { key: "first", works: Array.from({ length: 24 }, (_, i) => makeWork(i + 1)) },
      { key: "second", works: Array.from({ length: 24 }, (_, i) => makeWork(i + 25)) },
    ];
    const shortSections: WallSection[] = [
      { key: "first", works: [makeWork(1), makeWork(2)] },
      { key: "second", works: [makeWork(25), makeWork(26)] },
    ];
    const view = render(<PixivWall sections={longSections} safe={false} />);
    const wall = document.querySelector<HTMLElement>(".pw-wall")!;
    const canvasHeight = parseFloat(document.querySelector<HTMLElement>(".pw-canvas")!.style.height);

    wall.scrollTop = Math.max(0, canvasHeight - 800);
    fireEvent.scroll(wall);
    expect(screen.queryByRole("option", { name: "作品1，画师" })).toBeNull();

    // 浏览器把画布改短时会先把 scrollTop 夹回去；这个变化不一定经过 scroll 事件。
    wall.scrollTop = 0;
    view.rerender(<PixivWall sections={shortSections} safe={false} />);

    expect(screen.getByRole("option", { name: "作品1，画师" })).toBeTruthy();
  });

  it("容器 resize 时按真实 scrollTop 同步挂载窗口", () => {
    const sections: WallSection[] = [{ key: "rec", works: Array.from({ length: 48 }, (_, i) => makeWork(i + 1)) }];
    render(<PixivWall sections={sections} safe={false} />);
    const wall = document.querySelector<HTMLElement>(".pw-wall")!;
    const canvasHeight = parseFloat(document.querySelector<HTMLElement>(".pw-canvas")!.style.height);

    wall.scrollTop = Math.max(0, canvasHeight - 800);
    fireEvent.scroll(wall);
    expect(screen.queryByRole("option", { name: "作品1，画师" })).toBeNull();

    // resize 也可能让浏览器先行 clamp；measure 必须读元素此刻的真实 scrollTop。
    wall.scrollTop = 0;
    act(() => resize(wall));

    expect(screen.getByRole("option", { name: "作品1，画师" })).toBeTruthy();
  });

  it("同一挂载窗口内滚动不重渲染，近底连续 1px 滚动只触发一次 onNearEnd", () => {
    const sections: WallSection[] = [{ key: "rec", works: Array.from({ length: 48 }, (_, i) => makeWork(i + 1)) }];
    const onNearEnd = vi.fn();
    let renders = 0;

    render(
      <Profiler
        id="pixiv-wall"
        onRender={() => {
          renders += 1;
        }}
      >
        <PixivWall sections={sections} safe={false} onNearEnd={onNearEnd} />
      </Profiler>,
    );

    const wall = document.querySelector<HTMLElement>(".pw-wall")!;
    expect(screen.getByRole("option", { name: "作品1，画师" })).toBeTruthy();
    const rendersAfterMount = renders;
    expect(onNearEnd).toHaveBeenCalledTimes(0);

    // 同一挂载窗口（初始 [-768, 1536)）内小幅连续滚动：零重渲染。
    for (const top of [10, 30, 60, 90, 120]) {
      wall.scrollTop = top;
      fireEvent.scroll(wall);
    }
    expect(renders).toBe(rendersAfterMount);

    // 滚到近底区域（总高度约 4200px，视口 800px，NEAR_END=1200 -> top >= 2200）并做 1px 步进滚动。
    const canvasHeight = parseFloat(document.querySelector<HTMLElement>(".pw-canvas")!.style.height);
    const nearBottom = Math.max(0, canvasHeight - 800 - 200);
    wall.scrollTop = nearBottom;
    fireEvent.scroll(wall);
    expect(renders).toBeGreaterThan(rendersAfterMount);
    expect(onNearEnd).toHaveBeenCalledTimes(1);

    for (let dx = 1; dx <= 5; dx++) {
      wall.scrollTop = nearBottom + dx;
      fireEvent.scroll(wall);
    }
    expect(onNearEnd).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("option", { name: "作品48，画师" })).toBeTruthy();
  });

  it("尾部追加一页作品时复用前缀 DOM 节点与几何坐标；单击选中不改变排布", () => {
    const first = Array.from({ length: 12 }, (_, i) => makeWork(i + 1));
    const view = render(<PixivWall sections={[{ key: "rec", works: first }]} safe={false} />);
    const prefixButton = screen.getByRole("option", { name: "作品1，画师" });
    const prefixCard = prefixButton.closest<HTMLElement>(".pw-card")!;
    const prefixStyle = { left: prefixCard.style.left, top: prefixCard.style.top };

    const appended = [...first, ...Array.from({ length: 12 }, (_, i) => makeWork(i + 13))];
    view.rerender(<PixivWall sections={[{ key: "rec", works: appended }]} safe={false} />);
    expect(screen.getByRole("option", { name: "作品1，画师" })).toBe(prefixButton);
    expect(prefixCard.style.left).toBe(prefixStyle.left);
    expect(prefixCard.style.top).toBe(prefixStyle.top);

    // 单击只选中（#733）：墙里不插入展开格，所有卡片位置不动，只有选中的那张重渲染。
    const before = [...document.querySelectorAll<HTMLElement>(".pw-card")].map((card) => card.style.cssText);
    const otherCard = screen.getByRole("option", { name: "作品3，画师" });
    fireEvent.click(screen.getByRole("option", { name: "作品2，画师" }));
    expect(document.querySelector(".pw-band")).toBeNull();
    expect([...document.querySelectorAll<HTMLElement>(".pw-card")].map((card) => card.style.cssText)).toEqual(before);
    expect(screen.getByRole("option", { name: "作品2，画师" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("option", { name: "作品3，画师" })).toBe(otherCard);
  });

  it("更新 onCollect 回调时复用未变化卡片的 DOM 节点并触发最新保存目标回调", () => {
    const sections: WallSection[] = [{ key: "rec", works: [makeWork(1)] }];
    const firstCollect = vi.fn();
    const secondCollect = vi.fn();

    const view = render(<PixivWall sections={sections} safe={false} onCollect={firstCollect} />);
    const cardNode = document.querySelector<HTMLElement>('.pw-card[data-work="1"]')!;
    const buttonBefore = screen.getByRole("button", { name: "在 pixiv 收藏并收图“作品1”" });

    view.rerender(<PixivWall sections={sections} safe={false} onCollect={secondCollect} />);
    expect(document.querySelector<HTMLElement>('.pw-card[data-work="1"]')).toBe(cardNode);
    expect(screen.getByRole("button", { name: "在 pixiv 收藏并收图“作品1”" })).toBe(buttonBefore);

    fireEvent.click(screen.getByRole("button", { name: "在 pixiv 收藏并收图“作品1”" }));
    expect(firstCollect).not.toHaveBeenCalled();
    expect(secondCollect).toHaveBeenCalledTimes(1);
    expect(secondCollect.mock.calls[0]?.[0]?.id).toBe("1");
  });
});

it("学习其他画师不重画作品，收藏只重画目标作品", async () => {
  const sections = [{ key: "rec", works: Array.from({ length: 10 }, (_, i) => makeWork(i)) }];
  let feedback: ReturnType<typeof useFeedback>;
  function Wall() {
    feedback = useFeedback();
    return (
      <FeedbackContext value={feedback}>
        <PixivWall sections={sections} safe={false} />
      </FeedbackContext>
    );
  }
  const src = vi.spyOn(browse, "pixivImageSrc");
  const write = vi.spyOn(browse, "subscriptionSetBookmark").mockResolvedValue(undefined);
  try {
    render(<Wall />);
    expect(src.mock.calls.length).toBeGreaterThan(1);
    src.mockClear();
    const unbookmark = feedback!.unbookmark;
    act(() => feedback.learn([["unrelated", true]]));
    expect(src).not.toHaveBeenCalled();
    await act(async () => {
      await feedback.setBookmark(sections[0].works[0], true);
    });
    expect(feedback!.unbookmark).toBe(unbookmark);
    expect(new Set(src.mock.calls.map(([url]) => url))).toEqual(new Set([sections[0].works[0].pages[0].preview]));
  } finally {
    src.mockRestore();
    write.mockRestore();
  }
});

it("三面墙保活时连续切十二次榜单，只渲染十二次新流", () => {
  const sections = [{ key: "page", works: Array.from({ length: 24 }, (_, i) => makeWork(i)) }];
  const renderWall = vi.fn();
  function Wall({ id }: { id: string }) {
    renderWall(id);
    useViewReady(true);
    return <PixivWall sections={sections} safe={false} />;
  }
  const page = (current: string) => (
    <HeldViews
      current={current}
      resetKey={false}
      views={[
        ...["following", "recommended", "index"].map((key) => ({ key, keep: true, node: <Wall id={key} /> })),
        { key: current, group: "ranking", node: <Wall id={current} /> },
      ]}
    />
  );
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const view = render(page("day"));
    renderWall.mockClear();
    const day = view.container.querySelector(".pw-view:not([data-away]) .pw-wall");
    const start = performance.now();
    for (let i = 0; i < 12; i++) {
      view.rerender(page(i % 2 ? "day" : "week"));
      act(() => vi.advanceTimersByTime(1000));
    }
    console.info("Tab sample", performance.now() - start, renderWall.mock.calls.length);
    expect(renderWall).toHaveBeenCalledTimes(12);
    expect(view.container.querySelector(".pw-view:not([data-away]) .pw-wall")).toBe(day);
    view.unmount();
  } finally {
    vi.useRealTimers();
  }
});
