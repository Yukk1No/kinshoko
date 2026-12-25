import type { ReactNode } from "react";
import { Plus } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { SelectionTag } from "../bindings/SelectionTag";
import type { TagLabel } from "../bindings/TagLabel";
import { tagName } from "../search/SearchBox";
import { EmptyState } from "../ui/EmptyState";
import { Tip } from "../ui/Tip";

/** 每张都有的一般标签：选中几张、图集与订阅多选共用，`title` 换掉“每张都有”这几个字。`named`：上面已经写了共同的作者、角色或作品，这里没有就不写“没有”。 */
export function SharedTags<T>({
  tags,
  named,
  title,
  empty,
  chip,
}: {
  tags: readonly T[];
  named: boolean;
  title?: string;
  empty: string;
  chip: (tag: T) => ReactNode;
}) {
  const { t } = useTranslation("tags");
  if (tags.length === 0 && named) return null;
  const heading = title ?? t("shared.all");
  return (
    <>
      <p className="k-tags-sub">{heading}</p>
      {tags.length > 0 ? (
        <ul className="tag-list k-tag-chips" aria-label={heading}>
          {tags.map(chip)}
        </ul>
      ) : (
        <EmptyState size="list" title={empty} />
      )}
    </>
  );
}

/** 只有部分图片有的标签：写着有几张，点一下加到每一张。 */
export function PartialTags({
  tallies,
  total,
  onAdd,
}: {
  tallies: SelectionTag[];
  total: number;
  onAdd: (tag: TagLabel) => void;
}) {
  const { t } = useTranslation("tags");
  const some = tallies.filter((entry) => entry.count < total);
  if (some.length === 0) return null;
  return (
    <>
      <p className="k-tags-sub insp-partial-title">{t("shared.some")}</p>
      <ul className="tag-list k-tag-chips" aria-label={t("shared.some")}>
        {some.map(({ tag, count }) => {
          const name = tagName(tag);
          return (
            <li key={tag.id}>
              <Tip label={t("shared.addToAll")}>
                <button
                  type="button"
                  className="insp-partial"
                  aria-label={t("shared.addLabel", { name, count, total })}
                  onClick={() => onAdd(tag)}
                  data-kubai-trigger
                >
                  <Plus size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
                  {name}
                  <span className="insp-count">
                    {count}/{total}
                  </span>
                </button>
              </Tip>
            </li>
          );
        })}
      </ul>
    </>
  );
}
