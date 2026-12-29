// 把应用里真正的色卡画法与取色算法原样打包给对照页用（不另抄一份）。
import { paletteOf } from "../../../src/library/imagePalette";
import { grayOf, lightness } from "../../../src/library/stroke/lightness";
import { render, sizeOf } from "../../../src/library/stroke/render";
import { arrange, hitsOf, STROKE_HEIGHT, strokeStyle } from "../../../src/library/stroke/scene";

Object.assign(window, { Stroke: { paletteOf, arrange, hitsOf, render, sizeOf, strokeStyle, grayOf, lightness, STROKE_HEIGHT } });
