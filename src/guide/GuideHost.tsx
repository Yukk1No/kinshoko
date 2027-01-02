// 教程在主窗口里的全部：看此刻的样子、算出该说哪一句（./engine.ts）、把教程卡贴到要点的地方旁边、用红铅笔圈出来。
// 教程没开着时什么也不看、什么也不画。图库关着的那一小会儿由桌面小提示接着（./GuideHint.tsx）。
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { GuideStep } from "../bindings/GuideStep";
import { errorText } from "../ipc";
import { startCapture } from "../ipc/desktop";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { isImeComposing } from "../keymap/KeymapRegistry";
import { useSaveDestination } from "../library/SaveDestination";
import type { ShellSettings } from "../shell/useShellSettings";
import { logFailure } from "../runLog";
import { confirmGuideSetting, guideActivityMirror, onboardingMirror, updateGuide } from "../state/onboarding";
import { useToast } from "../ui/Toast";
import { createGuideEngine } from "./engine";
import { type GuideAction, isQuiet, type Scene } from "./flow";
import { GuideCard } from "./GuideCard";
import { type Ending, GuideEnd } from "./GuideEnd";
import { createCloseLesson } from "./lesson";
import { recallCourse, rememberCourse } from "./memory";
import { type Box, Pencil } from "./Pencil";
import { placeCard, type Spot } from "./place";
import { importSamples } from "./samples";
import { createSight, locate, popups, wallImageIds } from "./sight";
import type { GuideSetting } from "./StayChoices";
import { findableWord } from "./word";

/** 教程要主窗口做的事里，只有这几件要问 App。 */
export type GuideHostProps = {
  /** 启动遮罩退了、图库也打开了（或确认没有图库）。 */
  ready: boolean;
  hasLibrary: boolean;
  /** 在图片页。 */
  browsing: boolean;
  settings: ShellSettings;
  /** 收起设置、回到图片页。 */
  onBrowse: () => void;
  /** 打开设置里的“新手教程”页。 */
  onMore: () => void;
  /** 设置里点了“练一次”或“接着做”；每点一次是新的一份。 */
  practice: { step: GuideStep | null } | null;
};

const boxOf = (element: Element): Box => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x: Math.round(x), y: Math.round(y), w: Math.round(width), h: Math.round(height) };
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 教程卡不露面的几幕：界面在换、别的对话框开着，和那句话直接写在红圈旁边的“开始导入”。 */
const carded = (scene: Scene) => !isQuiet(scene) && scene.id !== "addStart";
type Layout = { scene: Scene["id"]; ring: Box | null; spot: Spot | null; card: Box | null };

