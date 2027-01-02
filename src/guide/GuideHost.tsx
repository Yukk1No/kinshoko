// 教程在主窗口里的那一半：报此刻的样子，按教程条说的圈红圈，替画师做教程条上点的那几下。
// 教程条没开着时什么也不看、什么也不画。
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { GuideStep } from "../bindings/GuideStep";
import { errorText } from "../ipc";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { isImeComposing } from "../keymap/KeymapRegistry";
import { useSaveDestination } from "../library/SaveDestination";
import type { ShellSettings } from "../shell/useShellSettings";
import { logFailure } from "../runLog";
import { confirmGuideSetting, onboardingMirror, updateGuide } from "../state/onboarding";
import { useToast } from "../ui/Toast";
import { type GuideCue, type GuideSetting, onToWindow, tellStrip } from "./link";
import { showGuideStrip } from "./native";
import { type Box, Pencil } from "./Pencil";
import { importSamples } from "./samples";
import { createSight, locate } from "./sight";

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
  /** 设置里点了“练一次”或“接着做”；每点一次是新的一份。 */
  practice: { step: GuideStep | null } | null;
};

const boxOf = (element: HTMLElement): Box => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x: Math.round(x), y: Math.round(y), w: Math.round(width), h: Math.round(height) };
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 图库窗口是不是最小化了。只在教程开着时问。 */
function useMinimized(on: boolean) {
  const [minimized, setMinimized] = useState(false);
  useEffect(() => {
    if (!on || !isTauri()) return;
    const win = getCurrentWindow();
    const stop = new AbortController();
    const read = () =>
      void win.isMinimized().then(
        (value) => stop.signal.aborted || setMinimized(value),
        (error) => logFailure("isMinimized", error),
      );
    const off = win.onResized(read);
    read();
    return () => {
      stop.abort();
      void off.then(
        (unlisten) => unlisten(),
        (error) => logFailure("onResized", error),
      );
    };
  }, [on]);
  return minimized;
}

