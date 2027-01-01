// 教程条：一条固定尺寸的小窗口，贴在图库窗口下面，关掉图库它也留在原处。它有自己的地方，不盖住任何要点的东西。
// 要点哪里，由红铅笔在屏幕上圈出来；钉图挡住圈的地方时，钉图先让开。
import { Check, ChevronRight, Pin, X } from "kubai-icons-react/line";
import { type CSSProperties, useEffect, useEffectEvent, useRef, useState } from "react";
import { appWindow, bridge, focusApp } from "../host/desk";
import { pinBox } from "../host/Pins";
import { barBox, frameOf, setUi, ui as uiNow, useUi } from "../host/ui";
import { changeGuide, STEPS, useWorld, world as worldNow } from "../world/store";
import { barShown, dialogOpen, guideOn, HOLD, inView, leave, look, onWake, type Scene, skipStep, wrongKey } from "./flow";
import { Opening } from "./Opening";
import { Painting, usePaintStage } from "./Painting";
import { Pencil, type Rect } from "./Pencil";
import { Sheet } from "./Sheet";
import { BOOKMARK, NAMES } from "./text";
import "./guide.css";

const touch = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });

/** 截图三下：按 F1、拖出一个框、点图钉。图钉按钮照截图工具条上的样子画。 */
const Strip = () => (
  <ol className="g-strip">
    <li>
      <span className="g-key is-small">F1</span>
      按一下
    </li>
    <ChevronRight size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
    <li>
      <span className="g-box" aria-hidden="true">
        <i />
      </span>
      拖一个框
    </li>
    <ChevronRight size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
    <li>
      <span className="g-pinbtn">
        <Pin size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
      </span>
      点图钉
    </li>
  </ol>
);

function Progress() {
  const { guide } = useWorld();
  const now = STEPS.indexOf(guide.step);
  return (
    <span className="g-progress" role="img" aria-label={`第 ${now + 1} 件，共 ${STEPS.length} 件`}>
      {STEPS.map((step) => (
        <svg key={step} viewBox="0 0 12 17" width="11" height="15.6" data-state={guide.done.includes(step) ? "done" : step === guide.step ? "now" : "rest"} aria-hidden="true">
          <path d={BOOKMARK} />
        </svg>
      ))}
    </span>
  );
}

function Bar({ scene }: { scene: Scene }) {
  const { guide } = useWorld();
  const stage = usePaintStage();
  const box = barBox();
  const learning = guide.status === "on";
  // 刚换了一句话的那一下不认点击：手快连点两下，不会把没看过的也点掉。
  const since = useRef({ id: "", at: 0 });
  if (since.current.id !== scene.id) since.current = { id: scene.id, at: performance.now() };
  const press = (run: () => void) => () => {
    if (performance.now() - since.current.at < 450) return;
    run();
    focusApp();
  };
  return (
    <section
      className="g-bar"
      aria-label="新手教程"
      data-nosnap=""
      data-slim={box.h < 100 || undefined}
      style={{ "--x": `${box.x}px`, "--y": `${box.y}px`, width: box.w, height: box.h } as CSSProperties}
      // 点教程条不抢走图库窗口的键盘焦点，不然接着按 P 会没反应。
      onMouseDown={(event) => event.preventDefault()}
    >
      <Painting stage={stage} className="g-bar-art" />
      <div className="g-bar-text" aria-live="polite">
        <div className="g-bar-top">
          {learning && <Progress />}
          {scene.oops ? (
            <p className="g-chip is-oops" key={scene.oops}>
              {scene.oops}
            </p>
          ) : scene.note ? (
            <p className="g-chip" data-kind={scene.noteKind} key={scene.note}>
              {scene.noteKind === "done" && <Check size={13} strokeWidth={2.4} trigger="none" aria-hidden="true" />}
              {scene.note}
            </p>
          ) : (
            learning && <span className="g-bar-name">{NAMES[guide.step]}</span>
          )}
        </div>
        <div className="g-say" key={scene.id}>
          <h2>
            {scene.swatch && <i className="g-swatch" style={{ background: scene.swatch }} />}
            {scene.say}
          </h2>
          {scene.more && <p>{scene.more}</p>}
        </div>
      </div>
      <div className="g-bar-side" data-strip={scene.strip || undefined}>
        {learning && (
          <div className="g-bar-ends">
            {scene.strip && scene.buttons && (
              <button type="button" className="g-quiet" onClick={press(scene.buttons[0].run)}>
                {scene.buttons[0].text}
              </button>
            )}
            <button type="button" className="g-quiet" onClick={press(skipStep)}>
              跳过这件
            </button>
            <button type="button" className="g-quiet is-x" aria-label="收起教程" title="收起教程" onClick={press(leave)}>
              <X size={15} strokeWidth={1.75} trigger="none" />
            </button>
          </div>
        )}
        <div className="g-bar-do" key={scene.id}>
          {scene.strip && <Strip />}
          {scene.key && !scene.strip && (
            <span className="g-key" data-wrong={scene.oops?.startsWith("你按的是") || undefined} key={scene.oops ?? ""}>
              {scene.key}
            </span>
          )}
          {!scene.strip &&
            scene.buttons?.map((one) => (
              <button key={one.text} type="button" className={one.main ? "g-btn is-main" : "g-btn"} onClick={press(one.run)}>
                {one.text}
              </button>
            ))}
        </div>
      </div>
    </section>
  );
}

