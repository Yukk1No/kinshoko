import type { ReactNode } from "react";
import { Tags } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { ReadOnlyTag } from "../tags/TagChip";
import { Disclosure } from "../ui/Disclosure";

/** 两面墙的详情正文。操作与可编辑属性由各页提供；`tags` 是 pixiv 给的作品标签，只读。 */
export function InspectorDetails({
  label,
  children,
  tags = [],
}: {
  label?: string;
  children?: ReactNode;
  tags?: readonly string[];
}) {
  return (
    <div className="selection" aria-label={label}>
      {children}
      {tags.length > 0 && (
        <InspectorTags>
          <ul className="insp-chips">
            {tags.map((name) => (
              <ReadOnlyTag key={name}>{name}</ReadOnlyTag>
            ))}
          </ul>
        </InspectorTags>
      )}
    </div>
  );
}

/** 最上面的名字一栏：单图是作者或文件名，图集是共同的作者，选中几张时是张数。`actions` 排在行尾。 */
export function InspectorName({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <header className="insp-name">
      <div>{children}</div>
      {actions}
    </header>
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
