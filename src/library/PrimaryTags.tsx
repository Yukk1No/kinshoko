import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TagLabel } from "../bindings/TagLabel";
import type { TagNamespace } from "../bindings/TagNamespace";

/** 一级标签（#518）：作者自己一行，角色与作品排在下面一行；其余是一般标签，留在“标签”区。 */
const PRIMARY: TagNamespace[] = ["artist", "character", "work"];

type PrimaryRow<T> = { namespace: TagNamespace; tags: T[] };

/** 把标签分成一级标签与一般标签，各自保持原来的先后。单图、选中几张与图集都从这里分。 */
export function splitTags<T>(tags: readonly T[], labelOf: (tag: T) => TagLabel) {
  const of = (namespace: TagNamespace) => tags.filter((tag) => labelOf(tag).namespace === namespace);
  const primary: PrimaryRow<T>[] = PRIMARY.map((namespace) => ({ namespace, tags: of(namespace) }));
  return { primary: primary.filter((row) => row.tags.length > 0), general: of("general") };
}

/** 作者、角色、作品：不画底的字，不写“作者：”这类前缀，类别名只给读屏。一个都没有时不出现。 */
export function PrimaryTags<T>({
  rows,
  stale = false,
  chip,
}: {
  rows: readonly PrimaryRow<T>[];
  /** 还留着上一张图的标签：先看着，不能操作。 */
  stale?: boolean;
  chip: (tag: T) => ReactNode;
}) {
  const { t } = useTranslation("tags");
  if (rows.length === 0) return null;
  return (
    <dl className="insp-props k-tags">
      {rows.map(({ namespace, tags }) => (
        <div key={namespace} className="insp-prop" data-namespace={namespace}>
          <dt>{t(`namespaceOption.${namespace}`)}</dt>
          <dd>
            <ul
              className="tag-list k-tag-chips"
              aria-label={t(`namespaceOption.${namespace}`)}
              aria-busy={stale}
              inert={stale}
            >
              {tags.map(chip)}
            </ul>
          </dd>
        </div>
      ))}
    </dl>
  );
}
