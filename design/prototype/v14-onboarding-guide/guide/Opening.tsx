// 第一次打开：一句话说清它干什么，决定图放在哪里，然后开始做。右边是做完以后屏幕的样子。
import { Folder, X } from "kubai-icons-react/line";
import { useState } from "react";
import { BrandMark } from "../../../../src/ui/BrandMark";
import { bridge } from "../host/desk";
import { setUi } from "../host/ui";
import { changeGuide, USER } from "../world/store";
import { begin, ensureLibrary } from "./flow";
import { loop } from "./Pencil";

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
        <div className="g-open-screen">
          <img className="g-open-canvas" src="./art/painting.webp" alt="" draggable={false} />
          <img className="g-open-pin is-a" src="./art/a02.webp" alt="" draggable={false} />
          <img className="g-open-pin is-b" src="./art/a09.webp" alt="" draggable={false} />
          <svg className="g-open-ring" viewBox="0 0 180 260">
            <path className="g-stroke is-ring" pathLength={1} d={loop({ x: 0, y: 0, w: 180, h: 260 }, 3)} />
          </svg>
        </div>
      </div>
    </div>
  );
}
