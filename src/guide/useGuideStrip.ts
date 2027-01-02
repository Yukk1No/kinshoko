import { useEffect, useEffectEvent, useReducer, useRef, useState, useSyncExternalStore } from "react";
import type { GuideStep } from "../bindings/GuideStep";
import { commands } from "../bindings/commands";
import { errorText } from "../ipc/commandError";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { logFailure } from "../runLog";
import { createShellSettings } from "../shell/useShellSettings";
import { confirmGuideSetting, onboardingMirror, updateGuide } from "../state/onboarding";
import { captureShortcutOf } from "../state/settings";
import { type GuideSettings, sceneOf } from "./flow";
import { onGuideSignals, onToStrip, tellMain } from "./link";
import { reduceGuide, START } from "./session";

/** 教程条这扇窗口的全部来往：收信号和主窗口的样子，存进度，把红铅笔要圈的地方告诉主窗口。 */
export function useGuideStrip(onClose: () => void) {
  const guide = useBackendMirror(onboardingMirror, "guide").value;
  const [state, send] = useReducer(reduceGuide, START);
  const [settings] = useState(() => createShellSettings());
  const view = useSyncExternalStore(settings.subscribe, settings.state).view;
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void settings.load();
    const stops = [
      onGuideSignals((signals) => send({ kind: "signals", signals })),
      onToStrip((message) => {
        if (message.kind === "sight") send({ kind: "sight", sight: message.sight });
        else if (message.kind === "begin") send({ kind: "begin", plan: message.plan });
        else repeat();
      }),
    ];
    tellMain({ kind: "hello" });
    return () => {
      for (const stop of stops) stop();
    };
  }, [settings]);

  const steps = guide?.steps;
  useEffect(() => {
    if (steps) send({ kind: "steps", steps });
  }, [steps]);

  // 做成一件记一件，跳过的也记；单练和重做不把以前做过的改回“跳过”。
  const { session } = state;
  const recorded = useRef(new Set<string>());
  const record = useEffectEvent((kind: "complete" | "skip", step: GuideStep) => {
    const key = `${kind}:${step}`;
    const status = steps?.find((item) => item.step === step)?.status;
    if (recorded.current.has(key) || (kind === "skip" ? status !== "Pending" : status === "Completed")) return;
    recorded.current.add(key);
    updateGuide({ kind, step }).catch((error) => {
      recorded.current.delete(key);
      logFailure("record guide", error);
    });
  });
  const [done, passed] = [session?.done, session?.passed];
  useEffect(() => {
    for (const step of done ?? []) record("complete", step);
    for (const step of passed ?? []) record("skip", step);
  }, [done, passed]);

  const scene = session && state.signals ? sceneOf(session, state.signals, state.sight) : null;
  const mark = scene?.mark ?? null;
  const id = scene?.id ?? null;
  const mainOpen = state.signals?.mainOpen ?? false;
  const repeat = useEffectEvent(() => {
    if (id) tellMain({ kind: "point", point: mark && { mark, scene: id } });
  });
  useEffect(() => {
    if (id && mainOpen) tellMain({ kind: "point", point: mark && { mark, scene: id } });
  }, [id, mark, mainOpen]);

  const leave = () => {
    const unfinished = !!session && session.todo.length > 0;
    tellMain({ kind: "left", unfinished });
    // 做完了也记一次“关闭”，下次打开软件不再出来；存不上只是下次再问。
    void updateGuide({ kind: "close" })
      .catch((error) => logFailure("close guide", error))
      .finally(onClose);
  };
  const answer = async (chosen: GuideSettings) => {
    setSaving(true);
    setProblem(null);
    const changes = [
      { kind: "autostart", on: chosen.autostart },
      { kind: "closeToTray", on: chosen.closeToTray },
    ] as const;
    for (const change of changes) {
      if (view?.[change.kind] === change.on) continue;
      await confirmGuideSetting(settings, change, "stay");
      const { error } = settings.state();
      if (error === null) continue;
      setProblem(error);
      setSaving(false);
      return;
    }
    setSaving(false);
    send({ kind: "answer", settings: chosen });
  };
  return {
    scene,
    session,
    view,
    captureKey: view && captureShortcutOf(view).accelerator,
    problem,
    saving,
    answer,
    leave,
    skip: () => (session?.plan.mode === "one" ? leave() : send({ kind: "skip" })),
    next: () => send({ kind: "next" }),
    samples: () => tellMain({ kind: "samples" }),
    capture: () => void commands.capture.startCapture().catch((error) => setProblem(errorText(error))),
  };
}
export type GuideStripModel = ReturnType<typeof useGuideStrip>;
