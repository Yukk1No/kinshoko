// 原型条：页面底部中间的一条小栏，切日间 / 夜间、正常 / 窄窗口、要不要演示失败，和一张“试试这些”的清单。
// 只属于原型，不是要做进程序的界面。
import { useEffect, useState } from "react";
import { failing } from "./data";

type Theme = "light" | "dark";
const STEPS = [
  "左下有勾的作品已收进图库：悬停点右下的心，只加 pixiv 收藏",
  "左下没勾的作品：点心，pixiv 收藏和收进图库一次做完",
  "点实心的心取消收藏：提示里能撤销，也能顺手“也移到回收站”",
  "去“我的收藏”：悬停实心心，左边的箭头把图收进图库",
  "“我的收藏”切到“未收进图库”，Ctrl+A 全选，点“收进图库”",
  "“我的收藏”打开“同步到图库”，选“全部”，看后台收以前的收藏",
  "已收进图库的作品右键“在图库里查看”：不要的图在图库里删",
  "左下写着“动图”的作品：心形照常能点，但收不进图库",
  "左下写着“✓ 1/3”的一摞：打开托盘，悬停一页点箭头只收这一页；勾选两页，看底部操作栏",
  "双击一摞看大图：底部 Dock 一格管整件作品，一格管这一页",
  "单击作品按 I 看详情：心形按钮 + 🔗 图库名",
  "去“榜单”：切日榜、周榜、月榜，切全年龄、R-18，打开“同步到图库”",
  "Ctrl 多选七八件点“收藏”，看失败提示和中途停下",
  "把下面的“登录”切到“失效”，再点收藏",
  "进一位已关注的画师：顶栏选新作收进哪个图库；切窄窗口和夜间",
];

export function ProtoBar() {
  const [theme, setTheme] = useState<Theme>(() => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const [narrow, setNarrow] = useState(false);
  const [fail, setFail] = useState(failing.on);
  const [expired, setExpired] = useState(failing.expired);
  // 提示里点“重新登录”也会改这个开关。
  useEffect(() => {
    const t = setInterval(() => setExpired(failing.expired), 400);
    return () => clearInterval(t);
  }, []);
  const [open, setOpen] = useState(true);
  const [done, setDone] = useState<Set<number>>(new Set());
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    document.documentElement.dataset.protoNarrow = narrow ? "1" : "";
  }, [narrow]);
  return (
    <div className="proto-bar" aria-label="原型设置">
      {open && (
        <ol className="proto-steps" aria-label="试试这些">
          {STEPS.map((s, i) => (
            <li key={s}>
              <label>
                <input
                  type="checkbox"
                  checked={done.has(i)}
                  onChange={() =>
                    setDone((d) => {
                      const n = new Set(d);
                      if (n.has(i)) n.delete(i);
                      else n.add(i);
                      return n;
                    })
                  }
                />
                {s}
              </label>
            </li>
          ))}
        </ol>
      )}
      <div className="proto-bar-row">
        <span className="proto-tag">原型</span>
        <Pair label="主题" value={theme} options={[["light", "日间"], ["dark", "夜间"]]} onChange={setTheme} />
        <Pair label="窗口" value={narrow ? "n" : "w"} options={[["w", "正常"], ["n", "窄"]]} onChange={(v) => setNarrow(v === "n")} />
        <Pair
          label="失败演示"
          value={fail ? "on" : "off"}
          options={[["on", "开"], ["off", "关"]]}
          onChange={(v) => {
            failing.on = v === "on";
            setFail(failing.on);
          }}
        />
        <Pair
          label="登录"
          value={expired ? "x" : "ok"}
          options={[["ok", "正常"], ["x", "失效"]]}
          onChange={(v) => {
            failing.expired = v === "x";
            setExpired(failing.expired);
          }}
        />
        <button type="button" className="proto-link" onClick={() => setOpen((o) => !o)}>
          {open ? "收起清单" : "试试这些"}
        </button>
      </div>
    </div>
  );
}

function Pair<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <span className="proto-pair" role="group" aria-label={label}>
      <span className="proto-pair-label">{label}</span>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </span>
  );
}
