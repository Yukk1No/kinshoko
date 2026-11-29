// 截图时登记图片墙上看得见的参考图。
import { captureImage, useCaptureSources } from "../desktop/captureSources";
import { modalOpen } from "../ui/modal";
import type { BrowserCard } from "./wallShared";

export function useWallCaptureSources({
  viewerOpen,
  getScroller,
  cards,
}: {
  viewerOpen: boolean;
  getScroller: () => HTMLDivElement | null;
  cards: BrowserCard[];
}) {
  useCaptureSources(() => {
    const scroller = getScroller();
    if (viewerOpen || !scroller || modalOpen()) return null;
    return [...scroller.querySelectorAll<HTMLImageElement>(".card > img, .card > .stack-cover > img")].flatMap(
      (image) => {
        const node = image.closest<HTMLElement>(".card")!;
        const card = cards.find((item) => item.id === node.dataset.id);
        if (!card?.libraryId || node.dataset.veiled === "true") return [];
        const reference = captureImage(
          image,
          scroller,
          card.libraryId,
          card.imageId ?? card.id,
          card.width,
          card.height,
        );
        return reference ? [reference] : [];
      },
    );
  }, 10);
}
