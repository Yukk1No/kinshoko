import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { RetryNotice } from "../ui/RetryNotice";

/**
 * 设置还没读到时的骨架：导航与右栏两张纸已经在各自的位置，读完只往里填内容，不会从一张整纸跳成两张。
 * 设置页的代码还没到（MainSettingsDialog 的 Suspense）、设置还没读到、读取失败都用它；不引入设置页的其他模块，好让它先画出来。
 */
export function SettingsLoading({ error = null, onRetry }: { error?: string | null; onRetry?: () => void }) {
  const { t } = useTranslation("settings");
  return (
    <section className="k-settings" aria-label={t("label")}>
      <div className="k-set-body">
        <SettingsNav />
        <div className="k-dialog-swap k-set-loading" data-tauri-drag-region>
          {error === null ? (
            <p className="k-description" role="status">
              {t("loading")}
            </p>
          ) : (
            <RetryNotice variant="block" reason={t("loadFailed", { error })} label={t("retry")} onRetry={onRetry} />
          )}
        </div>
      </div>
    </section>
  );
}

export function SettingsNav({ children }: { children?: ReactNode }) {
  const { t } = useTranslation("settings");
  const Container = children ? "nav" : "div";
  return (
    <Container className="k-set-nav" data-tauri-drag-region>
      <h2 className="k-title" data-tauri-drag-region="deep">
        {t("heading")}
      </h2>
      {children}
    </Container>
  );
}
