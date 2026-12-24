import { render, sizeOf } from "./render";
import type { Scene } from "./scene";

// 一笔色卡的后台线程：收一幅的说明，还一张画好的位图。排队、缓存和取消都在 strokePainter.ts。
self.onmessage = ({ data: scene }: MessageEvent<Scene>) => {
  const { width, height } = sizeOf(scene);
  const image = new ImageData(width, height);
  render(scene, image.data);
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext("2d")!.putImageData(image, 0, 0);
  const bitmap = canvas.transferToImageBitmap();
  self.postMessage(bitmap, { transfer: [bitmap] });
};
