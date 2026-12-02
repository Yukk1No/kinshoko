import { screen, within } from "@testing-library/react";

// 订阅页查看器（#735）的测试取用：与图片页同一个查看器外壳。

const NAME = "原图查看器";

export const viewer = () => screen.getByRole("region", { name: NAME });
export const queryViewer = () => screen.queryByRole("region", { name: NAME });
export const findViewer = () => screen.findByRole("region", { name: NAME });
/** 顶栏标题：作品名（多页作品带页序）。 */
export const viewerTitle = () => viewer().querySelector(".viewer-title")?.textContent ?? null;
/** 顶栏序号，例如“2 / 5”。 */
export const viewerIndex = () => viewer().querySelector(".viewer-index")?.textContent?.replace(/\s+/g, " ") ?? null;
/** 原图（读完之前隐藏，由预览图顶着）。 */
export const viewerImage = () => viewer().querySelector<HTMLImageElement>("img.viewer-image");
export const viewerDock = () => within(viewer()).getByRole("toolbar", { name: "查看工具" });
