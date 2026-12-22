import { useTranslation } from "react-i18next";

/**
 * 设置还没读到时的骨架：导航与右栏两张纸已经在各自的位置，读完只往里填内容，不会从一张整纸跳成两张。
 * 设置页的代码还没到（MainSettingsDialog 的 Suspense）、设置还没读到、读取失败都用它；不引入设置页的其他模块，好让它先画出来。
 */
export function SettingsLoading({ error = null, onRetry }: { error?: string | null; onRetry?: () => void }) {
  const { t } = useTranslation("settings");
  return (
    <section className="k-settings" aria-label={t("label")}>
      <div className="k-set-body">
        <div className="k-set-nav">
          <h2 className="k-title">{t("heading")}</h2>
        </div>
        <div className="k-dialog-swap k-set-loading">
          {error === null ? (
            <p className="k-description" role="status">
              {t("loading")}
            </p>
          ) : (
            <div className="k-set-retry">
              <p className="k-error-text is-boxed" role="alert">
                {t("loadFailed", { error })}
              </p>
              <button type="button" className="k-btn" onClick={onRetry}>
                <span className="k-label">{t("retry")}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
