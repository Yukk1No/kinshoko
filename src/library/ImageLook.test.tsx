// 画幅与一笔色卡：离屏取色、悬停读数、点击与键盘复制；钉住和加入参考组两个图标按钮什么时候出现。
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageDetail } from "../bindings/ImageDetail";
import { pixelsOf, stubOffscreenImages } from "../test/offscreenImage";
import { ratioName } from "../shell/InspectorSize";
import { COPIED_FOR, ImageActions, ImageLook } from "./ImageLook";
import { type InspectorActions, InspectorActionsContext } from "./inspectorActions";

const detail = (id: string, patch: Partial<ImageDetail> = {}): ImageDetail => ({
  id,
  originalName: `${id}.png`,
  width: 2480,
  height: 3508,
  folders: [],
  note: { manual: null, sources: [] },
  deletedAt: null,
  collectedAt: 0,
  sourceLinks: [],
  versions: { previous: null, newer: [] },
  taggingFailure: null,
  rating: { imageId: id, suggested: null, manual: null, effective: null },
  ...patch,
});

const FIVE = pixelsOf(
  [[56, 72, 106], 50],
  [[138, 107, 90], 20],
  [[196, 71, 58], 15],
  [[111, 154, 91], 10],
  [[16, 200, 220], 5],
);
const HEXES = ["#38486A", "#8A6B5A", "#C4473A", "#6F9A5B", "#10C8DC"];

