// 两张整页：学完时那张定下两项基础设置；以后从设置里打开的是五件事的清单，想重做哪件就点哪件。左边写字，右边是画到一半或画完的画。
import { ChevronRight, ImageDown, X } from "kubai-icons-react/line";
import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import { backend } from "../host/desk";
import { setUi } from "../host/ui";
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

function Finale({ onClose }: { onClose: () => void }) {
  const { guide, settings, stay } = useWorld();
  const all = STEPS.every((step) => guide.done.includes(step));
  return (
    <>
      <h1 id="g-sheet-title">{all ? "都会了，去画吧" : "先到这里，去画吧"}</h1>
      <ul className="g-keys">
        <li>
          <Key>P</Key>钉住选中的图
        </li>
        <li>
          <Key>F1</Key>截一块屏幕
        </li>
        <li>
          <Key>Esc</Key>关掉指着的钉图
        </li>
      </ul>
      <div className="g-set">
        <div>
          <span>
            <b>关闭后留在右下角</b>
            <small>{stay ? "关掉窗口，截图和钉图照常能用" : "关掉窗口就退出，钉图也收起"}</small>
          </span>
          <Switch checked={stay} label="关闭后留在右下角" onCheckedChange={(on) => change((draft) => void (draft.stay = on))} />
        </div>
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
      </div>
      <p className="g-lead">以后在左下角的齿轮里改，教程也在那里。</p>
      <div className="g-open-go">
        <button
          type="button"
          className="g-btn is-main is-big"
          onClick={() => {
            onClose();
            // 去画画，就让绘画软件到前面来；图库还开着，在任务栏上。
            setUi({ front: "paint", paint: "open" });
          }}
        >
          去画画
        </button>
      </div>
    </>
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

export function Sheet({ finale, onClose }: { finale: boolean; onClose: () => void }) {
  const stage = usePaintStage();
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
    <div ref={root} className={finale ? "g-page is-finale" : "g-page is-list"} role="dialog" aria-modal="true" aria-labelledby="g-sheet-title" tabIndex={-1}>
      <Painting stage={finale ? 5 : stage} className="g-page-art" />
      <button type="button" className="g-page-x" aria-label="关闭教程" onClick={onClose}>
        <X size={16} strokeWidth={1.5} trigger="none" />
      </button>
      <div className="g-page-text">{finale ? <Finale onClose={onClose} /> : <List onClose={onClose} />}</div>
    </div>
  );
}
