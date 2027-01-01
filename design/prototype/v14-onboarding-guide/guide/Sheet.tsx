// 清单：从设置里打开，五件事想练哪件就点哪件。最后那张小卡：定下两项基础设置。
import { ChevronRight, ImageDown, X } from "kubai-icons-react/line";
import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import { backend } from "../host/desk";
import { barBox, frameOf, ui } from "../host/ui";
import { change, STEPS, type StepId, useWorld } from "../world/store";
import { begin, resume } from "./flow";
import { Painting, usePaintStage } from "./Painting";
import { BOOKMARK } from "./text";

const Key = ({ children }: { children: ReactNode }) => <kbd className="g-key is-small">{children}</kbd>;
/** 和正式界面的开关同一个样子；外层页面没有载入正式界面的样式表，这里照着画。 */
const Switch = ({ checked, label, onCheckedChange }: { checked: boolean; label: string; onCheckedChange: (on: boolean) => void }) => (
  <button type="button" role="switch" className="g-switch" aria-checked={checked} aria-label={label} onClick={() => onCheckedChange(!checked)}>
    <i />
  </button>
);
const ROWS: Record<StepId, { title: string; how: string; key?: string }> = {
  add: { title: "把图放进来", how: "点上面的“导入”，或把图拖进窗口" },
  find: { title: "找一张图", how: "点调色盘按颜色找，或打图名" },
  pin: { title: "钉在画旁边", how: "点一张图，再按 P", key: "P" },
  shot: { title: "截一块屏幕", how: "按 F1，拖一个框，点图钉", key: "F1" },
  stay: { title: "关了再开", how: "点任务栏右边的 ^，再点图标" },
};

/** 最后那张小卡：长在教程条原来的地方，画和钉图都露着。两项都有现成的选择，不答也行。 */
export function EndCard({ onClose }: { onClose: () => void }) {
  const { settings, stay } = useWorld();
  const bar = barBox();
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape" && !ui.focusPin) onClose();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => key(event);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);
  return (
    <section
      className="g-end"
      aria-labelledby="g-end-title"
      data-nosnap=""
      style={{ left: Math.min(bar.x, Math.max(8, innerWidth - 616)), bottom: innerHeight - bar.y - bar.h, width: Math.min(608, innerWidth - 16) }}
    >
      <header>
        <h2 id="g-end-title">平时怎么打开图库，你来定</h2>
        <button type="button" className="g-quiet is-x" aria-label="关闭" onClick={onClose}>
          <X size={15} strokeWidth={1.75} trigger="none" />
        </button>
      </header>
      <div className="g-set">
        <div>
          <span>
            <b>开机启动</b>
            <small>{settings.autostart ? "开电脑后待在右下角" : "要用的时候再打开"}</small>
          </span>
          <Switch
            checked={settings.autostart}
            label="开机启动"
            onCheckedChange={(on) => {
              change((draft) => void (draft.settings = { ...draft.settings, autostart: on }));
              backend.settingsChanged();
            }}
          />
        </div>
        <div>
          <span>
            <b>关闭后留在右下角</b>
            <small>{stay ? "截图和钉图照常能用" : "关掉窗口就退出，钉图也收起"}</small>
          </span>
          <Switch checked={stay} label="关闭后留在右下角" onCheckedChange={(on) => change((draft) => void (draft.stay = on))} />
        </div>
      </div>
      <footer>
        <p>以后在图库左下角的齿轮里改，教程也在那里</p>
        <button type="button" className="g-btn is-main" onClick={onClose}>
          好了
        </button>
      </footer>
    </section>
  );
}

function List({ onClose }: { onClose: () => void }) {
  const { guide, pictures } = useWorld();
  const done = STEPS.filter((step) => guide.done.includes(step)).length;
  const all = done === STEPS.length;
  const samples = pictures.filter((one) => one.sample && !one.deletedAt).length;
  const run = (job: () => void) => () => {
    onClose();
    job();
  };
  return (
    <>
      <h1 id="g-sheet-title">新手教程</h1>
      <p className="g-lead">{done && !all ? `做过 ${done} 件，还剩 ${STEPS.length - done} 件。想练哪件就点哪件` : "想练哪件，就点哪件"}</p>
      <ul className="g-list">
        {STEPS.map((step) => (
          <li key={step} data-done={guide.done.includes(step) || undefined}>
            <button type="button" onClick={run(() => begin(step))}>
              <svg viewBox="0 0 12 17" width="17" height="24" role="img" aria-label={guide.done.includes(step) ? "做过" : "没做过"}>
                <path d={BOOKMARK} />
                {guide.done.includes(step) && <path className="g-tick" d="M3.4 6.6 5.3 8.5 8.8 4.6" />}
              </svg>
              <span>
                <b>{ROWS[step].title}</b>
                <small>{ROWS[step].how}</small>
              </span>
              {ROWS[step].key && <Key>{ROWS[step].key}</Key>}
              <ChevronRight size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <div className="g-open-go">
        {done > 0 && !all ? (
          <button type="button" className="g-btn is-main is-big" onClick={run(resume)}>
            接着做
          </button>
        ) : (
          <button type="button" className="g-btn is-main is-big" onClick={run(() => begin())}>
            从头做一遍
          </button>
        )}
        <button type="button" className="g-btn is-plain is-big" onClick={onClose}>
          关闭
        </button>
        {samples > 0 && (
          <button type="button" className="g-btn is-plain is-big g-samples" onClick={() => backend.removeSamples()}>
            <ImageDown size={15} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            移走 {samples} 张示例图
          </button>
        )}
      </div>
    </>
  );
}

/** 页里的画和画布上那张是同一张：按画布在屏幕上的位置来放，窗口边两侧接得上，不会里外各有一份。放不下就不放。 */
function useCanvasSpot() {
  useWorld();
  const frame = frameOf();
  const sheet = document.querySelector(".d-sheet")?.getBoundingClientRect();
  if (!sheet || sheet.left - frame.x < 560) return null;
  return { left: sheet.left - frame.x, top: sheet.top - frame.y, width: sheet.width, height: sheet.height };
}

export function Sheet({ onClose }: { onClose: () => void }) {
  const stage = usePaintStage();
  const { guide } = useWorld();
  const spot = useCanvasSpot();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus(), []);
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") onClose();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => key(event);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);
  return (
    <div ref={root} className="g-page is-list" role="dialog" aria-modal="true" aria-labelledby="g-sheet-title" tabIndex={-1}>
      {spot && (
        <div className="g-page-canvas" style={spot}>
          <Painting stage={guide.status === "off" ? 5 : stage} className="g-canvas-art" />
        </div>
      )}
      <button type="button" className="g-page-x" aria-label="关闭教程" onClick={onClose}>
        <X size={16} strokeWidth={1.5} trigger="none" />
      </button>
      <div className="g-page-text">
        <List onClose={onClose} />
      </div>
    </div>
  );
}
