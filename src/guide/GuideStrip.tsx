// 教程条：贴在主窗口下面的独立小窗口里。三件东西：那张画，现在做什么，能点的按钮。
// 它不抢焦点，主窗口关掉也还在，所以整套流程在这里跑（./engine.ts）。
import { XSmall } from "kubai-icons-react/line";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { startCapture } from "../ipc/desktop";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { logFailure } from "../runLog";
import { guideActivityMirror, onboardingMirror, updateGuide } from "../state/onboarding";
import { createGuideEngine, type GuideState } from "./engine";
import { GUIDE_STEPS, type GuideAction, type Scene } from "./flow";
import { type GuideCue, type GuideSetting, onToStrip, tellWindow } from "./link";
import { hideGuideStrip } from "./native";
import { Painting } from "./Painting";
import { StayChoices } from "./StayChoices";

const PIN_SCENES = new Set<Scene["id"]>(["pinKey"]);
const ASK_SCENES = new Set<Scene["id"]>(["stayAsk", "endAsk"]);

const PRIMARY = new Set<GuideAction>(["finish", "understood", "asked"]);

const cueOf = ({ scene }: GuideState): GuideCue => ({
  scene: scene.id,
  ring: scene.ring,
  tag: scene.tag,
  swatch: scene.swatch?.hex,
  key: PIN_SCENES.has(scene.id) ? "pin" : undefined,
});

/** 做完的步数，画就画到那一层。 */
const doneCount = (state: GuideState) => state.view.steps.filter((one) => one.status !== "Pending").length;

const createEngine = () =>
  createGuideEngine({
    credit: (credit) => void updateGuide(credit).catch((error) => logFailure("updateGuide", error)),
    leave(early, practice) {
      // 没做完就收：记成“先不看了”，下次打开软件不再自己出来，进度留着。
      if (early && !practice) void updateGuide({ kind: "close" }).catch((error) => logFailure("updateGuide", error));
      // 窗口一关，没送出去的话就没了：先送到，再关。
      void tellWindow({ kind: "gone", early: early && !practice }).then(hideGuideStrip);
    },
  });

export function GuideStrip() {
  const [engine] = useState(createEngine);
  const state = useSyncExternalStore(engine.subscribe, engine.state);
  const { value: view } = useBackendMirror(onboardingMirror, "guide");
  const { value: activity } = useBackendMirror(guideActivityMirror, "guide");

  useEffect(() => {
    if (view) engine.setView(view);
  }, [engine, view]);
  useEffect(() => {
    if (!activity) return;
    engine.setActivity(activity);
    // 平时等主窗口报到再开始，好知道是走整套还是只练一步；它关着时不等。
    if (activity.closed && !engine.state()) engine.start(null);
  }, [engine, activity]);
  useEffect(
    () =>
      onToStrip(
        (message) => {
          if (message.kind === "here") {
            // 主窗口重开时也会报到：走着的那一程不重来。
            if (message.practice || !engine.state()) engine.start(message.practice ?? null);
            const now = engine.state();
            if (now) tellWindow({ kind: "cue", cue: cueOf(now) });
          } else if (message.kind === "sight") engine.setSight(message.sight);
          else if (message.kind === "samplesFailed") engine.samples(false);
          else engine.say({ id: message.kind, kind: "oops", ...(message.kind === "wrongKey" && { key: message.key }) });
        },
        () => tellWindow({ kind: "hello" }),
      ),
    [engine],
  );

  // 换了一幕，或者要圈的颜色变了，才告诉主窗口。
  const cue = state ? JSON.stringify(cueOf(state)) : null;
  useEffect(() => {
    if (cue) tellWindow({ kind: "cue", cue: JSON.parse(cue) });
  }, [cue]);

  if (!state) return <div className="guide-strip" />;
  return (
    <GuideStripView
      state={state}
      onSkip={engine.skip}
      onClose={engine.close}
      onKey={(key) => {
        if (key === "pin") tellWindow({ kind: "pinSelected" });
        else void startCapture().catch((error) => logFailure("startCapture", error));
      }}
      onSetting={(change) => tellWindow({ kind: "setting", change })}
      onAction={(action) => {
        if (action === "samples") {
          engine.samples(true);
          tellWindow({ kind: "samples" });
        } else if (action === "asked") engine.asked();
        else if (action === "back") tellWindow({ kind: "back" });
        else engine.act(action);
      }}
    />
  );
}

