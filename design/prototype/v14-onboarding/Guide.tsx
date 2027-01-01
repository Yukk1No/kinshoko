// 新手教程的主线：一个镜头、一张画、五段。状态全在内存里。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Check } from "kubai-icons-react/line";
import { BrandMark } from "../../../src/ui/BrandMark";
import { WinCtrls } from "../../../src/ui/WinCtrls";
import { roughEdge } from "./brush";
import { camera, layout, NARROW, useViewport, type Focus, type Layout } from "./camera";
import { Beacon, Capture, Pin, Taskbar, Web, type Frame, type PinData, type Rect } from "./Desk";
import { centreOf, Ghost, type Hand } from "./Ghost";
import { MiniLibrary } from "./MiniLibrary";
import { instant, pause } from "./motion";
import { PaintApp } from "./PaintApp";
import { Painting } from "./Painting";
import { DonePanel, GatherPanel, IndexPanel, OpenPanel, PlacePanel, StayPanel } from "./panels";
import { artUrl, LINE, PART, SAMPLES, SCENE, stageOf, type Guide as State, type Sample, type Settings, type Step } from "./state";
import { Monitor, StayLens, type StayMoment } from "./Stay";
import { Talk } from "./Talk";
import { T } from "./text";

const WANTED = ["猫", "看书"];
const COZY = "a44";
/** 树在那张网页图里占的一块（比例）：演示时框它，直接跳看时也从这里裁。 */
const TREE = { x: 0.01, y: 0.02, w: 0.62, h: 0.95 };
const WEB_TREE = { w: 1.16, h: 1 };

type Scene = {
  arrived: number;
  filters: string[];
  saving: boolean;
  saved: boolean;
  selected: string | null;
  pins: PinData[];
  capturing: boolean;
  frame: Frame | null;
};

const cozyPin = (desk: Layout, from?: Rect): PinData => {
  const to = { ...desk.pin, h: desk.pin.w / 1.717 };
  return { id: "cozy", from: from ?? to, to, source: artUrl("pin-cozy") };
};
/** 网页里那棵树在桌面上的位置（与 onboarding.css 的 .g-web 排版一致，直接量出来更准，这里只给跳看时用）。 */
const treePin = (desk: Layout, rect?: Rect, picture?: Rect): PinData => {
  const size = 220;
  const from = rect ?? { x: TREE.x * WEB_TREE.w * size, y: TREE.y * size, w: TREE.w * WEB_TREE.w * size, h: TREE.h * size };
  const top = desk.pin.y + desk.pin.w / 1.717 + 16;
  const h = Math.min(desk.H * 0.505, desk.H - 40 - 16 - top, (desk.pin.w * from.h) / from.w);
  const to = { x: desk.pin.x, y: top, w: (h * from.w) / from.h, h };
  const whole = picture ?? { x: 0, y: 0, w: WEB_TREE.w * size, h: size };
  return {
    id: "tree",
    from: rect ?? to,
    to,
    source: artUrl("web-tree"),
    crop: { x: (whole.x - from.x) / from.w, y: (whole.y - from.y) / from.h, w: whole.w / from.w, h: whole.h / from.h },
  };
};

function sceneOf({ step, phase }: Pick<State, "step" | "phase">, desk: Layout): Scene {
  const at = LINE.indexOf(step as "open");
  const finished = phase === "done";
  const after = (name: Step) => at > LINE.indexOf(name as "open") || (step === name && finished);
  return {
    arrived: at > 2 || (step === "gather" && finished) ? SAMPLES.length : step === "gather" && phase === "mid" ? 17 : 0,
    filters: after("find") ? WANTED : [],
    saving: false,
    saved: after("save"),
    selected: null,
    pins: step === "close" ? [cozyPin(desk)] : [...(after("pin") ? [cozyPin(desk)] : []), ...(after("snap") ? [treePin(desk)] : [])],
    capturing: step === "snap" && phase === "mid",
    frame: null,
  };
}

const EDGE = roughEdge();
const TITLED: Step[] = ["find", "save", "pin", "snap"];

