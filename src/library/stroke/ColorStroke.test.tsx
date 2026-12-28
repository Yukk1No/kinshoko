// 一笔色卡怎么把后台画好的几幅贴上来：换图、换主题、拖宽度、悬停时各贴哪一幅，画不成时怎么办。
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resize, setMedia, workers } from "../../test/platform";
import sheet from "../../shell/inspector-specimen.css?raw";
import { cssRule } from "../../ui/cssRule";
import type { PaletteColor } from "../imagePalette";
import { ColorStroke, SETTLE } from "./ColorStroke";
import { type Scene, strokeStyle } from "./scene";

const COLORS: PaletteColor[] = [
  { hex: "#38486a", share: 0.6 },
  { hex: "#c4473a", share: 0.4 },
];

function Card({ imageId, values }: { imageId: string; values?: boolean }) {
  const [active, setActive] = useState(-1);
  return (
    <ColorStroke
      key={imageId}
      imageId={imageId}
      colors={COLORS}
      loading={false}
      active={active}
      values={values}
      onActive={setActive}
      onCopy={() => {}}
    />
  );
}

let width: number;
let drawn: { canvas: HTMLCanvasElement; bitmap: { scene: Scene } }[];
beforeEach(() => {
  vi.useFakeTimers();
  width = 280;
  drawn = [];
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return { drawImage: (bitmap: { scene: Scene }) => drawn.push({ canvas: this, bitmap }) } as never;
  });
});
afterEach(() => {
  // 卸载会撤掉还没画的；后台手里那一幅交掉，别留给下一个用例。
  cleanup();
  if (handed < asked().length) finish();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 发给后台的每一幅，和已经交回的幅数。 */
const asked = () => workers().flatMap(({ sent }) => sent as Scene[]);
let handed = 0;
/** 后台交回手里这一幅；位图上写着它画的是什么。 */
function finish() {
  const scene = asked()[handed++];
  act(() =>
    workers()
      .at(-1)!
      .reply({ scene, width: scene.width * 2, height: 96, close: () => {} }),
  );
  return scene;
}
const pending = () => asked().slice(handed);
const visible = () => [...document.querySelectorAll<HTMLCanvasElement>(".insp-stroke > canvas[data-on]")];
/** 看得见的那张画布上最后贴的是哪一幅。 */
const showing = () => {
  const [canvas] = visible();
  return drawn.findLast((one) => one.canvas === canvas)?.bitmap.scene;
};
const button = (i: number) => screen.getAllByRole("button")[i];

describe("一笔色卡", () => {
  it("画好才显示；没有指针或焦点来过时只画平常那一幅", () => {
    render(<Card imageId="plain" />);
    expect(pending()).toMatchObject([{ ...strokeStyle("plain"), width: 280, height: 48, night: false, focus: -1 }]);
    expect(visible()).toHaveLength(0);
    finish();
    expect(visible()).toHaveLength(1);
    expect(pending()).toHaveLength(0);
  });

  it("纸色从令牌读：样式写 --surface，画的时候用算出来的颜色", () => {
    expect(cssRule(sheet, ".insp-stroke").color).toBe("var(--surface)");
    render(
      <>
        <style>{".insp-stroke { color: rgb(1, 2, 3); }"}</style>
        <Card imageId="paper" />
      </>,
    );
    expect(pending()).toMatchObject([{ paper: "rgb(1, 2, 3)" }]);
  });

  it("换了图，上一张晚到的结果不会画到这一张上", () => {
    const view = render(<Card imageId="slow" />);
    view.rerender(<Card imageId="fast" />);
    expect(finish().seed).toBe(strokeStyle("slow").seed);
    expect(drawn).toHaveLength(0);
    expect(visible()).toHaveLength(0);
    finish();
    expect(showing()!.seed).toBe(strokeStyle("fast").seed);

    // 画过的图换回来当场就有，仍是原来的画材和纹路。
    view.rerender(<Card imageId="slow" />);
    expect(pending()).toHaveLength(0);
    expect(showing()).toMatchObject(strokeStyle("slow"));
  });

  it("悬停、聚焦哪种颜色先画哪一幅，画好之前留着平常那幅；离开就回来", () => {
    render(<Card imageId="hover" />);
    finish();
    fireEvent.focus(button(1));
    expect(pending().map(({ focus }) => focus)).toEqual([1]);
    expect(showing()!.focus).toBe(-1);
    finish();
    expect(showing()!.focus).toBe(1);
    // 另一种颜色随后也画好备着。
    expect(finish().focus).toBe(0);
    expect(showing()!.focus).toBe(1);
    fireEvent.blur(button(1));
    expect(showing()!.focus).toBe(-1);
    fireEvent.pointerEnter(button(0));
    expect(showing()!.focus).toBe(0);
    expect(visible()).toHaveLength(1);
  });

  it("看明度时换成一幅灰的：每种颜色是同样明度的灰；画好之前留着平常那幅，关掉就回来", () => {
    const view = render(<Card imageId="values" />);
    finish();
    view.rerender(<Card imageId="values" values />);
    expect(pending()).toMatchObject([
      {
        ...strokeStyle("values"),
        focus: -1,
        colors: [
          { hex: "#484848", share: 0.6 },
          { hex: "#717171", share: 0.4 },
        ],
      },
    ]);
    expect(showing()!.colors).toEqual(COLORS);
    finish();
    expect(showing()!.colors).not.toEqual(COLORS);
    expect(visible()).toHaveLength(1);
    view.rerender(<Card imageId="values" />);
    expect(pending()).toHaveLength(0);
    expect(showing()!.colors).toEqual(COLORS);
  });

  it("看明度时悬停、聚焦一种颜色不退淡别的，也不去画退淡的那几幅；关掉后照旧退淡", () => {
    const view = render(<Card imageId="compare" values />);
    finish();
    finish();
    const gray = showing();
    fireEvent.pointerEnter(button(1));
    fireEvent.focus(button(1));
    expect(pending()).toHaveLength(0);
    expect(showing()).toBe(gray);
    view.rerender(<Card imageId="compare" />);
    expect(pending().map(({ focus }) => focus)).toEqual([1]);
    finish();
    expect(showing()!.focus).toBe(1);
    finish();
  });

  it("系统切到夜间就重画一幅夜间的，切回日间不用再画", () => {
    render(<Card imageId="theme" />);
    finish();
    act(() => setMedia("(prefers-color-scheme: dark)", true));
    expect(pending()).toMatchObject([{ night: true, ...strokeStyle("theme") }]);
    expect(showing()!.night).toBe(false);
    finish();
    expect(showing()!.night).toBe(true);
    act(() => setMedia("(prefers-color-scheme: dark)", false));
    expect(pending()).toHaveLength(0);
    expect(showing()!.night).toBe(false);
  });

  it("拖宽面板时用旧的那幅撑着，停手后才按新宽度重画，画材和纹路不变", () => {
    render(<Card imageId="wide" />);
    finish();
    const strip = screen.getByRole("group");
    for (width of [300, 320, 360]) {
      act(() => resize(strip));
      act(() => vi.advanceTimersByTime(SETTLE - 50));
    }
    expect(pending()).toHaveLength(0);
    expect(showing()!.width).toBe(280);
    act(() => vi.advanceTimersByTime(50));
    expect(pending()).toMatchObject([{ width: 360, ...strokeStyle("wide") }]);
    expect(showing()!.width).toBe(280);
    finish();
    expect(showing()!.width).toBe(360);
  });

  it("灰的那幅画不成时，按钮铺平涂的灰，读屏的名称仍是原来的色值", () => {
    render(<Card imageId="broken-values" values />);
    finish();
    const strip = screen.getByRole("group");
    expect(strip.hasAttribute("data-flat")).toBe(false);
    handed++;
    act(() => workers().at(-1)!.fail());
    expect(strip.hasAttribute("data-flat")).toBe(true);
    expect(button(1).style.getPropertyValue("--own")).toBe("#717171");
    expect(button(1).getAttribute("aria-label")).toBe("复制 #C4473A");
  });

  it("后台画不成时按钮铺平涂的颜色，仍是那几个按钮；重画成了就换回来", () => {
    render(<Card imageId="broken" />);
    const strip = screen.getByRole("group");
    handed++;
    act(() => workers().at(-1)!.fail());
    expect(strip.hasAttribute("data-flat")).toBe(true);
    expect(button(1).style.getPropertyValue("--own")).toBe("#c4473a");
    expect(button(1).getAttribute("aria-label")).toBe("复制 #C4473A");
    act(() => setMedia("(prefers-color-scheme: dark)", true));
    finish();
    expect(strip.hasAttribute("data-flat")).toBe(false);
    expect(visible()).toHaveLength(1);
  });
});
