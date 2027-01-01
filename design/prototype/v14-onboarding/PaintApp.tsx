// 教程画面里的绘画软件：不仿哪一家，只取画师都认得的几样——工具、色环、图层。图层随着教程一层层多出来。
import {
  Brush,
  Crop,
  Eraser,
  Eye,
  Hand,
  Lasso,
  Move,
  PaintBucket,
  Pencil,
  Pipette,
  Search,
  Type,
} from "kubai-icons-react/line";
import type { ReactNode } from "react";
import { artUrl } from "./state";
import { LINE as LINES, type Stage } from "./Painting";

const TOOLS = [Move, Lasso, Crop, Brush, Pencil, Eraser, PaintBucket, Pipette, Type, Hand, Search];
const LAYERS = [
  { name: "线稿", from: 0, picture: null },
  { name: "明暗", from: 1, picture: "2-value" },
  { name: "铺色", from: 2, picture: "3-color" },
  { name: "细化", from: 3, picture: "4-final" },
] as const;

export function PaintApp({ stage, children }: { stage: Stage; children: ReactNode }) {
  return (
    <div className="g-paint" aria-hidden="true">
      <header>
        <b>树上读书</b>
        <span>文件</span>
        <span>编辑</span>
        <span>图层</span>
        <span>选择</span>
        <span>视图</span>
      </header>
      <div className="g-paint-tools">
        {TOOLS.map((Icon, index) => (
          <span key={index} className={index === 3 ? "is-on" : ""}>
            <Icon size={15} strokeWidth={1.75} trigger="none" />
          </span>
        ))}
      </div>
      <div className="g-paint-board">{children}</div>
      <div className="g-paint-side">
        <div className="g-wheel">
          <i />
        </div>
        <b>图层</b>
        <ul>
          {LAYERS.filter(({ from }) => from <= stage)
            .reverse()
            .map(({ name, picture, from }, index) => (
              <li key={name} className={index === 0 ? "is-on" : ""} data-new={from > 0 || undefined}>
                <Eye size={12} strokeWidth={1.75} trigger="none" />
                <span className="g-layer-thumb">
                  <img src={picture ? artUrl(picture) : LINES} alt="" />
                </span>
                {name}
              </li>
            ))}
          <li>
            <Eye size={12} strokeWidth={1.75} trigger="none" />
            <span className="g-layer-thumb" />
            纸
          </li>
        </ul>
      </div>
    </div>
  );
}