export function Guide({
  guide,
  change,
  onEnter,
  children,
}: {
  guide: State;
  change: (next: Partial<State>) => void;
  /** 离开教程，进正式程序。 */
  onEnter: (notice: State["notice"]) => void;
  /** 关闭窗口之后的桌面上，右下角那张卡。 */
  children?: React.ReactNode;
}) {
  const view = useViewport();
  const { step, phase } = guide;
  const desk = useMemo(() => layout(view, step === "close"), [view, step]);
  const narrow = view.vw < NARROW;
  const [scene, setScene] = useState(() => sceneOf(guide, desk));
  const patch = useCallback((next: Partial<Scene>) => setScene((now) => ({ ...now, ...next })), []);
  const [own, setOwn] = useState<Sample[]>([]);
  const [moment, setMoment] = useState<StayMoment>("open");
  const [demo, setDemo] = useState(false);
  const hand = useRef<Hand>(null);
  const world = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLImageElement>(null);
  const live = useRef({ scene, step, phase });
  live.current = { scene, step, phase };

  const focus: Focus = step === "pin" && phase === "done" ? "canvas" : step === "snap" ? (phase === "done" ? "canvas" : "web") : "library";
  const shot = camera(step, view, desk, focus);
  const practice = TITLED.includes(step);

  const go = useCallback(
    (to: Step, state: State["phase"] = "todo") => {
      hand.current?.hide();
      setDemo(false);
      setMoment("open");
      const next = sceneOf({ step: to, phase: state }, layout({ vw: innerWidth, vh: innerHeight }, to === "close"));
      // 钉好的图接着用画师摆的位置。
      setScene((now) => ({ ...next, pins: next.pins.map((pin) => now.pins.find(({ id }) => id === pin.id) ?? pin) }));
      change({ step: to, phase: state });
    },
    [change],
  );
  const finish = useCallback(() => change({ phase: "done" }), [change]);
  const forward = () => {
    if (guide.single) return go("index");
    const next = LINE[LINE.indexOf(step as "open") + 1];
    go(next);
  };
  const back = () => (guide.single ? go("index") : go(LINE[LINE.indexOf(step as "open") - 1], "done"));

  /** 屏幕上的一块，换算成桌面自己的坐标。 */
  const onDesk = (element: Element | null | undefined): Rect | undefined => {
    if (!element || !world.current) return;
    const box = element.getBoundingClientRect();
    const origin = world.current.getBoundingClientRect();
    return { x: (box.left - origin.left) / shot.k, y: (box.top - origin.top) / shot.k, w: box.width / shot.k, h: box.height / shot.k };
  };

  const filter = (filters: string[]) => {
    patch({ filters });
    if (live.current.step === "find" && WANTED.every((tag) => filters.includes(tag))) finish();
  };
  const pinImage = (id: string) => {
    if (live.current.step !== "pin" || live.current.phase === "done") return;
    const from = onDesk(document.querySelector(`[data-target="card-${id}"] img`));
    const sample = SAMPLES.find((one) => one.id === id)!;
    const to = { ...desk.pin, h: Math.min((desk.pin.w * sample.h) / sample.w, desk.H * 0.42) };
    to.w = (to.h * sample.w) / sample.h;
    patch({ pins: [id === COZY ? cozyPin(desk, from) : { id: "cozy", from: from ?? to, to, source: artUrl(id) }] });
    finish();
  };
  const capture = () => {
    if (live.current.step === "close") return patch({ capturing: true, frame: null });
    if (live.current.step !== "snap" || live.current.phase === "done") return;
    patch({ capturing: true, frame: null });
    change({ phase: "mid" });
  };
  const cancelCapture = () => {
    patch({ capturing: false, frame: null });
    if (live.current.step === "snap") change({ phase: "todo" });
  };
  const pinFrame = () => {
    const rect = live.current.scene.frame?.rect;
    if (!rect) return;
    const pin = treePin(desk, rect, onDesk(tree.current));
    setScene((now) => ({ ...now, capturing: false, frame: null, pins: [...now.pins.filter(({ id }) => id !== "tree"), pin] }));
    if (live.current.step === "snap") finish();
  };

  // 键盘：练习里要按的键真的能按。
  const keys = useRef({ pinImage, capture, cancelCapture, pinFrame });
  keys.current = { pinImage, capture, cancelCapture, pinFrame };
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const { scene, step } = live.current;
      if (event.key === "F1") {
        event.preventDefault();
        keys.current.capture();
      } else if (event.key === "Escape" && scene.capturing) {
        event.preventDefault();
        if (scene.frame) patch({ frame: null });
        else keys.current.cancelCapture();
      } else if ((event.key === "Enter" || event.key === "F3") && scene.frame && !scene.frame.held) {
        event.preventDefault();
        keys.current.pinFrame();
      } else if (event.code === "KeyP" && step === "pin" && scene.selected && !event.ctrlKey && !event.metaKey && !event.altKey) keys.current.pinImage(scene.selected);
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [patch]);

  // 导入：图一张张落进小窗。
  const importing = useRef(0);
  const take = async (from: "sample" | "folder" | "eagle" | Sample[]) => {
    const mine = Array.isArray(from) ? from : [];
    setOwn(mine);
    const total = mine.length || SAMPLES.length;
    const run = ++importing.current;
    patch({ arrived: 0 });
    change({ phase: "mid", imported: from !== "sample" });
    for (let count = 1; count <= total; count++) {
      await pause(total > 12 ? 46 : 160);
      if (run !== importing.current || live.current.step !== "gather") return;
      patch({ arrived: count });
    }
    await pause(500);
    if (run === importing.current && live.current.step === "gather") finish();
  };

  // 演示：指针替画师做一遍，做完停在做好的样子。
  const playing = useRef(0);
  const play = async () => {
    const run = ++playing.current;
    const here = live.current.step;
    const gone = () => run !== playing.current || live.current.step !== here;
    const ghost = hand.current!;
    const click = async (target: string) => {
      const to = centreOf(target);
      if (!to || gone()) return;
      await ghost.move(to);
      await ghost.press();
    };
    setDemo(true);
    ghost.show({ x: view.vw * 0.5, y: view.vh * 0.8 });
    await pause(260);
    if (here === "find") {
      const missing = WANTED.filter((tag) => !live.current.scene.filters.includes(tag));
      for (const tag of missing) {
        await click(`tag-${tag}`);
        if (gone()) return;
        filter([...live.current.scene.filters, tag]);
        await pause(620);
      }
    }
    if (here === "save") {
      if (!live.current.scene.saving) await click("count");
      if (gone()) return;
      patch({ saving: true });
      await pause(420);
      await click("save");
      if (gone()) return;
      patch({ saving: false, saved: true });
      finish();
    }
    if (here === "pin") {
      await click(`card-${COZY}`);
      if (gone()) return;
      patch({ selected: COZY });
      await ghost.key("P");
      if (gone()) return;
      keys.current.pinImage(COZY);
      await pause(1100);
    }
    if (here === "snap") {
      await ghost.key("F1");
      if (gone()) return;
      patch({ capturing: true, frame: null });
      change({ phase: "mid" });
      await pause(300);
      const box = tree.current!.getBoundingClientRect();
      const origin = world.current!.getBoundingClientRect();
      const a = { x: box.left + box.width * TREE.x, y: box.top + box.height * TREE.y };
      const b = { x: a.x + box.width * TREE.w, y: a.y + box.height * TREE.h };
      const flat = (x: number, y: number) => ({ x: (x - origin.left) / shot.k, y: (y - origin.top) / shot.k });
      await ghost.move(a);
      await ghost.move(b, 900, (at) => {
        if (gone()) return;
        const from = flat(a.x, a.y);
        const to = flat(at.x, at.y);
        patch({ frame: { held: true, rect: { x: from.x, y: from.y, w: Math.max(1, to.x - from.x), h: Math.max(1, to.y - from.y) } } });
      });
      if (gone()) return;
      setScene((now) => ({ ...now, frame: now.frame && { ...now.frame, held: false } }));
      await pause(350);
      await click("capture-pin");
      if (gone()) return;
      keys.current.pinFrame();
      await pause(900);
    }
    if (gone()) return;
    ghost.hide();
    setDemo(false);
  };

  // 直接打开“框好了”那一幕时，量出树的位置再画框。
  // biome-ignore lint: 只在打开时跑一次
  useLayoutEffect(() => {
    if (new URLSearchParams(location.search).get("at") !== "snap-mid") return;
    const timer = setInterval(() => {
      const box = onDesk(tree.current);
      if (!box || box.w < 50) return;
      clearInterval(timer);
      patch({ frame: { held: false, rect: { x: box.x + box.w * TREE.x, y: box.y + box.h * TREE.y, w: box.w * TREE.w, h: box.h * TREE.h } } });
    }, 400);
    return () => clearInterval(timer);
  }, []);

  // 常驻：改哪个开关，就演一遍会怎样。
  const acting = useRef(0);
  const act = async (which: "close" | "boot", settings: Settings) => {
    const run = ++acting.current;
    const gone = () => run !== acting.current || live.current.step !== "stay";
    if (which === "close") {
      setMoment("open");
      await pause(700);
      if (gone()) return;
      const x = centreOf("close");
      if (x && !narrow) {
        hand.current!.show({ x: x.x - 140, y: x.y + 120 });
        await hand.current!.move(x, 700);
        if (gone()) return;
        await hand.current!.press();
        hand.current!.hide();
      }
      if (gone()) return;
      setMoment(settings.stay ? "closed" : "quit");
    } else {
      hand.current!.hide();
      setMoment("dark");
      await pause(900);
      if (gone()) return;
      setMoment(settings.boot ? "boot" : "bare");
    }
  };
  // biome-ignore lint: 只在走到这一步时自动演一次
  useEffect(() => {
    if (step !== "stay") return;
    const timer = setTimeout(() => void act(SCENE === "stay-boot" ? "boot" : "close", guide.settings), instant() ? 0 : 1000);
    return () => clearTimeout(timer);
  }, [step]);

  const showLibrary =
    step === "gather" || step === "find" || step === "save" || (step === "pin" && phase !== "done") || (step === "stay" && moment === "open");
  const showWeb = step === "snap" && phase !== "done";
  const dimmed = step === "stay" && moment === "dark";
  const pinsGone = step === "stay" && (moment === "quit" || moment === "bare" || moment === "dark");
  const resident = step === "stay" ? ["open", "closed", "boot"].includes(moment) : true;
  const target = demo
    ? null
    : step === "find" && phase === "todo"
      ? scene.filters.includes("猫")
        ? "tag-看书"
        : "tag-猫"
      : step === "save" && phase === "todo"
        ? scene.saving
          ? "save"
          : "count"
        : step === "pin" && phase === "todo" && !scene.selected
          ? `card-${COZY}`
          : null;

  const panel =
    step === "open" ? (
      <OpenPanel onStart={() => go("place")} onSkip={() => onEnter("skipped")} onOther={() => onEnter(null)} />
    ) : step === "place" ? (
      <PlacePanel guide={guide} change={change} onNext={() => { change({ library: true }); go("gather"); }} onBack={() => go("open")} />
    ) : step === "gather" ? (
      <GatherPanel
        guide={guide}
        change={change}
        arrived={scene.arrived}
        total={own.length || SAMPLES.length}
        onTake={take}
        onNext={forward}
        onBack={back}
      />
    ) : step === "stay" ? (
      <StayPanel
        guide={guide}
        onChange={(settings, which) => {
          change({ settings });
          if (which) void act(which, settings);
        }}
        onNext={() => {
          change({ applied: guide.settings });
          forward();
        }}
        onBack={back}
      />
    ) : step === "done" ? (
      <DonePanel guide={guide} onEnter={() => onEnter(null)} onIndex={() => change({ step: "index", again: true })} />
    ) : step === "index" ? (
      <IndexPanel
        onPick={(to) => {
          change({ single: true });
          go(to);
        }}
        onAll={() => {
          change({ single: false });
          go("gather");
        }}
        onClose={() => onEnter(null)}
      />
    ) : null;

  return (
    <div
      className="g"
      data-step={step}
      data-phase={phase}
      data-practice={practice || undefined}
      data-narrow={narrow || undefined}
      data-again={guide.again || undefined}
      style={{ "--rough": `url(${EDGE})` } as CSSProperties}
    >
      {step === "stay" && !narrow && <Monitor shot={shot} desk={desk} />}
      <div className="g-view" style={{ clipPath: shot.clip }}>
        <div
          ref={world}
          className="g-world"
          style={{ width: desk.W, height: desk.H, transform: `translate(${shot.x}px, ${shot.y}px) scale(${shot.k})`, "--k": shot.k } as CSSProperties}
        >
          <PaintApp stage={stageOf(step, phase)}>
            <div className="g-canvas" style={{ left: desk.canvas.x - 44, top: desk.canvas.y - 32, width: desk.canvas.side, height: desk.canvas.side }}>
              <Painting stage={stageOf(step, phase)} />
            </div>
          </PaintApp>
          <Web desk={desk} away={!showWeb} picture={tree} />
          <div
            className="g-window g-library"
            data-away={!showLibrary || undefined}
            data-gone={moment === "quit" || undefined}
            inert={!practice || undefined}
            style={{ left: desk.library.x, top: desk.library.y, width: desk.library.w, height: desk.library.h }}
          >
            <MiniLibrary
              arrived={scene.arrived}
              samples={step === "gather" && own.length ? own : undefined}
              name={step === "gather" && guide.imported ? guide.name : T.sampleLibrary}
              filters={scene.filters}
              onFilter={filter}
              searching={step === "find" && phase !== "done"}
              saved={scene.saved}
              saving={scene.saving}
              onCount={step === "save" && phase !== "done" ? () => patch({ saving: !scene.saving }) : undefined}
              onSave={() => {
                patch({ saving: false, saved: true });
                finish();
              }}
              selected={scene.selected}
              onSelect={step === "pin" ? (id) => patch({ selected: id }) : undefined}
              onPin={step === "pin" ? pinImage : undefined}
              marks={(step === "gather" && phase === "done" && guide.settings.tags) || (step === "find" && phase === "todo")}
            />
          </div>
          <Taskbar open={showLibrary} web={step === "snap"} resident={resident} />
          {scene.pins.map((pin) => (
            <Pin key={pin.id} pin={pin} scale={shot.k} hidden={pinsGone} onClose={() => patch({ pins: scene.pins.filter(({ id }) => id !== pin.id) })} />
          ))}
          {scene.capturing && (
            <Capture
              desk={desk}
              scale={shot.k}
              frame={scene.frame}
              onFrame={(frame) => patch({ frame })}
              onPin={pinFrame}
              onCancel={cancelCapture}
            />
          )}
          <div className="g-night" data-on={dimmed || undefined} />
        </div>
      </div>
      {step === "stay" && !narrow && <StayLens shot={shot} desk={desk} view={view} moment={moment} resident={resident} />}

      {step !== "close" && (
        <header className="g-head" data-tauri-drag-region="deep">
          <span className="g-brand">
            <BrandMark size={26} />
            <b>Kinshoko</b>
          </span>
          {!["open", "done", "index"].includes(step) && !guide.single && <Parts at={PART[step] ?? 0} />}
          <span className="k-grow" />
          <div className="g-head-end">
          {step !== "open" && step !== "done" && (
            <button
              type="button"
              className="k-btn is-quiet g-skip"
              onClick={() => onEnter(guide.again ? null : "skipped")}
            >
              <span className="k-label">{guide.again ? T.index.close : T.skip}</span>
            </button>
          )}
          <WinCtrls divider={step !== "open" && step !== "done"} />
          </div>
        </header>
      )}
      {panel && (
        <section key={step} className="g-panel" data-panel={step}>
          {panel}
        </section>
      )}
      {practice && (
        <Talk
          key={step}
          step={step as "find"}
          phase={phase}
          scene={scene}
          demo={demo}
          single={guide.single}
          onKey={() => (step === "pin" ? scene.selected && pinImage(scene.selected) : capture())}
          onDemo={() => void play()}
          onPass={forward}
          onNext={forward}
          onBack={back}
        />
      )}
      <Beacon target={target} />
      <Ghost ref={hand} />
      {children}
    </div>
  );
}

function Parts({ at }: { at: number }) {
  return (
    <ol className="g-parts">
      {T.steps.map((name, index) => (
        <li key={name} data-state={index < at ? "done" : index === at ? "now" : undefined} aria-current={index === at ? "step" : undefined}>
          <i>{index < at && <Check size={11} strokeWidth={2.5} trigger="none" />}</i>
          <span>{name}</span>
        </li>
      ))}
    </ol>
  );
}