export function GuideHost({ ready, hasLibrary, browsing, settings, onBrowse, onMore, practice }: GuideHostProps) {
  const { t } = useTranslation("guide");
  const toast = useToast();
  const { providers } = useSaveDestination();
  const library = providers[0]?.registration.library.id;
  const { value: guide } = useBackendMirror(onboardingMirror, "guide");
  const { value: activity } = useBackendMirror(guideActivityMirror, "guide");
  const view = useSyncExternalStore(settings.subscribe, settings.state).view;
  /** 中途收起后，在设置图标旁说一声。 */
  const [left, setLeft] = useState(false);
  const due = ready && hasLibrary && guide?.shouldOpen === true;

  const leave = useEffectEvent((early: boolean, practised: boolean) => {
    if (practised) {
      // 练完一步，没走完的那一程接着走。
      if (due) engine.start(null);
      return;
    }
    // 没做完就收：记成“先不看了”，下次打开软件不再自己出来，进度留着。
    if (early) void updateGuide({ kind: "close" }).catch((error) => logFailure("updateGuide", error));
    setLeft(early);
  });
  const [engine] = useState(() =>
    createGuideEngine({
      credit: (credit) => void updateGuide(credit).catch((error) => logFailure("updateGuide", error)),
      leave: (early, practised) => leave(early, practised),
      remember: rememberCourse,
    }),
  );
  const state = useSyncExternalStore(engine.subscribe, engine.state);
  const scene = state?.scene ?? null;

  useEffect(() => {
    if (guide) engine.setView(guide);
  }, [engine, guide]);
  const met = useRef(false);
  useEffect(() => {
    if (!activity) return;
    if (!met.current) {
      met.current = true;
      // 这次启动里图库关过，才是“关掉又打开”；软件重新启动后，旧的记忆作废。
      const before = recallCourse();
      if (before && (activity.closed || activity.reopened)) engine.resume(before);
      else rememberCourse(null);
    }
    engine.setActivity(activity);
  }, [engine, activity]);
  // 第一次打开、或上次没走完：图库备好了就开始。等信号读到，先认出是不是关掉又打开的。
  const begin = due && activity !== undefined;
  useEffect(() => {
    if (begin) engine.start(null);
  }, [engine, begin]);
  useEffect(() => {
    // 每点一次都是新的一份，哪怕还是同一步。
    if (!practice) return;
    setLeft(false);
    // 接着做：撤回“先不看了”。
    if (!practice.step) void updateGuide({ kind: "reopen" }).catch((error) => logFailure("updateGuide", error));
    engine.start(practice.step);
  }, [engine, practice]);

  // 正教关图库时告诉后端：这次关窗不用再弹系统通知。
  const [lesson] = useState(() => createCloseLesson());
  const taught = useRef(false);
  useEffect(() => {
    if (!scene && !taught.current) return;
    taught.current = true;
    lesson(scene);
  }, [lesson, scene]);

  const shortcut = view?.shortcuts.find((one) => one.action === "capture");
  const known = {
    away: !browsing,
    closeToTray: view?.closeToTray ?? true,
    autostart: view?.autostart ?? false,
    captureKey: shortcut && !shortcut.problem ? shortcut.accelerator : null,
  };
  const [layout, setLayout] = useState<Layout | null>(null);
  const card = useRef<HTMLElement | null>(null);
  const on = state !== null;
  const ended = !!scene?.end && !state?.practice;
  const held = useRef<{ key: string; spot: Spot } | null>(null);
  const look = useEffectEvent((see: ReturnType<typeof createSight>) => {
    const sight = see(known);
    if (!same(sight, engine.state()?.sight)) engine.setSight(sight);
    const now = engine.state()?.scene;
    if (!now) return setLayout(null);
    const target = now.ring && !isQuiet(now) ? locate(now.ring) : null;
    const ring = target ? boxOf(target) : null;
    const size = card.current && { w: card.current.offsetWidth, h: card.current.offsetHeight };
    const key = now.ring ?? "";
    const spot =
      size &&
      placeCard({
        card: size,
        view: { w: window.innerWidth, h: window.innerHeight },
        ring,
        avoid: popups().map(boxOf),
        near: now.ring !== "picture",
        last: held.current?.key === key ? held.current.spot : null,
      });
    held.current = spot ? { key, spot } : null;
    const next: Layout = { scene: now.id, ring, spot, card: spot && size && { ...spot, ...size } };
    setLayout((old) => (same(old, next) ? old : next));
  });
  const glance = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!on) {
      setLayout(null);
      held.current = null;
      return;
    }
    const see = createSight();
    let frame = 0;
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        look(see);
      });
    };
    glance.current = () => look(see);
    soon();
    const observer = new MutationObserver(soon);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const stop = new AbortController();
    const options = { capture: true, passive: true, signal: stop.signal };
    for (const name of ["scroll", "input", "transitionend", "animationend"])
      document.addEventListener(name, soon, options);
    window.addEventListener("resize", soon, options);
    // 有些位置变化不留痕迹（字体到齐、动画中途），隔一会儿对一次。
    const timer = setInterval(soon, 400);
    return () => {
      glance.current = null;
      stop.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearInterval(timer);
    };
  }, [on]);
  // 换了一幕，当场量好新位置，不闪在旧地方。
  const sceneId = scene?.id;
  useLayoutEffect(() => {
    if (sceneId) glance.current?.();
  }, [sceneId]);

  // 找图那一步：从墙上这些图的名字里挑一个词，照着打就有结果。
  const [word, setWord] = useState<string | null>(null);
  const finding = scene?.step === "find" && state?.sight.pictures === true;
  useEffect(() => {
    if (!finding || !library) return;
    const stop = new AbortController();
    // 刚导入的图是一批一批摆上来的，等它们摆好再挑。
    const timer = setTimeout(() => {
      void findableWord(library, wallImageIds()).then((found) => stop.signal.aborted || setWord(found));
    }, 250);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [finding, library]);

  const waitingKey = scene?.key === "pin";
  useEffect(() => {
    if (!waitingKey) return;
    const onKey = (event: KeyboardEvent) => {
      if (isImeComposing(event)) return engine.say({ id: "ime", kind: "oops" });
      if (event.ctrlKey || event.altKey || event.metaKey || !/^[a-z0-9]$/i.test(event.key)) return;
      if (event.key.toLowerCase() !== "p" && !(event.target as HTMLElement).closest?.("input, textarea"))
        engine.say({ id: "wrongKey", kind: "oops", key: event.key.toUpperCase() });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [engine, waitingKey]);

  const act = useCallback(
    (action: GuideAction) => {
      if (action === "back") {
        locate("back")?.click();
        onBrowse();
      } else if (action === "samples") {
        if (!library) return;
        engine.samples(true);
        void importSamples(library).catch((error) => {
          // 没放进去：之后自己导入的不算示例。
          engine.samples(false);
          toast.error(t("samplesFailed", { error: errorText(error) }));
        });
      } else engine.act(action);
    },
    [engine, library, onBrowse, t, toast],
  );
  const set = (change: GuideSetting) => {
    void confirmGuideSetting(settings, change, "stay").then((saved) => {
      const error = settings.state().error;
      if (!saved && error) toast.error(t("ask.failed", { error }));
    });
  };
  const press = (key: NonNullable<Scene["key"]>) => {
    // 和画师按下 P 走同一条路：在墙上、在大图里都由各自的快捷键处理。
    if (key === "pin") window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", code: "KeyP", bubbles: true }));
    else void startCapture().catch((error) => toast.error(errorText(error)));
  };

  const settingsButton = left ? locate("settings") : null;
  useEffect(() => {
    if (!left) return;
    const done = () => setLeft(false);
    const timer = setTimeout(done, 12_000);
    window.addEventListener("pointerdown", done, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", done, true);
    };
  }, [left]);

  if (!state || !scene) {
    if (!settingsButton) return null;
    return createPortal(
      <div className="guide-over">
        <Pencil ring={boxOf(settingsButton)} seed={5} tag={t("tag.left")} />
      </div>,
      document.body,
    );
  }
  if (ended)
    return (
      <GuideEnd
        how={scene.id as Ending}
        onDone={() => engine.act("finish")}
        onMore={() => {
          engine.act("finish");
          onMore();
        }}
      />
    );
  const fresh = layout?.scene === scene.id ? layout : null;
  const ring = fresh?.ring ?? null;
  return createPortal(
    <>
      {carded(scene) && (
        <GuideCard
          state={state}
          word={word}
          spot={layout?.spot ?? null}
          box={card}
          onAction={act}
          onSetting={set}
          onKey={press}
          onSkip={engine.skip}
          onClose={engine.close}
        />
      )}
      {ring && (
        <div className="guide-over">
          <Pencil
            ring={ring}
            seed={seedOf(scene)}
            card={fresh?.card}
            tag={scene.id === "addStart" ? t("scene.addStart.say") : undefined}
          />
        </div>
      )}
    </>,
    document.body,
  );
}

/** 每换一处重新画一笔；同一处移动时不重画。 */
const seedOf = ({ ring }: Scene) =>
  Array.from<string>(ring ?? "").reduce((sum, char) => sum + char.charCodeAt(0), 0) % 97;