export function Guide() {
  const world = useWorld();
  const ui = useUi();
  const [scene, setScene] = useState<Scene | null>(null);
  const [sheetOpen, setSheet] = useState(false);
  const shown = useRef("");
  const latest = useRef<Scene | null>(null);
  const [seed, setSeed] = useState(1);
  const opening = world.guide.status === "new" && !ui.welcome && world.window === "open";
  const finale = world.guide.status === "on" && world.guide.finale && world.window === "open";
  const read = useEffectEvent(() => {
    const next = sheetOpen ? null : look();
    if (next !== HOLD) {
      latest.current = next;
      const ring = next?.ring && [next.ring.x, next.ring.y, next.ring.w, next.ring.h].map(Math.round).join();
      const mark = next ? [next.id, next.say, next.more, next.oops, next.note, ring, next.buttons?.length, next.swatch].join("|") : "";
      if (mark !== shown.current) {
        if (next?.id !== scene?.id) setSeed((n) => n + 1);
        shown.current = mark;
        setScene(next);
      }
    }
    makeWay(opening || finale || sheetOpen, latest.current?.ring ?? null);
  });
  useEffect(() => {
    // 真实界面没有“我变了”的通知，隔一小会儿看一眼；目标滚动、拖动时红圈也跟得上。
    const timer = setInterval(() => read(), 80);
    onWake(() => read());
    bridge.reopenGuide = () => {
      appWindow()?.document.querySelector<HTMLElement>("[role=dialog] button[aria-label^='关闭']")?.click();
      setSheet(true);
    };
    return () => clearInterval(timer);
  }, []);
  // 离开一阵再看，红笔重画一遍，眼睛容易找回来。
  useEffect(() => {
    if (!scene?.ring) return;
    const timer = setInterval(() => setSeed((n) => n + 1), 9000);
    return () => clearInterval(timer);
  }, [scene?.id, scene?.ring === null, scene]);
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape" && world.guide.status === "new" && ui.welcome && !ui.picker && !dialogOpen()) setUi({ welcome: false });
    if (guideOn() && !ui.capture) wrongKey(event, latest.current);
  });
  useEffect(() => {
    const own = (event: KeyboardEvent) => key(event);
    const theirs = ui.appReady ? appWindow() : null;
    addEventListener("keydown", own);
    theirs?.addEventListener("keydown", own, { capture: true });
    return () => {
      removeEventListener("keydown", own);
      theirs?.removeEventListener("keydown", own, { capture: true });
    };
  }, [ui.appReady]);
  const frame = frameOf();
  return (
    <>
      {(opening || finale || (sheetOpen && world.window === "open")) && (
        <div className="g-layer" data-nosnap="" data-max={world.maximized || undefined} style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}>
          {opening ? (
            <Opening />
          ) : (
            <Sheet
              finale={finale}
              onClose={() => {
                setSheet(false);
                if (finale) changeGuide({ status: "off", finale: false, left: false });
                setTimeout(focusApp, 0);
              }}
            />
          )}
        </div>
      )}
      {scene && !sheetOpen && barShown() && !ui.capture && (
        <>
          <Bar scene={scene} />
          <Pencil ring={scene.ring ?? null} seed={seed} />
        </>
      )}
    </>
  );
}

/** 钉图永远在最上面，所以会盖住 Kinshoko 自己的窗口。弹出窗口、教程页和红笔圈着的地方要看得清：挡着它们的钉图先隐去，用完就回来。 */
function makeWay(covered: boolean, ring: Rect | null) {
  const spots: Rect[] = [];
  if (inView() && (covered || dialogOpen())) spots.push(frameOf());
  const own = ring && worldNow.pins.some((pin) => pin.id === worldNow.guide.facts.pinned) && worldNow.guide.step === "pin" && !inView();
  if (ring && !own) spots.push(grow(ring, 10));
  const aside = worldNow.pins
    .filter((pin) => {
      const box = pinBox(pin);
      return spots.some((spot) => touch(box, spot));
    })
    .map((pin) => pin.id)
    .join();
  if (aside !== uiNow.aside) setUi({ aside });
}
