import { expect, it } from "vitest";
import tokens from "../../styles/tokens.css?raw";
import { arrange, hitsOf, MEDIA, PAPER, seamsOf, strokeStyle } from "./scene";

const colors = [
  { hex: "#38486a", share: 0.52 },
  { hex: "#8a6b5a", share: 0.25 },
  { hex: "#c4473a", share: 0.13 },
  { hex: "#f4efe6", share: 0.07 },
  { hex: "#6f9a5b", share: 0.03 },
];

it("画材与纹路只由图片 ID 决定，六种都轮得到，差不多一样多", () => {
  const ids = Array.from({ length: 1200 }, (_, i) => `0193f2c4-7a1b-7c3d-9e5f-${i.toString(16).padStart(12, "0")}`);
  const styles = ids.map(strokeStyle);
  expect(ids.map(strokeStyle)).toEqual(styles);
  // 算法一改，每张图的画材都会跟着换：钉住两个例子。
  expect([strokeStyle("hero"), strokeStyle("camellia")].map(({ medium }) => medium)).toEqual(["crayon", "woodblock"]);
  for (const medium of MEDIA) {
    const count = styles.filter((style) => style.medium === medium).length;
    expect(count, medium).toBeGreaterThan(140);
    expect(count, medium).toBeLessThan(260);
  }
  expect(new Set(styles.map(({ seed }) => seed)).size).toBeGreaterThan(1190);
});

it.each(MEDIA)("%s：能点的几段首尾相接铺满整条，再少的颜色也有一段点得到的宽度", (medium) => {
  for (const width of [168, 280, 360]) {
    const hits = hitsOf(medium, colors, width);
    expect(hits).toHaveLength(colors.length + 1);
    expect([hits[0], hits.at(-1)]).toEqual([0, width]);
    for (let i = 0; i < colors.length; i++) expect(hits[i + 1] - hits[i]).toBeGreaterThanOrEqual(width * 0.075);
  }
  expect(hitsOf(medium, colors.slice(0, 1), 280)).toEqual([0, 280]);
});

it("刮刀的刀口压着后一坨，点击的分界比画的分界靠右 3 px；别的画材就在分界上", () => {
  for (const medium of MEDIA) {
    const seams = seamsOf(medium, colors, 280).slice(1, -1);
    const hits = hitsOf(medium, colors, 280).slice(1, -1);
    for (const [i, x] of hits.entries()) expect(x - seams[i]).toBeCloseTo(medium === "knife" ? 3 : 0);
  }
});

it("贴近纸色的颜色不落在收笔处", () => {
  const last = [colors[0], colors[1], colors[2], colors[4], colors[3]];
  expect(arrange(last).map(({ hex }) => hex)).toEqual(["#38486a", "#8a6b5a", "#f4efe6", "#c4473a", "#6f9a5b"]);
});

it("画布里的纸色就是详情侧栏的 --surface", () => {
  expect(tokens).toContain(`--surface: light-dark(${PAPER.day}, ${PAPER.night});`);
});
