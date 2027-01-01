// 第一次打开：一句话说清它干什么，决定图放在哪里，然后开始做。右边是做完以后屏幕的样子。
import { Download as Import, Folder, X } from "kubai-icons-react/line";
import { type CSSProperties, useState } from "react";
import { BrandMark } from "../../../../src/ui/BrandMark";
import { bridge } from "../host/desk";
import { AppIcon } from "../host/Taskbar";
import { setUi } from "../host/ui";
import { changeGuide, type StepId, USER } from "../world/store";
import { begin, ensureLibrary } from "./flow";
import { loop, type Rect } from "./Pencil";
import { NAMES } from "./text";

const COLORS = ["#d8625a", "#e9a13b", "#7ea55a", "#4aa3b5", "#4a6fc0", "#8c7aa6"];
const WALL = [
  ["a00", "a06", "a08"],
  ["a01", "a05", "a09", "a12", "a07"],
  ["a03", "a04", "a11", "a10"],
];
/** 桌面示意图上的五处红笔，坐标按 1000 × 860 的画面。 */
const MARKS: { step: StepId; ring: Rect; tag: CSSProperties }[] = [
  { step: "add", ring: { x: 446, y: 84, w: 54, h: 50 }, tag: { left: "37%", top: "1.5%" } },
  { step: "find", ring: { x: 50, y: 158, w: 440, h: 28 }, tag: { left: "5%", top: "26.5%" } },
  { step: "pin", ring: { x: 770, y: 78, w: 170, h: 250 }, tag: { left: "61%", top: "36%" } },
  { step: "shot", ring: { x: 600, y: 482, w: 200, h: 172 }, tag: { left: "74%", top: "79%" } },
  { step: "stay", ring: { x: 888, y: 802, w: 52, h: 46 }, tag: { right: "15%", bottom: "0.8%" } },
];

export function Opening() {
  const [parent, setParent] = useState(`${USER}\\Pictures`);
  const [leaving, setLeaving] = useState(false);
  const go = (run: () => void) => {
    setLeaving(true);
    ensureLibrary(parent);
    setTimeout(run, 220);
  };
  return (
    <div className="g-open" data-leaving={leaving || undefined}>
      <button type="button" className="g-open-x" aria-label="关闭窗口" onClick={() => bridge.windowAction("close")}>
        <X size={16} strokeWidth={1.5} trigger="none" />
      </button>
      <div className="g-open-text">
        <BrandMark size={40} />
        <h1>画画时，参考图就在手边</h1>
        <p>跟着红笔圈出来的地方点，把常用的五件事做一遍。</p>
        <div className="g-open-place">
          <Folder size={18} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          <span>
            <small>图会存在这里</small>
            <b title={`${parent}\\Kinshoko`}>{`${parent}\\Kinshoko`}</b>
          </span>
          <button
            type="button"
            className="g-btn is-plain"
            onClick={() => setUi({ picker: { mode: "folder", done: (paths) => paths?.[0] && setParent(paths[0]) } })}
          >
            换个位置
          </button>
        </div>
        <div className="g-open-go">
          <button type="button" className="g-btn is-main is-big" onClick={() => go(() => begin())}>
            开始
          </button>
          <button type="button" className="g-btn is-plain is-big" onClick={() => go(() => changeGuide({ status: "off", farewell: true, left: true }))}>
            跳过教程
          </button>
        </div>
        <button type="button" className="g-open-had" onClick={() => setUi({ welcome: true })}>
          以前用过，已经有图库
        </button>
      </div>
      <div className="g-open-view" aria-hidden="true">
        <div className="g-desk">
          <img className="g-desk-canvas" src="./art/painting.webp" alt="" draggable={false} />
          <div className="g-desk-lib">
            <div className="g-desk-bar">
              <i />
              <Import strokeWidth={1.75} trigger="none" />
            </div>
            <div className="g-desk-colors">
              {COLORS.map((color) => (
                <i key={color} style={{ background: color }} />
              ))}
            </div>
            <div className="g-desk-wall">
              {WALL.map((column) => (
                <span key={column[0]}>
                  {column.map((name) => (
                    <img key={name} src={`./art/${name}.webp`} alt="" draggable={false} />
                  ))}
                </span>
              ))}
            </div>
          </div>
          <img className="g-desk-pin" src="./art/a02.webp" alt="" draggable={false} />
          <div className="g-desk-cut" />
          <div className="g-desk-task">
            <AppIcon size={20} />
          </div>
          <svg className="g-desk-marks" viewBox="0 0 1000 860" preserveAspectRatio="none">
            {MARKS.map(({ ring }, index) => (
              <path key={ring.x} className="g-stroke" pathLength={1} d={loop(ring, index + 2)} style={{ animationDelay: `${800 + index * 240}ms` }} />
            ))}
          </svg>
          {MARKS.map(({ tag, step }, index) => (
            <span key={step} className="g-tag" style={{ ...tag, animationDelay: `${900 + index * 240}ms` }}>
              <b>{index + 1}</b>
              {NAMES[step]}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