let written: string[];
beforeEach(() => {
  mockConvertFileSrc("windows");
  written = [];
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: async (text: string) => void written.push(text) },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const card = () => screen.queryByRole("group", { name: "这张图的颜色" });
const reading = () => document.querySelector(".insp-reading")!.textContent;
const color = (i: number) => within(card()!).getAllByRole("button")[i];
const toasts = () => [...document.querySelectorAll(".k-toast")].map((toast) => toast.textContent);
const copyAll = () => screen.getByRole("button", { name: "复制整组配色" });
/** 打开一张图，等颜色读到。 */
async function look(id: string, pixels = FIVE) {
  const images = stubOffscreenImages(pixels);
  const view = render(<ImageLook libraryId="L1" detail={detail(id)} />);
  await images.load(0);
  return { images, view };
}

describe("一笔色卡", () => {
  it("五种颜色逐个悬停、聚焦都读得出自己的色值与占比，点一下复制它", async () => {
    const images = stubOffscreenImages(FIVE);
    render(<ImageLook libraryId="L1" detail={detail("five")} />);
    expect(document.querySelector(".insp-size")!.textContent).toBe("2480 × 35082:3");
    await images.load(0);
    const buttons = within(card()!).getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(HEXES.map((hex) => `复制 ${hex}`));
    for (const [i, button] of buttons.entries()) {
      const share = ["50%", "20%", "15%", "10%", "5%"][i];
      fireEvent.pointerEnter(button);
      expect(reading()).toBe(share + HEXES[i]);
      fireEvent.pointerLeave(button);
      expect(reading()).toBe("");
      fireEvent.focus(button);
      expect(reading()).toBe(share + HEXES[i]);
      fireEvent.blur(button);
      expect(reading()).toBe("");
    }
    for (const [i, button] of buttons.entries()) {
      fireEvent.click(button);
      expect(await screen.findByText(`已复制 ${HEXES[i]}`)).toBeTruthy();
      expect(reading()).toBe(`已复制${HEXES[i]}`);
    }
    expect(written).toEqual(HEXES);
  });

  it("纯黑、纯白复制的是原来的色值", async () => {
    const images = stubOffscreenImages(pixelsOf([[0, 0, 0], 60], [[255, 255, 255], 40]));
    render(<ImageLook libraryId="L1" detail={detail("mono")} />);
    await images.load(0);
    for (const button of within(card()!).getAllByRole("button")) fireEvent.click(button);
    expect(await screen.findByText("已复制 #FFFFFF")).toBeTruthy();
    expect(written).toEqual(["#000000", "#FFFFFF"]);
  });

  it("行尾一次复制整组", async () => {
    const images = stubOffscreenImages(FIVE);
    render(<ImageLook libraryId="L1" detail={detail("all")} />);
    expect(screen.queryByRole("button", { name: "复制整组配色" })).toBeNull();
    await images.load(0);
    fireEvent.click(screen.getByRole("button", { name: "复制整组配色" }));
    expect(await screen.findByText("已复制 5 个颜色")).toBeTruthy();
    expect(written).toEqual([HEXES.join(" ")]);
  });

  it("换图的这一帧就不带上一张的颜色，迟到的结果也不串；看过的图不重读", async () => {
    let pixels = FIVE;
    const images = stubOffscreenImages(() => pixels);
    const view = render(<ImageLook libraryId="L1" detail={detail("first")} />);
    await images.load(0);
    expect(within(card()!).getAllByRole("button")).toHaveLength(5);

    view.rerender(<ImageLook libraryId="L1" detail={detail("second")} />);
    expect(within(card()!).queryAllByRole("button")).toHaveLength(0);
    expect(card()!.getAttribute("aria-busy")).toBe("true");
    const late = images.asked[1].onload;
    view.rerender(<ImageLook libraryId="L1" detail={detail("third")} />);
    // 已经换走的那张不再理会。
    expect(images.asked[1].onload).toBeNull();
    expect(late).not.toBeNull();
    pixels = pixelsOf([[56, 72, 106], 10]);
    await images.load(2);
    expect(within(card()!).getAllByRole("button")).toHaveLength(1);

    view.rerender(<ImageLook libraryId="L1" detail={detail("first")} />);
    expect(within(card()!).getAllByRole("button")).toHaveLength(5);
    expect(images.asked).toHaveLength(3);
    expect(images.asked.every(({ src }) => src.includes("thumb"))).toBe(true);
  });

  it("读不到缩略图或读不了像素时没有色卡，也没有复制整组，尺寸照写；再看这张图时重试", async () => {
    let broken = true;
    const images = stubOffscreenImages(() => {
      if (broken) throw new Error("读不了画布");
      return FIVE;
    });
    const view = render(<ImageLook libraryId="L1" detail={detail("broken")} />);
    await images.fail(0);
    expect(card()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("2480 × 3508")).toBeTruthy();

    view.rerender(<ImageLook libraryId="L1" detail={detail("tainted")} />);
    await images.load(1);
    expect(card()).toBeNull();

    broken = false;
    view.rerender(<ImageLook libraryId="L1" detail={detail("broken")} />);
    await images.load(2);
    expect(within(card()!).getAllByRole("button")).toHaveLength(5);
  });

  it("整张透明时没有主色，也没有色卡", async () => {
    const images = stubOffscreenImages(new Uint8ClampedArray(400));
    render(<ImageLook libraryId="L1" detail={detail("clear")} />);
    await images.load(0);
    expect(card()).toBeNull();
  });
});

it.each([
  [2480, 3508, "2:3"],
  [1920, 1080, "16:9"],
  [1000, 1000, "1:1"],
  [3000, 1000, "3:1"],
  [1200, 1600, "3:4"],
])("%i × %i 写 %s", (width, height, name) => expect(ratioName(width, height)).toBe(name));

describe("原位的“已复制”", () => {
  it("点一种颜色，占比换成“已复制”，色值留着；不出轻提示", async () => {
    await look("copied");
    fireEvent.pointerEnter(color(1));
    fireEvent.click(color(1));
    await waitFor(() => expect(reading()).toBe("已复制#8A6B5A"));
    expect(document.querySelector(".insp-copied svg")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("已复制 #8A6B5A");
    expect(toasts()).toEqual([]);
  });

  it("复制整组也写在原位，不出轻提示", async () => {
    await look("copied-all");
    fireEvent.click(copyAll());
    await waitFor(() => expect(reading()).toBe("已复制"));
    expect(screen.getByRole("status").textContent).toBe("已复制 5 个颜色");
    expect(toasts()).toEqual([]);
  });

  it("过一会儿自己收回，指针还在时回到读数", async () => {
    await look("expires");
    vi.useFakeTimers();
    try {
      fireEvent.pointerEnter(color(0));
      fireEvent.click(color(0));
      await act(async () => {});
      expect(reading()).toBe("已复制#38486A");
      // 又点了一次，从这一次重新算。
      act(() => vi.advanceTimersByTime(COPIED_FOR - 100));
      fireEvent.click(color(0));
      await act(async () => {});
      act(() => vi.advanceTimersByTime(COPIED_FOR - 100));
      expect(reading()).toBe("已复制#38486A");
      act(() => vi.advanceTimersByTime(100));
      expect(reading()).toBe("50%#38486A");
      expect(screen.getByRole("status").textContent).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("复制完又去看别的颜色，写那一种的读数；指针移开还看得到刚复制的", async () => {
    await look("moved");
    fireEvent.pointerEnter(color(0));
    fireEvent.click(color(0));
    await waitFor(() => expect(reading()).toBe("已复制#38486A"));
    fireEvent.pointerLeave(color(0));
    expect(reading()).toBe("已复制#38486A");
    fireEvent.pointerEnter(color(2));
    expect(reading()).toBe("15%#C4473A");
  });

  it("两次复制写完的先后倒过来时，只认后点的那一次", async () => {
    const finish: (() => void)[] = [];
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: () => new Promise<void>((done) => finish.push(done)) },
    });
    await look("race");
    fireEvent.click(color(0));
    fireEvent.click(color(1));
    await act(async () => finish[1]());
    await act(async () => finish[0]());
    expect(reading()).toBe("已复制#8A6B5A");
  });

  it.each(["同图换色", "换图"])("%s后先复制成功，先前的失败不再弹提示或清掉新读数", async (change) => {
    const first = Promise.withResolvers<void>();
    vi.spyOn(navigator.clipboard, "writeText").mockReturnValueOnce(first.promise);
    const { images, view } = await look(`late-${change}`);
    fireEvent.click(screen.getByRole("button", { name: "看明度" }));
    fireEvent.click(color(0));
    if (change === "换图") {
      view.rerender(<ImageLook libraryId="L1" detail={detail("next-color")} />);
      await images.load(1);
    }
    fireEvent.click(color(1));
    await waitFor(() => expect(reading()).toBe("已复制#8A6B5A"));
    await act(async () => first.reject(new Error("剪贴板被占用")));
    expect(toasts()).toEqual([]);
    expect(reading()).toBe("已复制#8A6B5A");
  });

  it("写不进剪贴板时仍在右下角提示原因，原位不写“已复制”", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: async () => Promise.reject(new Error("剪贴板被占用")) },
    });
    await look("denied");
    fireEvent.pointerEnter(color(0));
    fireEvent.click(color(0));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(toasts()[0]).toContain("无法复制：");
    expect(reading()).toBe("50%#38486A");
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("换一张图，上一张的“已复制”不留下来", async () => {
    const { view } = await look("before");
    fireEvent.click(color(0));
    await waitFor(() => expect(reading()).toBe("已复制#38486A"));
    view.rerender(<ImageLook libraryId="L1" detail={detail("after")} />);
    expect(reading()).toBe("");
  });
});

