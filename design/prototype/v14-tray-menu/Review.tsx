// 看图用的控制条，不是设计的一部分。?review=0 收起。
import { useState } from "react";
import type { Options } from "./App";

const ROWS: [keyof Options, string, [string | number, string][]][] = [
  ["menu", "菜单", [["new", "小桌面"], ["native", "原生重排"], ["now", "现状"]]],
  ["theme", "Kinshoko", [["light", "日间"], ["dark", "夜间"]]],
  ["shell", "任务栏颜色", [["light", "浅"], ["dark", "深"]]],
  ["bar", "任务栏位置", [["bottom", "下"], ["top", "上"], ["left", "左"], ["right", "右"]]],
  ["screen", "屏幕", [["fill", "铺满"], ["960x540", "1080p 200%"], ["dual", "两台"]]],
  ["icon", "图标", [["bar", "任务栏里"], ["overflow", "“^”里"]]],
  ["pins", "钉图", [["some", "4 张"], ["many", "9 张"], ["tucked", "已收起"], ["none", "没有"]]],
  ["clip", "剪贴板", [["image", "有图"], ["none", "没有图"]]],
  ["safe", "安全模式", [["off", "关"], ["on", "开"]]],
  ["news", "新图", [[0, "0"], [3, "3"], [12, "12"], [128, "128"]]],
  ["keys", "快捷键", [["default", "默认"], ["custom", "改过"], ["none", "清掉"]]],
  ["quitting", "退出", [["no", "平时"], ["yes", "备份中"]]],
  ["lang", "语言", [["zh", "中文"], ["en", "英文"]]],
];

export function Review({ o, set, running, restart }: { o: Options; set: (next: Partial<Options>) => void; running: boolean; restart: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="rv">
      <button type="button" className="rv-head" onClick={() => setOpen((v) => !v)}>
        {open ? "收起控制条" : "原型控制条"}
      </button>
      {open && <p>右键点任务栏右侧的 Kinshoko 图标。单击图标打开主窗口。</p>}
      {open &&
        ROWS.map(([key, name, values]) => (
          <div key={key} className="rv-row">
            <span>{name}</span>
            {values.map(([value, label]) => (
              <button key={value} type="button" data-on={o[key] === value || undefined} onClick={() => set({ [key]: value })}>
                {label}
              </button>
            ))}
          </div>
        ))}
      {!running && (
        <button type="button" className="rv-restart" onClick={restart}>
          已退出，重新启动 Kinshoko
        </button>
      )}
    </div>
  );
}
