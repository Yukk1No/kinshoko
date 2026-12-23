import type { ReactNode } from "react";
import { Tags } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Disclosure } from "../ui/Disclosure";

type ReadOnlyTags = {
  items: readonly { key: string; label: ReactNode }[];
  loading?: boolean;
  empty?: string;
};

/** 两面墙的详情正文。操作与可编辑属性由各页提供，只读标签始终使用同一列表。 */
export function InspectorDetails({
  label,
  children,
  tags,
}: {
  label?: string;
  children?: ReactNode;
  tags?: ReadOnlyTags;
}) {
  return (
    <div className="selection" aria-label={label}>
      {children}
      {tags && (tags.loading || tags.items.length > 0 || tags.empty) && (
        <InspectorTags busy={tags.loading}>
          {tags.items.length > 0 ? (
            <ul className="insp-chips">
              {tags.items.map(({ key, label }) => (
                <li key={key} className="insp-chip">
                  {label}
                </li>
              ))}
            </ul>
          ) : (
            tags.empty && <p className="insp-file-meta">{tags.empty}</p>
          )}
        </InspectorTags>
      )}
    </div>
  );
}

/** `quietTitle`：标题只给读屏，标签紧跟在图片的名字下面时用。 */
export function InspectorTags({
  busy = false,
  quietTitle = false,
  children,
}: {
  busy?: boolean;
  quietTitle?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation("tags");
  return (
    <section className="tag-panel insp-sec k-tags" aria-label={t("panel.label")} aria-busy={busy}>
      <h4 className={quietTitle ? "sr-only" : undefined}>
        <Tags size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
        {t("panel.title")}
      </h4>
      {children}
    </section>
  );
}

/** 低频文件信息收在共用的折叠开关后面。 */
export function InspectorMetadata({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <Disclosure label={summary} className="insp-file-meta">
      <p>{children}</p>
    </Disclosure>
  );
}
