// 设置 › 通用 › 新手教程：五步各自怎么做、单独练一步、教程没讲到的功能，还有画的出处。
import { useTranslation } from "react-i18next";
import type { GuideStep } from "../bindings/GuideStep";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { onboardingMirror } from "../state/onboarding";
import { SettingsGroup, SettingsRow, SettingsSubpage } from "../ui/SettingsList";
import { type Credit, LICENSE_URL, PAINTING, SAMPLES } from "./credits";
import { GUIDE_STEPS } from "./flow";
import { Painting } from "./Painting";

/** 教程没讲到的，按在哪里用分组。 */
const MORE = {
  look: ["viewer", "part", "gray", "back"],
  sort: ["folders", "smart", "color", "tags", "eagle"],
  desk: ["groups", "captures", "hide", "clipboard"],
  rest: ["subscriptions", "safe", "backup"],
} as const;
const AREAS = ["look", "sort", "desk", "rest"] as const;

export function GuidePage({
  captureKey,
  onPractise,
  onBack,
}: {
  captureKey: string | null;
  /** 练一步；null 是接着做没走完的。 */
  onPractise: (step: GuideStep | null) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation("settings", { keyPrefix: "guide" });
  const { value: guide } = useBackendMirror(onboardingMirror, "guide");
  const stateOf = (step: GuideStep) => guide?.steps.find((one) => one.step === step)?.status;
  const left = guide?.steps.filter((one) => one.status === "Pending").length ?? 0;
  const begun = left < GUIDE_STEPS.length;
  return (
    <SettingsSubpage title={t("title")} back={t("backTo")} onBack={onBack} className="guide-page">
      <div className="guide-page-head">
        <Painting done={GUIDE_STEPS.length - left} />
        <div>
          <p>{left === 0 ? t("allDone") : begun ? t("left", { count: left }) : t("notBegun")}</p>
          {left > 0 && (
            <button type="button" className="k-btn is-primary" onClick={() => onPractise(null)}>
              {begun ? t("resume") : t("start")}
            </button>
          )}
        </div>
      </div>
      <SettingsGroup label={t("stepsGroup")} showLabel>
        {GUIDE_STEPS.map((step) => (
          <SettingsRow
            key={step}
            title={t(`steps.${step}.name`)}
            description={
              step === "shot" && !captureKey ? t("steps.shot.noKey") : t(`steps.${step}.how`, { key: captureKey ?? "" })
            }
            meta={stateOf(step) === "Completed" ? t("done") : undefined}
          >
            <button
              type="button"
              className="k-btn is-sm"
              aria-label={t("practiseStep", { step: t(`steps.${step}.name`) })}
              onClick={() => onPractise(step)}
            >
              <span className="k-label">{t("practise")}</span>
            </button>
          </SettingsRow>
        ))}
      </SettingsGroup>
      {AREAS.map((area) => (
        <SettingsGroup key={area} label={t(`more.${area}.label`)} showLabel>
          {MORE[area].map((id) => (
            <SettingsRow key={id} title={t(`features.${id}.name`)} description={t(`features.${id}.how`)} />
          ))}
        </SettingsGroup>
      ))}
      <section className="guide-credits k-description">
        <h4 className="k-section-label">{t("credits")}</h4>
        <p>
          {t("paintingIs")}
          <Work credit={PAINTING} />
        </p>
        <p>{t("samplesAre")}</p>
        <ul>
          {SAMPLES.map((credit) => (
            <li key={credit.file}>
              <Work credit={credit} />
            </li>
          ))}
        </ul>
        <p>
          {t("license")}
          <Out url={LICENSE_URL}>CC BY 4.0</Out>
          {t("changes")}
        </p>
      </section>
    </SettingsSubpage>
  );
}

const Out = ({ url, children }: { url: string; children: string }) => (
  <button type="button" className="guide-link" onClick={() => window.open(url, "_blank", "noreferrer")}>
    {children}
  </button>
);
const Work = ({ credit }: { credit: Credit }) => (
  <>
    <Out url={credit.url}>{credit.title}</Out>
    <span>{credit.author}</span>
  </>
);
