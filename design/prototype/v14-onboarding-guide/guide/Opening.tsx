// 第一次打开：一句话说清它干什么，定下图放在哪里，然后开始做。右边是还没画完的线稿，做一件往下画一点。
import { Folder, X } from "kubai-icons-react/line";
import { useState } from "react";
import { BrandMark } from "../../../../src/ui/BrandMark";
import { bridge } from "../host/desk";
import { setUi } from "../host/ui";
import { changeGuide, USER } from "../world/store";
import { begin, ensureLibrary } from "./flow";
import { Painting } from "./Painting";

/** “C:\Users\画师\Pictures” 写成画师在资源管理器里看到的名字；完整地址放进悬停提示。 */
const KNOWN: Record<string, string> = { [`${USER}\\Pictures`]: "图片", [`${USER}\\Downloads`]: "下载", [`${USER}\\Desktop`]: "桌面" };
const friendly = (path: string) => KNOWN[path] ?? path.slice(path.lastIndexOf("\\") + 1);

export function Opening() {
  const [parent, setParent] = useState(`${USER}\\Pictures`);
  const [leaving, setLeaving] = useState(false);
  const go = (run: () => void) => {
    if (leaving) return;
    setLeaving(true);
    ensureLibrary(parent);
    setTimeout(run, 200);
  };
  return (
    <div className="g-page is-open" data-leaving={leaving || undefined}>
      <Painting stage={0} className="g-page-art" />
      <button type="button" className="g-page-x" aria-label="关闭窗口" onClick={() => bridge.windowAction("close")}>
        <X size={16} strokeWidth={1.5} trigger="none" />
      </button>
      <div className="g-page-text">
        <BrandMark size={40} />
        <h1>
          画画时，
          <br />
          参考图就在手边
        </h1>
        <p className="g-lead">放图、找图、钉在画旁边，跟着做一遍。</p>
        <div className="g-open-go">
          <button type="button" className="g-btn is-main is-big" onClick={() => go(() => begin())}>
            开始
          </button>
          <button type="button" className="g-btn is-plain is-big" onClick={() => go(() => changeGuide({ status: "off", farewell: true, left: true }))}>
            跳过教程
          </button>
        </div>
        <div className="g-open-foot">
          <p>
            <Folder size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            <span title={`${parent}\\Kinshoko`}>
              图存在“<b>{friendly(parent)}</b>”文件夹里
            </span>
            <button
              type="button"
              className="g-link"
              onClick={() => setUi({ picker: { mode: "folder", done: (paths) => paths?.[0] && setParent(paths[0]) } })}
            >
              换个位置
            </button>
          </p>
          <p>
            <span>以前用过？</span>
            <button type="button" className="g-link" onClick={() => setUi({ welcome: true })}>
              打开原来的图库
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
