// 教程卡：在主窗口里，贴着现在要点的地方。一张随进度上色的画，现在做什么，能点的按钮。
// 画面只看传进来的东西；放在哪里由 GuideHost 算（./place.ts）。
import { XSmall } from "kubai-icons-react/line";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { GuideState } from "./engine";
import { GUIDE_STEPS, type GuideAction, type Scene } from "./flow";
import { Painting } from "./Painting";
import type { Spot } from "./place";
import { type GuideSetting, StayChoices } from "./StayChoices";

const PRIMARY = new Set<GuideAction>(["finish", "understood", "asked"]);

/** 做完的步数，画就画到那一层。 */
export const doneCount = ({ view }: GuideState) => view.steps.filter((one) => one.status !== "Pending").length;

export function GuideCard({
  state,
  word,
  spot,
  box,
  onAction,
  onSetting,
  onKey,
  onSkip,
  onClose,
}: {
  state: GuideState;
  /** 找图时拿来试的词；没有合适的为 null。 */
  word: string | null;
  /** 还没量好放哪里时为 null，先不露面。 */
  spot: Spot | null;
  box: RefObject<HTMLElement | null>;
  onAction: (action: GuideAction) => void;
  onSetting: (change: GuideSetting) => void;
  onKey: (key: NonNullable<Scene["key"]>) => void;
  onSkip: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("guide");
  const { scene, note, view, practice, sight } = state;
  const id = scene.id === "find" && word ? "findWord" : scene.id;
  const key = scene.key === "pin" ? "P" : sight.captureKey;
  const words = { key: key ?? "", word: word ?? "" };
  const say = t(`scene.${id}.say`, words);
  const more = id === "practiced" ? t(`after.${scene.step}`) : t(`scene.${id}.more`, words);
  const now = GUIDE_STEPS.indexOf(scene.step);
  return (
    <section
      ref={box}
      className="guide-card"
      aria-label={t("title")}
      data-placed={spot ? true : undefined}
      style={spot ? { translate: `${spot.x}px ${spot.y}px` } : undefined}
      // 点卡片不抢焦点：墙上选中的图、正在打的字都留着。
      onMouseDown={(event) => event.preventDefault()}
    >
      <Painting className="guide-card-art" done={practice ? GUIDE_STEPS.length : doneCount(state)} />
      <div className="guide-card-body">
        <div role="status" className="guide-say" key={id}>
          {note && (
            <p className="guide-note" data-kind={note.kind} key={`${note.id}-${note.key ?? ""}-${note.count ?? ""}`}>
              {note.id === "found"
                ? t("note.found", { count: note.count ?? 0 })
                : t(`note.${note.id}`, { key: note.key ?? "" })}
            </p>
          )}
          <h2 className="k-title">{say}</h2>
          {scene.id === "stayAsk" ? <StayChoices sight={sight} onSetting={onSetting} /> : more && <p>{more}</p>}
        </div>
        <div className="guide-card-foot">
          {!practice && (
            <span
              className="guide-ticks"
              role="img"
              aria-label={t("progress", { now: now + 1, total: GUIDE_STEPS.length, step: t(`step.${scene.step}`) })}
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
          <span className="k-grow" />
          {!scene.end && !practice && (
            <button type="button" className="k-btn is-quiet is-sm" onClick={onSkip}>
              {t("skip")}
            </button>
          )}
          {scene.key &&
            (key ? (
              <button type="button" className="guide-key" aria-label={say} onClick={() => onKey(scene.key!)}>
                {key}
              </button>
            ) : (
              <button type="button" className="k-btn is-primary is-sm" onClick={() => onKey("capture")}>
                {t("action.capture")}
              </button>
            ))}
          {scene.actions?.map((action) => (
            <button
              key={action}
              type="button"
              className={PRIMARY.has(action) ? "k-btn is-primary is-sm" : "k-btn is-sm"}
              onClick={() => onAction(action)}
            >
              {t(`action.${action}`)}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="guide-card-x k-icon-btn is-sm"
        aria-label={t("close")}
        title={t("close")}
        onClick={onClose}
        data-kubai-trigger
      >
        <XSmall size={14} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
      </button>
    </section>
  );
}