export function GuideHost({ ready, hasLibrary, browsing, settings, onBrowse, practice }: GuideHostProps) {
  const { t } = useTranslation("guide");
  const toast = useToast();
  const { providers } = useSaveDestination();
  const { value: guide } = useBackendMirror(onboardingMirror, "guide");
  const view = useSyncExternalStore(settings.subscribe, settings.state).view;
  const [cue, setCue] = useState<GuideCue | null>(null);
  const [ring, setRing] = useState<Box | null>(null);
  /** 教程条收起后，在设置图标旁说一声。 */
  const [left, setLeft] = useState(false);
  const asked = useRef<GuideStep | null>(null);

  // 第一次打开、或上次没走完：图库备好了就把教程条叫出来。
  const due = ready && hasLibrary && guide?.shouldOpen === true;
  useEffect(() => {
    if (due) showGuideStrip();
  }, [due]);
  const here = useCallback(() => {
    const step = asked.current;
    tellStrip(step ? { kind: "here", practice: step } : { kind: "here" });
  }, []);

  useEffect(() => {
    // 每点一次都是新的一份，哪怕还是同一步。
    if (!practice) return;
    asked.current = practice.step;
    setLeft(false);
    // 接着做：撤回“先不看了”。
    if (!practice.step) void updateGuide({ kind: "reopen" }).catch((error) => logFailure("updateGuide", error));
    showGuideStrip();
    // 教程条已经开着就直接换成这一步；刚叫出来的，等它打招呼再说。
    here();
  }, [practice, here]);

  const back = useEffectEvent(() => {
    // 先收最上面的对话框，和画师按 Esc 一样；没有对话框时从大图或别的页回到图片墙。
    if (document.querySelector(".k-dialog"))
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
      );
    else {
      locate("back")?.click();
      onBrowse();
    }
  });
  const placing = useRef(false);
  const samples = useEffectEvent(() => {
    const library = providers[0]?.registration.library.id;
    // 图库还没打开，放不进去：让教程条把按钮还给他。
    if (!library) return void tellStrip({ kind: "samplesFailed" });
    if (placing.current) return;
    placing.current = true;
    void importSamples(library)
      .catch((error) => {
        toast.error(t("samplesFailed", { error: errorText(error) }));
        tellStrip({ kind: "samplesFailed" });
      })
      .finally(() => {
        placing.current = false;
      });
  });
  const set = useEffectEvent((change: GuideSetting) => {
    void confirmGuideSetting(settings, change, "stay").then((saved) => {
      const error = settings.state().error;
      if (!saved && error) toast.error(t("ask.failed", { error }));
    });
  });
  useEffect(
    () =>
      onToWindow((message) => {
        switch (message.kind) {
          case "hello":
            return here();
          case "cue":
            asked.current = null;
            setLeft(false);
            return setCue(message.cue);
          case "samples":
            return samples();
          case "setting":
            return set(message.change);
          case "back":
            return back();
          case "pinSelected":
            // 和画师按下 P 走同一条路：在墙上、在大图里都由各自的快捷键处理。
            return void window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", code: "KeyP", bubbles: true }));
          case "gone":
            setCue(null);
            return setLeft(message.early);
        }
      }, here),
    [here],
  );

  const on = cue !== null;
  const shortcut = view?.shortcuts.find((one) => one.action === "capture");
  const minimized = useMinimized(on);
  const known = {
    away: !browsing,
    minimized,
    closeToTray: view?.closeToTray ?? true,
    autostart: view?.autostart ?? false,
    captureKey: shortcut && !shortcut.problem ? shortcut.accelerator : null,
  };
  const look = useEffectEvent((see: ReturnType<typeof createSight>, last: { sight: unknown }) => {
    const sight = see(known);
    if (!same(sight, last.sight)) {
      last.sight = sight;
      tellStrip({ kind: "sight", sight });
    }
    const target = cue?.ring && locate(cue.ring, cue.swatch);
    const box = target ? boxOf(target) : null;
    setRing((old) => (same(old, box) ? old : box));
  });
  useEffect(() => {
    if (!on) {
      setRing(null);
      return;
    }
    const see = createSight();
    const last = { sight: null };
    let frame = 0;
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        look(see, last);
      });
    };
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
      stop.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearInterval(timer);
    };
  }, [on]);
  // 换了要圈的，当场换过去，不等下一次界面变动。
  const aim = `${minimized}:${cue?.ring ?? ""}:${cue?.swatch ?? ""}:${browsing}:${view?.closeToTray}:${view?.autostart}:${shortcut?.accelerator}:${shortcut?.problem}`;
  useLayoutEffect(() => {
    // 触发一次观察：加减一个属性就够，量的事都在上面那一处。
    if (on) document.body.dataset.guide = aim;
    return () => void delete document.body.dataset.guide;
  }, [on, aim]);

  const waitingKey = cue?.key === "pin";
  useEffect(() => {
    if (!waitingKey) return;
    const onKey = (event: KeyboardEvent) => {
      if (isImeComposing(event)) return tellStrip({ kind: "ime" });
      if (event.ctrlKey || event.altKey || event.metaKey || !/^[a-z0-9]$/i.test(event.key)) return;
      if (event.key.toLowerCase() !== "p" && !(event.target as HTMLElement).closest?.("input, textarea"))
        tellStrip({ kind: "wrongKey", key: event.key.toUpperCase() });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [waitingKey]);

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

  if (!on && !left) return null;
  return createPortal(
    <div className="guide-over">
      {ring && <Pencil ring={ring} seed={seedOf(cue)} tag={cue?.tag && t(`tag.${cue.tag}`)} />}
      {settingsButton && <Pencil ring={boxOf(settingsButton)} seed={5} tag={t("tag.left")} />}
    </div>,
    document.body,
  );
}

/** 每换一处重新画一笔；同一处移动时不重画。 */
const seedOf = (cue: GuideCue | null) =>
  Array.from(`${cue?.ring ?? ""}${cue?.swatch ?? ""}`).reduce((sum, char) => sum + char.charCodeAt(0), 0) % 97;
