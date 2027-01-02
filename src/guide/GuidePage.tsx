import { Check } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { onboardingMirror } from "../state/onboarding";
import { SettingsGroup, SettingsRow, SettingsSubpage } from "../ui/SettingsList";
import { PAINTING, SAMPLES } from "./credits";
import { type Plan, STEPS } from "./flow";

const OTHERS = ["viewer", "crop", "groups", "captures", "tagging", "safe"] as const;

/** 设置 › 通用 › 新手教程：五步各自怎么做，哪步做过，接着做或单练一步；往下是教程没讲到的和画的出处。 */
export function GuidePage({
  hasLibrary,
  onStart,
  onBack,
}: {
  hasLibrary: boolean;
  onStart: (plan: Plan) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation("guide");
  const steps = useBackendMirror(onboardingMirror, "guide").value?.steps ?? [];
  const did = (step: (typeof STEPS)[number]) => steps.find((item) => item.step === step)?.status === "Completed";
  const some = steps.some((item) => item.status !== "Pending") && steps.some((item) => item.status === "Pending");
  return (
    <SettingsSubpage
      title={t("name")}
      description={hasLibrary ? t("page.lead") : t("page.needLibrary")}
      back={t("page.back")}
      onBack={onBack}
      className="guide-page"
      footer={
        <>
          <span className="k-grow" />
          {some && (
            <button type="button" className="k-btn" disabled={!hasLibrary} onClick={() => onStart({ mode: "all" })}>
              <span className="k-label">{t("page.again")}</span>
            </button>
          )}
          <button
            type="button"
            className="k-btn is-primary"
            disabled={!hasLibrary}
            onClick={() => onStart({ mode: some ? "resume" : "all" })}
          >
            <span className="k-label">{t(some ? "page.resume" : "page.again")}</span>
          </button>
        </>
      }
    >
      <SettingsGroup label={t("name")}>
        {STEPS.map((step, i) => (
          <SettingsRow
            key={step}
            icon={
              did(step) ? (
                <Check size={16} strokeWidth={2} trigger="none" role="img" aria-label={t("page.done")} />
              ) : (
                <span className="guide-page-number tabular">{i + 1}</span>
              )
            }
            title={t(`step.${step}`)}
            description={t(`how.${step}`)}
          >
            <button
              type="button"
              className="k-btn is-sm"
              disabled={!hasLibrary}
              aria-label={t("page.practiseLabel", { step: t(`step.${step}`) })}
              onClick={() => onStart({ mode: "one", step })}
            >
              <span className="k-label">{t("page.practise")}</span>
            </button>
          </SettingsRow>
        ))}
      </SettingsGroup>
      <SettingsGroup label={t("page.others")} showLabel>
        {OTHERS.map((id) => (
          <SettingsRow key={id} title={t(`other.${id}.name`)} description={t(`other.${id}.how`)} />
        ))}
      </SettingsGroup>
      <div className="k-set-group">
        <p className="k-section-label">{t("page.credits")}</p>
        <ul className="guide-credits">
          {[PAINTING, ...SAMPLES].map(({ title, author, source }) => (
            <li key={title}>
              <cite>{title}</cite>
              <span>{author}</span>
              <a href={source} target="_blank" rel="noreferrer" aria-label={`${title} ${t("page.source")}`}>
                {t("page.source")}
              </a>
            </li>
          ))}
        </ul>
        <p className="k-description is-spaced">{t("page.creditsNote")}</p>
      </div>
    </SettingsSubpage>
  );
}
