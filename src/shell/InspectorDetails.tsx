import type { ReactNode } from "react";
import { Tags } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";

/** 两面墙的详情正文。名字、标签用下面两个共用的分区，操作与可编辑属性由各页提供。 */
export function InspectorDetails({ label, children }: { label?: string; children?: ReactNode }) {
  return (
    <div className="selection" aria-label={label}>
      {children}
    </div>
  );
}

/** 最上面的名字一栏：单图是作者或文件名，图集是共同的作者，选中几张时是张数，订阅作品是作品名与画师。`actions` 排在行尾。 */
export function InspectorName({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <header className="insp-name">
      <div>{children}</div>
      {actions}
    </header>
  );
}

/** 标签区。标题只给读屏：标签自己看得出是什么。 */
export function InspectorTags({ busy = false, children }: { busy?: boolean; children: ReactNode }) {
  const { t } = useTranslation("tags");
  return (
    <section className="tag-panel insp-sec k-tags" aria-label={t("panel.label")} aria-busy={busy}>
      <h4 className="sr-only">
        <Tags size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
        {t("panel.title")}
      </h4>
      {children}
    </section>
  );
}
