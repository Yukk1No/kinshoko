// 教程里的那张画：从线稿开始，做完一步画一层。Anastasia Majzhegisheva《Lubov’ in Love》，CC BY 4.0；
// 出处写在设置 › 通用 › 新手教程里（./credits.ts）。
import back from "./art/back.webp";
import flat from "./art/flat.webp";
import light from "./art/light.webp";
import line from "./art/line.webp";
import shade from "./art/shade.webp";

const LAYERS = [
  { id: "back", src: back, shown: (done: number) => done >= 5 },
  { id: "flat", src: flat, shown: (done: number) => done >= 2 },
  { id: "shade", src: shade, shown: (done: number) => done === 1 || done >= 3 },
  { id: "light", src: light, shown: (done: number) => done >= 4 },
  { id: "line", src: line, shown: () => true },
];

/** `done`：走过了几步，0 到 5。 */
export function Painting({ done, className = "" }: { done: number; className?: string }) {
  return (
    <span className={`guide-painting ${className}`} aria-hidden="true">
      {LAYERS.map(({ id, src, shown }) => (
        <img key={id} src={src} alt="" draggable={false} data-layer={id} data-shown={shown(done) || undefined} />
      ))}
    </span>
  );
}
