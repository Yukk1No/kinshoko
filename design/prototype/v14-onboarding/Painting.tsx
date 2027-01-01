// 贯穿教程的那张画。四层都取自作者公开的 Krita 源文件（线稿、明暗、铺色、完成），不是滤镜仿的；出处见 art/CREDITS.md。
import { useEffect, useRef } from "react";
import { brushwork, FIGURE, sweep, type Brushwork } from "./brush";
import { instant } from "./motion";

/** 0 线稿，1 明暗，2 铺色，3 人物细化，4 完成。 */
export type Stage = 0 | 1 | 2 | 3 | 4;

const SIZE = 1400;
const MASK = 700;
const url = (name: string) => new URL(`./art/${name}.webp`, import.meta.url).href;
export const LINE = new URL("./art/1-line.webp", import.meta.url).href;
const SOURCES = [null, url("2-value"), url("3-color"), url("4-final"), url("4-final")] as const;

const load = (source: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = source;
  });
let pictures: Promise<(HTMLImageElement | null)[]> | undefined;
const ready = () => (pictures ??= Promise.all(SOURCES.map((source) => (source ? load(source) : null))));

const WORK: (Brushwork | null)[] = [];
const work = (stage: Stage) =>
  (WORK[stage] ??=
    stage === 3 ? brushwork(FIGURE, 0.095, MASK, 11) : brushwork(sweep(stage === 4 ? 9 : 8, 0.16), 0.1, MASK, 3 + stage));
const LASTS = [0, 1500, 1700, 2100, 2000];

function surface(size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return canvas.getContext("2d")!;
}

export function Painting({ stage, onPainted }: { stage: Stage; onPainted?: (stage: Stage) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  /** 已经画好并定下来的那一步。 */
  const settled = useRef<Stage | -1>(-1);
  const painted = useRef(onPainted);
  painted.current = onPainted;

  useEffect(() => {
    let frame = 0;
    let gone = false;
    const context = canvas.current!.getContext("2d")!;
    void ready().then((images) => {
      if (gone) return;
      const base = surface(SIZE);
      const layer = surface(SIZE);
      const mask = surface(MASK);
      const put = (target: CanvasRenderingContext2D, image: HTMLImageElement, cover: number) => {
        layer.globalCompositeOperation = "copy";
        layer.drawImage(mask.canvas, 0, 0, SIZE, SIZE);
        // 收尾时把漏下的笔缝补满，和下一层无缝接上。
        if (cover > 0) {
          layer.globalCompositeOperation = "source-over";
          layer.globalAlpha = cover;
          layer.fillRect(0, 0, SIZE, SIZE);
          layer.globalAlpha = 1;
        }
        layer.globalCompositeOperation = "source-in";
        layer.drawImage(image, 0, 0, SIZE, SIZE);
        target.drawImage(layer.canvas, 0, 0);
      };
      const finished = (upTo: Stage) => {
        base.clearRect(0, 0, SIZE, SIZE);
        if (upTo === 0) return;
        if (upTo === 3) {
          base.drawImage(images[2]!, 0, 0, SIZE, SIZE);
          mask.clearRect(0, 0, MASK, MASK);
          work(3).advance(mask, 0, work(3).total);
          put(base, images[3]!, 0);
          mask.clearRect(0, 0, MASK, MASK);
        } else base.drawImage(images[upTo]!, 0, 0, SIZE, SIZE);
      };
      const show = () => {
        context.clearRect(0, 0, SIZE, SIZE);
        context.drawImage(base.canvas, 0, 0);
      };
      const from = settled.current;
      // 只有往前一步才动笔；直接打开某一步、往回走、系统关了动画时都直接到位。
      if (instant() || from === -1 || stage !== from + 1) {
        finished(stage);
        show();
        settled.current = stage;
        painted.current?.(stage);
        return;
      }
      finished(from as Stage);
      const brush = work(stage);
      const lasts = LASTS[stage];
      let start = 0;
      let done = 0;
      const tick = (now: number) => {
        start ||= now;
        const t = Math.min(1, (now - start) / lasts);
        const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        const to = Math.round(brush.total * Math.min(1, eased * 1.06));
        brush.advance(mask, done, to);
        done = to;
        show();
        put(context, images[stage]!, stage === 3 ? 0 : Math.max(0, (t - 0.82) / 0.18));
        if (t < 1) {
          frame = requestAnimationFrame(tick);
          return;
        }
        settled.current = stage;
        painted.current?.(stage);
      };
      frame = requestAnimationFrame(tick);
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      // 画到一半就走到下一步：当作这一步已经画好。
      if (settled.current !== -1) settled.current = stage;
    };
  }, [stage]);

  return (
    <div className="g-painting" data-stage={stage}>
      <canvas ref={canvas} width={SIZE} height={SIZE} />
      <i className="g-line" style={{ maskImage: `url(${LINE})` }} />
    </div>
  );
}
