// 教程条：一条固定尺寸的小窗口，贴在图库窗口下面，关掉图库它也留在原处。它有自己的地方，不盖住任何要点的东西。
// 要点哪里，由红铅笔在屏幕上圈出来；钉图挡住圈的地方时，钉图先让开。
import { Check, X } from "kubai-icons-react/line";
import { type CSSProperties, useEffect, useEffectEvent, useRef, useState } from "react";
import { appWindow, bridge, focusApp } from "../host/desk";
import { pinBox } from "../host/Pins";
import { barBox, frameOf, setUi, ui as uiNow, useUi } from "../host/ui";
import { STEPS, type StepId, useWorld, world as worldNow } from "../world/store";
import { barShown, comeBack, dialogOpen, dismissParting, endGuide, guideOn, HOLD, inView, leave, look, onWake, type Scene, skipStep, wrongKey } from "./flow";
import { Opening } from "./Opening";
import { Painting, usePaintStage } from "./Painting";
import { Pencil, type Rect, tailOf } from "./Pencil";
import { EndCard, Sheet } from "./Sheet";
import { BOOKMARK, NAMES } from "./text";
import "./guide.css";

const touch = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });

function Progress({ step: at }: { step: StepId }) {
  const { guide } = useWorld();
  const now = STEPS.indexOf(at);
  return (
    <span className="g-progress" role="img" aria-label={`第 ${now + 1} 件，共 ${STEPS.length} 件`}>
      {STEPS.map((step) => (
        <svg key={step} viewBox="0 0 12 17" width="11" height="15.6" data-state={guide.done.includes(step) ? "done" : step === at ? "now" : "rest"} aria-hidden="true">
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
    if (performance.now() - since.current.at < 250) return;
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
          {learning && !guide.solo && <Progress step={scene.as ?? guide.step} />}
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
            learning && <span className="g-bar-name">{NAMES[scene.as ?? guide.step]}</span>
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
      <div className="g-bar-side">
        {learning && (
          <div className="g-bar-ends">
            {!scene.end && !guide.solo && (
              <button type="button" className="g-quiet" onClick={press(skipStep)}>
                跳过这件
              </button>
            )}
            <button type="button" className="g-quiet is-x" aria-label="收起教程" title="收起教程" onClick={press(leave)}>
              <X size={15} strokeWidth={1.75} trigger="none" />
            </button>
          </div>
        )}
        <div className="g-bar-do" key={scene.id}>
          {scene.key && (
            <button
              type="button"
              className="g-key"
              data-wrong={scene.oops?.startsWith("你按的是") || undefined}
              key={scene.oops ?? ""}
              aria-label={`按 ${scene.key}`}
              onClick={scene.press && press(scene.press)}
            >
              {scene.key}
            </button>
          )}
          {scene.buttons?.map((one) => (
            <button key={one.text} type="button" className={one.main ? "g-btn is-main" : "g-btn"} onClick={press(one.run)}>
              {one.text}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

/** 写在箭头尾巴上的短话。找不到目标时（图库收着），写在教程条原来的地方。 */
function Tag({ scene, left }: { scene: Scene; left: boolean }) {
  const bar = barBox();
  const tail = scene.ring && tailOf(scene.ring);
  const at = tail ?? { x: bar.x, y: bar.y, side: "below" as const };
  const style: CSSProperties =
    at.side === "left"
      ? { right: innerWidth - at.x + 4, top: at.y - 17 }
      : at.side === "right"
        ? { left: at.x + 4, top: at.y - 17 }
        : { left: Math.max(12, Math.min(at.x - 28, innerWidth - 250)), ...(at.side === "above" ? { bottom: innerHeight - at.y + 2 } : { top: at.y + 2 }) };
  return (
    <p className="g-tag" data-nosnap="" data-over={scene.id === "capture-pin" || undefined} style={style} key={scene.id}>
      {scene.id === "farewell" && !scene.ring ? "教程收起来了，以后在设置里打开" : scene.tag}
      {scene.id === "farewell" && left && worldNow.guide.step !== "add" && (
        <button type="button" onClick={comeBack}>
          接着做
        </button>
      )}
    </p>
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
  const finale = world.guide.status === "on" && world.guide.finale;
  const read = useEffectEvent(() => {
    const next = sheetOpen ? null : look();
    if (next !== HOLD) {
      latest.current = next;
      const ring = next?.ring && [next.ring.x, next.ring.y, next.ring.w, next.ring.h].map(Math.round).join();
      const mark = next ? [next.id, next.tag, next.say, next.more, next.oops, next.note, ring, next.buttons?.length, next.swatch].join("|") : "";
      if (mark !== shown.current) {
        if (next?.id !== scene?.id) setSeed((n) => n + 1);
        shown.current = mark;
        setScene(next);
      }
    }
    // 又去用图库了，最后那张小卡就收走。
    if (finale && inView()) endGuide();
    makeWay(opening || sheetOpen, latest.current?.ring ?? null);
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
  // 离开教程后的那一句不用回答：画师点了别处、按了键，就收走。
  useEffect(() => {
    if (!world.guide.farewell) return;
    const away = (event: Event) => {
      if (!(event.target as Element | null)?.closest?.(".g-tag")) dismissParting();
    };
    const pages = [window, ui.appReady ? appWindow() : null];
    for (const page of pages) for (const kind of ["pointerdown", "keydown"]) page?.addEventListener(kind, away, { capture: true });
    return () => {
      for (const page of pages) for (const kind of ["pointerdown", "keydown"]) page?.removeEventListener(kind, away, { capture: true });
    };
  }, [world.guide.farewell, ui.appReady]);
  // 在画布上落笔，就是已经去画了：最后那张小卡不用回答，自己收走。
  useEffect(() => {
    if (!finale) return;
    const draw = (event: Event) => (event.target as Element | null)?.closest?.(".d-sheet") && endGuide();
    addEventListener("pointerdown", draw, { capture: true });
    return () => removeEventListener("pointerdown", draw, { capture: true });
  }, [finale]);
  const frame = frameOf();
  return (
    <>
      {(opening || (sheetOpen && world.window === "open")) && (
        <div className="g-layer" data-nosnap="" data-max={world.maximized || undefined} style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}>
          {opening ? (
            <Opening />
          ) : (
            <Sheet
              onClose={() => {
                setSheet(false);
                setTimeout(focusApp, 0);
              }}
            />
          )}
        </div>
      )}
      {finale && !ui.capture && <EndCard onClose={endGuide} />}
      {scene && !sheetOpen && (
        <>
          {!scene.quiet && barShown() && !ui.capture && <Bar scene={scene} />}
          {(scene.quiet || !ui.capture) && <Pencil ring={scene.ring ?? null} seed={seed} over={ui.capture !== null} />}
          {scene.tag && (scene.quiet || !ui.capture) && <Tag scene={scene} left={world.guide.left && world.guide.status === "off"} />}
        </>
      )}
    </>
  );
}

/** 钉图永远在最上面，所以会盖住 Kinshoko 自己的窗口。弹出窗口、教程页和红笔圈着的地方要看得清：挡着它们的钉图先隐去，用完就回来。 */
function makeWay(covered: boolean, ring: Rect | null) {
  const spots: Rect[] = [];
  const booting = worldNow.window === "open" && !!appWindow()?.document.querySelector(".startup-splash");
  if (inView() && (covered || booting || dialogOpen())) spots.push(frameOf());
  const card = document.querySelector(".g-end")?.getBoundingClientRect();
  if (card) spots.push({ x: card.x, y: card.y, w: card.width, h: card.height });
  // 正在图库里放图、找图、挑图时，以前钉的图别压在上面；刚钉下的那张留着，不然像没钉上。
  const { step, facts } = worldNow.guide;
  const wall = guideOn() && inView() && (step === "add" || step === "find" || (step === "pin" && !facts.pinned)) ? frameOf() : null;
  const own = ring && worldNow.pins.some((pin) => pin.id === worldNow.guide.facts.pinned) && worldNow.guide.step === "pin" && !inView();
  if (ring && !own) spots.push(grow(ring, 10));
  const aside = worldNow.pins
    .filter((pin) => {
      const box = pinBox(pin);
      return spots.some((spot) => touch(box, spot)) || (wall !== null && pin.id !== uiNow.focusPin && touch(box, wall));
    })
    .map((pin) => pin.id)
    .join();
  if (aside !== uiNow.aside) setUi({ aside });
}