/** 教程条的画面；只看传进来的东西，不碰事件和后端。 */
export function GuideStripView({
  state,
  onAction,
  onSetting,
  onKey,
  onSkip,
  onClose,
}: {
  state: GuideState;
  onAction: (action: GuideAction) => void;
  onSetting: (change: GuideSetting) => void;
  onKey: (key: NonNullable<Scene["key"]>) => void;
  onSkip: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("guide");
  const { scene, note, view, practice, sight } = state;
  const captureKey = sight.captureKey ?? "";
  const id = scene.id === "findColor" && !scene.swatch ? "findAny" : scene.id;
  const words = { key: captureKey, name: scene.swatch?.name ?? "" };
  const say = t(`scene.${id}.say`, words);
  const more = id === "practiced" ? t(`after.${scene.step}`) : t(`scene.${id}.more`, words);
  const now = GUIDE_STEPS.indexOf(scene.step);
  return (
    <section className="guide-strip" aria-label={t("title")}>
      <Painting className="guide-strip-art" done={practice ? 5 : doneCount(state)} />
      <div className="guide-strip-text">
        <p className="guide-strip-top k-description">
          {!scene.end && !practice && (
            <span
              className="guide-ticks"
              role="img"
              aria-label={t("progress", { now: now + 1, total: GUIDE_STEPS.length })}
            >
              {GUIDE_STEPS.map((step, index) => (
                <i
                  key={step}
                  data-state={
                    index === now
                      ? "now"
                      : view.steps.find((one) => one.step === step)?.status === "Pending"
                        ? "todo"
                        : "done"
                  }
                />
              ))}
            </span>
          )}
          {!scene.end && <b>{ASK_SCENES.has(scene.id) ? t("ask.title") : t(`step.${scene.step}`)}</b>}
          {note && !ASK_SCENES.has(scene.id) && (
            <span className="guide-note" data-kind={note.kind} key={`${note.id}-${note.key ?? ""}-${note.count ?? ""}`}>
              {note.id === "found"
                ? t("note.found", { count: note.count ?? 0 })
                : t(`note.${note.id}`, { key: note.key ?? "" })}
            </span>
          )}
        </p>
        <div className="guide-say" role="status" key={id}>
          {ASK_SCENES.has(scene.id) ? (
            <StayChoices sight={sight} onSetting={onSetting} />
          ) : (
            <>
              <h1 className="k-title">
                {scene.swatch && <i className="guide-swatch" style={{ background: scene.swatch.hex }} />}
                {say}
              </h1>
              <p>{more}</p>
            </>
          )}
        </div>
      </div>
      <div className="guide-strip-side">
        <div className="guide-strip-ends">
          {!scene.end && (
            <button type="button" className="k-btn is-quiet is-sm" onClick={onSkip}>
              {t("skip")}
            </button>
          )}
          {!scene.actions?.includes("finish") && (
            <button
              type="button"
              className="k-icon-btn"
              aria-label={t("close")}
              title={t("close")}
              onClick={onClose}
              data-kubai-trigger
            >
              <XSmall size={16} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="guide-strip-do">
          {scene.key === "pin" && (
            <button type="button" className="guide-key" onClick={() => onKey("pin")}>
              P
            </button>
          )}
          {scene.key === "capture" &&
            (captureKey ? (
              <button type="button" className="guide-key" onClick={() => onKey("capture")}>
                {captureKey}
              </button>
            ) : (
              <button type="button" className="k-btn is-primary" onClick={() => onKey("capture")}>
                {t("action.capture")}
              </button>
            ))}
          {scene.actions?.map((action) => (
            <button
              key={action}
              type="button"
              className={PRIMARY.has(action) ? "k-btn is-primary" : "k-btn"}
              onClick={() => onAction(action)}
            >
              {t(`action.${action}`)}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
