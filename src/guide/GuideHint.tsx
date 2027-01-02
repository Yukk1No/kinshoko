// 图库关着的时候，桌面上的小提示：只说怎么把图库再打开。独立的小窗口（guide.html），
// 由后端在教程里关掉图库时放出来、图库回来时收走；它不记状态，也不管教程走到哪一步。
import { XSmall } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { commands } from "../bindings/commands";
import { logFailure } from "../runLog";
import { Painting } from "./Painting";

export function GuideHint() {
  const { t } = useTranslation("guide");
  const hide = () => void commands.onboarding.hideGuide().catch((error) => logFailure("hideGuide", error));
  return (
    <section className="guide-hint" aria-label={t("title")}>
      <Painting className="guide-card-art" done={4} />
      <div className="guide-say">
        <h1 className="k-title">{t("hint.say")}</h1>
        <p>{t("hint.more")}</p>
      </div>
      <button
        type="button"
        className="guide-card-x k-icon-btn is-sm"
        aria-label={t("hint.close")}
        title={t("hint.close")}
        onClick={hide}
        data-kubai-trigger
      >
        <XSmall size={14} strokeWidth={1.75} trigger="parent" aria-hidden="true" />
      </button>
    </section>
  );
}
