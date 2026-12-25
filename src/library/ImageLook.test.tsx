// 画幅与一笔色卡：离屏取色、悬停读数、点击与键盘复制；钉住和加入参考组两个图标按钮什么时候出现。
import { fireEvent, render, screen, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageDetail } from "../bindings/ImageDetail";
import { pixelsOf, stubOffscreenImages } from "../test/offscreenImage";
import { ratioName } from "../shell/InspectorSize";
import { ImageActions, ImageLook } from "./ImageLook";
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
      expect(reading()).toBe(HEXES[i] + share);
      fireEvent.pointerLeave(button);
      expect(reading()).toBe("");
      fireEvent.focus(button);
      expect(reading()).toBe(HEXES[i] + share);
      fireEvent.click(button);
      expect(await screen.findByText(`已复制 ${HEXES[i]}`)).toBeTruthy();
      fireEvent.blur(button);
      expect(reading()).toBe("");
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
