// 五件事的清单：学完时出现一次；以后从设置里打开的也是它，想重做哪件就点哪件。
import { Check, ImageDown, Palette, X } from "kubai-icons-react/line";
import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import { AppIcon } from "../host/Taskbar";
import { backend } from "../host/desk";
import { STEPS, type StepId, useWorld } from "../world/store";
import { begin, resume } from "./flow";
import { BOOKMARK } from "./text";

const Key = ({ children }: { children: ReactNode }) => <kbd className="g-key is-small">{children}</kbd>;
const ROWS: Record<StepId, { title: string; how: ReactNode }> = {
  add: {
    title: "把图放进来",
    how: (
      <>
        <Key>Ctrl</Key>
        <Key>O</Key>
        <span>或把图拖进窗口</span>
      </>
    ),
  },
  find: {
    title: "按颜色找图",
    how: (
      <>
        <span className="g-tool">
          <Palette size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
        </span>
        <span>搜索框里的调色盘</span>
      </>
    ),
  },
  pin: {
    title: "钉在画旁边",
    how: (
      <>
        <Key>P</Key>
        <span>选中图再按。关掉按</span>
        <Key>Esc</Key>
      </>
    ),
  },
  shot: {
    title: "截一块屏幕",
    how: (
      <>
        <Key>F1</Key>
        <span>拖出一个框，点图钉</span>
      </>
    ),
  },
  stay: {
    title: "关掉窗口再打开",
    how: (
      <>
        <AppIcon size={24} />
        <span>在右下角的 ^ 里</span>
      </>
    ),
  },
};

export function Sheet({ finale, onClose }: { finale: boolean; onClose: () => void }) {
  const { guide, pictures } = useWorld();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus(), []);
  const done = STEPS.filter((step) => guide.done.includes(step)).length;
  const all = done === STEPS.length;
  const samples = pictures.filter((one) => one.sample && !one.deletedAt).length;
  const run = (job: () => void) => () => {
    onClose();
    job();
  };
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => key(event);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);
  return (
    <div className="g-veil" onPointerDown={(event) => event.target === event.currentTarget && !finale && onClose()}>
      <div ref={root} className="g-sheet" role="dialog" aria-modal="true" aria-labelledby="g-sheet-title" tabIndex={-1}>
        <header>
          <h2 id="g-sheet-title">{finale ? (all ? "五件事都会了，去画吧" : "先到这里，去画吧") : "新手教程"}</h2>
          <p>{finale ? "忘了就回来看：设置，通用，新手教程" : done && !all ? `做过 ${done} 件，还剩 ${STEPS.length - done} 件` : "想练哪件，就点哪件"}</p>
          <button type="button" className="g-x" aria-label="关闭" onClick={onClose}>
            <X size={16} strokeWidth={1.75} trigger="none" />
          </button>
        </header>
        <ul>
          {STEPS.map((step, index) => (
            <li key={step} data-done={guide.done.includes(step) || undefined} style={{ animationDelay: `${index * 50}ms` }}>
              <svg viewBox="0 0 12 17" width="18" height="25" aria-hidden="true">
                <path d={BOOKMARK} />
                {guide.done.includes(step) && <path className="g-tick" d="M3.4 6.6 5.3 8.5 8.8 4.6" />}
              </svg>
              <b>{ROWS[step].title}</b>
              <span className="g-how">{ROWS[step].how}</span>
              <button type="button" className="g-btn" onClick={run(() => begin(step))} aria-label={`${guide.done.includes(step) ? "再做一遍" : "做一遍"}：${ROWS[step].title}`}>
                {guide.done.includes(step) ? "再做一遍" : "做一遍"}
              </button>
            </li>
          ))}
        </ul>
        <footer>
          {samples > 0 && (
            <button type="button" className="g-btn is-plain" onClick={() => backend.removeSamples()}>
              <ImageDown size={15} strokeWidth={1.75} trigger="none" aria-hidden="true" />
              移走 {samples} 张示例图
            </button>
          )}
          <i />
          {!finale && (all || !done) && (
            <button type="button" className="g-btn" onClick={run(() => begin())}>
              从头做一遍
            </button>
          )}
          {!finale && done > 0 && !all ? (
            <button type="button" className="g-btn is-main" onClick={run(resume)}>
              接着做
            </button>
          ) : (
            <button type="button" className="g-btn is-main" onClick={onClose}>
              {finale ? (
                <>
                  <Check size={15} strokeWidth={2} trigger="none" aria-hidden="true" />
                  开始用
                </>
              ) : (
                "关闭"
              )}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
