import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, X } from "kubai-icons-react/line";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import { BrandMark } from "../ui/BrandMark";
import { Switch } from "../ui/Switch";
import { STAGES, stageOf } from "./credits";
import { type GuideSettings, type Note, type SceneButton, STEPS } from "./flow";
import { type GuideStripModel, useGuideStrip } from "./useGuideStrip";

const BOOKMARK = "M1 1H9V13L5 10L1 13Z";

/** 五枚书签：做过的涂红，正在做的涂墨。 */
function Progress({ model: { scene, session } }: { model: GuideStripModel }) {
  const { t } = useTranslation("guide");
  const state = (step: (typeof STEPS)[number]) =>
    session?.done.includes(step) ? "done" : scene?.step === step ? "now" : undefined;
  return (
    <span className="guide-progress" aria-hidden="true">
      {STEPS.map((step) => (
        <svg key={step} viewBox="0 0 10 14" width="10" height="14" data-state={state(step)}>
          <title>{t(`step.${step}`)}</title>
          <path d={BOOKMARK} />
        </svg>
      ))}
    </span>
  );
}

function useNoteText(note: Note | null | undefined) {
  const { t } = useTranslation("guide");
  if (!note) return null;
  return note.id === "imported" || note.id === "found"
    ? t(`note.${note.id}`, { count: note.count ?? 0 })
    : t(`note.${note.id}`);
}

function Ask({ view, model }: { view: ShellSettingsView; model: GuideStripModel }) {
  const { t } = useTranslation("guide");
  const [chosen, setChosen] = useState<GuideSettings>({ autostart: view.autostart, closeToTray: view.closeToTray });
  const row = (kind: keyof GuideSettings, name: string, hint: string) => (
    <label className="guide-ask-item">
      <span>
        <b>{name}</b>
        <small>{hint}</small>
      </span>
      <Switch label={name} checked={chosen[kind]} onCheckedChange={(on) => setChosen({ ...chosen, [kind]: on })} />
    </label>
  );
  return (
    <>
      <div className="guide-ask">
        {row("closeToTray", t("ask.stay"), chosen.closeToTray ? t("ask.stayOn") : t("ask.stayOff"))}
        {row("autostart", t("ask.autostart"), chosen.autostart ? t("ask.autostartOn") : t("ask.autostartOff"))}
      </div>
      <button
        type="button"
        className="k-btn is-primary"
        disabled={model.saving}
        onClick={() => void model.answer(chosen)}
      >
        <span className="k-label">{t("button.confirm")}</span>
      </button>
    </>
  );
}

/** 教程条的画面。`model` 是它此刻知道的一切，见 `useGuideStrip`。 */
export function GuideStripView({ model }: { model: GuideStripModel }) {
  const { t } = useTranslation("guide");
  const { scene, session, captureKey, problem } = model;
  const note = useNoteText(session?.note);
  if (!scene || !session) return <section className="guide-strip" aria-label={t("name")} />;
  const noKey =
    !captureKey && (scene.id === "shot" || scene.id === "shotAgain" || scene.id === "close") ? scene.id : null;
  const words = { key: captureKey ?? "", color: scene.color?.name ?? "" };
  const say = noKey && noKey !== "close" ? t(`noKey.${noKey}`) : t(`scene.${scene.id}.say`, words);
  const more = noKey === "close" ? t("noKey.close") : t(`scene.${scene.id}.more`, words);
  const asking = scene.id === "ask" && model.view;
  const acts: Record<SceneButton, () => void> = {
    samples: model.samples,
    next: model.next,
    capture: model.capture,
    finish: model.leave,
  };
  const stage = stageOf(session.done.length);
  let top: ReactNode = null;
  if (problem) top = <p className="guide-note is-problem">{problem}</p>;
  else if (note)
    top = (
      <p className="guide-note" key={note}>
        {session.note?.id !== "back" && <Check size={14} strokeWidth={2.25} trigger="none" aria-hidden="true" />}
        {note}
      </p>
    );
  else if (scene.step) top = <span className="guide-step-name">{t(`step.${scene.step}`)}</span>;
  return (
    <section className="guide-strip" aria-label={t("name")} data-scene={scene.id} data-asking={asking ? "" : undefined}>
      {!asking && (
        <div className="guide-face" aria-hidden="true">
          {STAGES.map((url, i) => (
            <img key={url} src={url} alt="" data-on={i <= stage || undefined} draggable={false} />
          ))}
        </div>
      )}
      <div className="guide-body">
        <div className="guide-top">
          {session.plan.mode !== "one" && <Progress model={model} />}
          <div className="guide-status" role="status">
            {top}
          </div>
          <span className="k-grow" />
          {scene.step && (
            <button type="button" className="k-btn is-sm is-quiet" onClick={model.skip}>
              <span className="k-label">{t("button.skip")}</span>
            </button>
          )}
          <button type="button" className="k-icon-btn guide-close" aria-label={t("button.close")} onClick={model.leave}>
            <X size={15} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          </button>
        </div>
        <div className="guide-main" key={scene.id}>
          {scene.color && <i className="guide-swatch" style={{ background: scene.color.hex }} aria-hidden="true" />}
          {scene.id === "reopen" || scene.id === "call" ? (
            <span className="guide-tray" aria-hidden="true">
              <BrandMark size={22} />
            </span>
          ) : null}
          {asking ? (
            <Ask view={asking} model={model} />
          ) : (
            <>
              <div className="guide-say" role="status">
                <h2>{say}</h2>
                <p>{more}</p>
              </div>
              {scene.buttons.map((button) => (
                <button
                  key={button}
                  type="button"
                  className={button === "finish" ? "k-btn is-primary" : "k-btn"}
                  onClick={acts[button]}
                >
                  <span className="k-label">{t(`button.${button}`)}</span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** 教程条窗口的全部内容。`onClose` 由窗口页面给，销毁这扇窗口。 */
export function GuideStrip({ onClose }: { onClose: () => void }) {
  return <GuideStripView model={useGuideStrip(onClose)} />;
}
