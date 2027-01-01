// 教程画在 Kinshoko 窗口里面：一层盖在界面上、不拦鼠标的图层，只有卡片自己能点。
import { ChevronRight, Pin, X } from "kubai-icons-react/line";
import { type CSSProperties, type ReactNode, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { bridge, focusApp, appWindow } from "../host/desk";
import { pinBox } from "../host/Pins";
import { frameOf, useUi } from "../host/ui";
import { changeGuide, STEPS, useWorld } from "../world/store";
import { goOn, guideOn, leave, look, onWake, passing, type Scene, skipStep, wrongKey } from "./flow";
import { Opening } from "./Opening";
import { Pencil, type Rect } from "./Pencil";
import { Sheet } from "./Sheet";
import { BOOKMARK, NAMES } from "./text";
import "./guide.css";

const hit = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const grow = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });

/** 卡片放哪里：挨着目标、不盖目标、不盖钉图、整张在窗口里。实在没有地方就放左下角。 */
function place(ring: Rect | null, size: { w: number; h: number }, area: { w: number; h: number }, avoid: Rect[], near: Rect | null) {
  const edge = 16;
  const inside = (x: number, y: number) => ({
    x: Math.min(Math.max(x, edge), area.w - size.w - edge),
    y: Math.min(Math.max(y, edge), area.h - size.h - edge),
  });
  const around = ring ?? near;
  const spots: { x: number; y: number }[] = [];
  if (around) {
    const gap = ring ? 52 : 28;
    const mid = { x: around.x + around.w / 2, y: around.y + around.h / 2 };
    const top = Math.min(around.y, mid.y - 40);
    spots.push(
      inside(mid.x - size.w / 2, around.y + around.h + gap),
      inside(mid.x - size.w * 0.85, around.y + around.h + gap),
      inside(mid.x - size.w * 0.15, around.y + around.h + gap),
      inside(around.x + around.w + gap, top),
      inside(around.x - gap - size.w, top),
      inside(mid.x - size.w / 2, around.y - gap - size.h),
    );
  }
  if (ring && avoid.length) {
    // 目标下面还有一排要看的东西：放到它们底下。
    const below = Math.max(...avoid.filter((one) => one.x < ring.x + ring.w && one.x + one.w > ring.x).map((one) => one.y + one.h), ring.y + ring.h);
    spots.push(inside(ring.x + ring.w / 2 - size.w / 2, below + 28));
  }
  spots.push(inside(area.w, area.h - 90), inside(108, area.h), inside(area.w, 120), inside(area.w / 2 - size.w / 2, area.h - 110));
  const cost = (spot: { x: number; y: number }, index: number) => {
    const box = { ...spot, ...size };
    return (ring ? hit(box, grow(ring, 14)) * 60 : 0) + avoid.reduce((sum, one) => sum + hit(box, one) * 8, 0) + index * 40;
  };
  return spots.map((spot, index) => ({ spot, cost: cost(spot, index) })).sort((a, b) => a.cost - b.cost)[0].spot;
}
/** 从卡片边上指向圈的边上。 */
function between(card: Rect, ring: Rect): [[number, number], [number, number]] {
  const goal = grow(ring, 15);
  const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
  const middle: [number, number] = [goal.x + goal.w / 2, goal.y + goal.h / 2];
  const gaps = { down: card.y - (goal.y + goal.h), up: goal.y - (card.y + card.h), right: card.x - (goal.x + goal.w), left: goal.x - (card.x + card.w) };
  const [way] = Object.entries(gaps).sort((a, b) => b[1] - a[1])[0];
  if (way === "down" || way === "up") {
    const x = clamp(middle[0] + 26, card.x + 28, card.x + card.w - 28);
    const end: [number, number] = [clamp(x, goal.x + 8, goal.x + goal.w - 8), way === "down" ? goal.y + goal.h : goal.y];
    if (goal.w < 90) end[0] = middle[0];
    return [[x, way === "down" ? card.y - 4 : card.y + card.h + 4], end];
  }
  const y = clamp(middle[1] + 20, card.y + 24, card.y + card.h - 24);
  const end: [number, number] = [way === "right" ? goal.x + goal.w : goal.x, goal.h < 90 ? middle[1] : clamp(y, goal.y + 8, goal.y + goal.h - 8)];
  return [[way === "right" ? card.x - 4 : card.x + card.w + 4, y], end];
}

function KeyCap({ children, wrong }: { children: ReactNode; wrong: boolean }) {
  return (
    <span className="g-key" data-wrong={wrong || undefined} key={String(wrong)}>
      {children}
    </span>
  );
}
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
      拖出一个框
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
    <span className="g-progress" role="img" aria-label={`第 ${now + 1} 件，共 ${STEPS.length} 件：${NAMES[guide.step]}`}>
      {STEPS.map((step) => (
        <svg key={step} viewBox="0 0 12 17" width="12" height="17" data-state={guide.done.includes(step) ? "done" : step === guide.step ? "now" : "rest"} aria-hidden="true">
          <path d={BOOKMARK} />
        </svg>
      ))}
    </span>
  );
}