describe("看明度", () => {
  const toggle = () => screen.getByRole("button", { name: "看明度" });
  const dots = () => [...document.querySelectorAll<HTMLElement>(".insp-ruler > i")];

  it("打开后读数写明度，复制的仍是原来的色值；再点一下回到颜色", async () => {
    await look("values");
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(card()!.hasAttribute("data-values")).toBe(true);
    fireEvent.pointerEnter(color(0));
    expect(reading()).toBe("明度 31#38486A");
    fireEvent.click(color(0));
    await waitFor(() => expect(written).toEqual(["#38486A"]));
    fireEvent.click(toggle());
    expect(card()!.hasAttribute("data-values")).toBe(false);
    fireEvent.pointerLeave(color(0));
    fireEvent.pointerEnter(color(2));
    expect(reading()).toBe("15%#C4473A");
  });

  it("明度尺上每种颜色一个原来颜色的点，按明度落位，占比大的点大；看哪种就突出哪个", async () => {
    await look("ruler");
    expect(dots().map((dot) => dot.style.getPropertyValue("--own").toUpperCase())).toEqual(HEXES);
    expect(dots().map((dot) => Math.round(Number.parseFloat(dot.style.left)))).toEqual([31, 48, 48, 59, 74]);
    const sizes = dots().map((dot) => Number.parseInt(dot.style.getPropertyValue("--dot")));
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    fireEvent.click(toggle());
    fireEvent.pointerEnter(color(3));
    expect(dots().map((dot) => dot.hasAttribute("data-on"))).toEqual([false, false, false, true, false]);
  });

  it("没有颜色时没有这个按钮；换一张图回到平常的颜色", async () => {
    const { images, view } = await look("values-before");
    fireEvent.click(toggle());
    view.rerender(<ImageLook libraryId="L1" detail={detail("values-after")} />);
    expect(screen.queryByRole("button", { name: "看明度" })).toBeNull();
    await images.load(1);
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
  });
});

describe("标题行尾的图标按钮", () => {
  const show = (patch: Partial<ImageDetail>, viewing: boolean) => {
    const pin = vi.fn();
    const actions = {
      card: { id: "c" },
      viewing,
      wall: { pin, groups: [], addToGroup: vi.fn(), newGroup: vi.fn() },
      onPickGroup: vi.fn(),
    } as unknown as InspectorActions;
    render(
      <InspectorActionsContext value={actions}>
        <ImageActions libraryId="L1" detail={detail("img", patch)} />
      </InspectorActionsContext>,
    );
    return { pin, names: screen.queryAllByRole("button").map((button) => button.getAttribute("aria-label")) };
  };

  it("平时是钉住与加入参考组，钉住作用于这张图", () => {
    const { pin, names } = show({}, false);
    expect(names).toEqual(["钉住", "加入参考组"]);
    fireEvent.click(screen.getByRole("button", { name: "钉住" }));
    expect(pin.mock.calls[0][0]).toEqual([{ id: "c", libraryId: "L1", imageId: "img" }]);
  });

  it("查看器自己有钉住，面板上只留加入参考组", () => {
    expect(show({}, true).names).toEqual(["加入参考组"]);
  });

  it("回收站里的图两个都没有", () => {
    expect(show({ deletedAt: 10 }, false).names).toEqual([]);
  });
});