function Card({ scene, area, pins, seed }: { scene: Scene; area: { w: number; h: number }; pins: Rect[]; seed: number }) {
  const { guide } = useWorld();
  const root = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ w: 304, h: 170 });
  useLayoutEffect(() => {
    const node = root.current!;
    const measure = () => setSize((old) => (old.w === node.offsetWidth && old.h === node.offsetHeight ? old : { w: node.offsetWidth, h: node.offsetHeight }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  const ring = scene.ring ?? null;
  const moving = scene.id === "pin-move" || scene.id === "pin-size" ? pins[pins.length - 1] : null;
  const placed = place(ring, size, area, [...pins, ...(scene.clear ?? [])], moving);
  // 夸一句的时候留在原地，不满屏跑。
  const last = useRef<{ x: number; y: number } | null>(null);
  const stay = scene.good && last.current && !pins.some((pin) => hit({ ...last.current!, ...size }, pin) > 0) ? last.current : null;
  const spot = stay ?? placed;
  useLayoutEffect(() => {
    last.current = spot;
  });
  const box = { ...spot, ...size };
  const learning = guide.status === "on";
  const long = learning && !scene.good;
  return (
    <>
      <Pencil ring={ring ?? moving} line={ring ? between(box, ring) : moving ? between(box, moving) : null} seed={seed} />
      <section
        ref={root}
        className="g-card"
        aria-label="新手教程"
        data-good={scene.good || undefined}
        style={{ "--x": `${spot.x}px`, "--y": `${spot.y}px` } as CSSProperties}
        // 点卡片不抢走主窗口的键盘焦点，不然接着按 P 会没反应。
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => (scene.good ? goOn() : undefined)}
      >
        {learning && (
          <header>
            <Progress />
            <span>{NAMES[scene.step ?? guide.step]}</span>
            <button type="button" aria-label="退出教程" title="退出教程" onClick={leave}>
              <X size={15} strokeWidth={1.75} trigger="none" />
            </button>
          </header>
        )}
        <div className="g-body" key={scene.id} aria-live="polite">
          {scene.oops ? <p className="g-oops">{scene.oops}</p> : scene.back && <p className="g-oops is-back">接着上次的做</p>}
          <div className="g-main">
            {scene.key && !scene.strip && <KeyCap wrong={scene.oops?.startsWith("你按的是") ?? false}>{scene.key}</KeyCap>}
            <h2>
              {scene.swatch && <i className="g-swatch" style={{ background: scene.swatch }} />}
              {scene.say}
            </h2>
          </div>
          {scene.strip && <Strip />}
          {scene.more && <p className="g-more">{scene.more}</p>}
          {scene.buttons && (
            <div className="g-buttons">
              {scene.buttons.map((one) => (
                <button key={one.text} type="button" className={one.main ? "g-btn is-main" : "g-btn"} onClick={() => (one.run(), focusApp())}>
                  {one.text}
                </button>
              ))}
            </div>
          )}
        </div>
        {long && (
          <footer>
            <button type="button" onClick={skipStep}>
              跳过这一件
            </button>
          </footer>
        )}
      </section>
    </>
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
  const read = useEffectEvent(() => {
    const next = look();
    latest.current = next;
    const ring = next?.ring && [next.ring.x, next.ring.y, next.ring.w, next.ring.h].map(Math.round).join();
    const mark = next ? [next.id, next.say, next.more, next.oops, next.back, ring, next.buttons?.length].join("|") : "";
    if (mark === shown.current) return;
    if (next?.id !== scene?.id) setSeed((n) => n + 1);
    shown.current = mark;
    setScene(next);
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
    if (!scene || scene.good) return;
    const timer = setInterval(() => setSeed((n) => n + 1), 9000);
    return () => clearInterval(timer);
  }, [scene?.id, scene?.good, scene]);
  const key = useEffectEvent((event: KeyboardEvent) => {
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
  if (world.window !== "open") return null;
  const frame = frameOf();
  const opening = world.guide.status === "new" && !ui.welcome;
  const pins = world.pinsHidden
    ? []
    : world.pins.map((pin) => {
        const box = pinBox(pin);
        return { x: box.x - frame.x, y: box.y - frame.y, w: box.w, h: box.h };
      });
  const finale = world.guide.status === "on" && world.guide.finale;
  return (
    <div
      className="g-layer"
      data-nosnap=""
      data-max={world.maximized || undefined}
      data-capturing={ui.capture !== null || undefined}
      style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
    >
      {opening && <Opening />}
      {(finale || sheetOpen) && (
        <Sheet
          finale={finale}
          onClose={() => {
            setSheet(false);
            passing.cheer = null;
            if (finale) changeGuide({ status: "off", finale: false, left: false });
            setTimeout(focusApp, 0);
          }}
        />
      )}
      {scene && !sheetOpen && !finale && !opening && <Card scene={scene} area={frame} pins={pins} seed={seed} />}
    </div>
  );
}
