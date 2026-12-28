import type { Candidate } from "../bindings/Candidate";
import type { TagLabel } from "../bindings/TagLabel";
import { Highlight, type ComboboxOption } from "../ui/Combobox";
import { tagName } from "./tagLabel";
import { i18n } from "../i18n";
import { errorText } from "../ipc/commandError";
import type { CandidateState } from "./useCandidates";

export type TagOption = ComboboxOption & { tag: TagLabel };

/** Combobox 在没有可选标签时显示这一行。等待和视角作废时都不下结论。 */
export function candidateHint(state: CandidateState, noMatch: string) {
  if (state.status === "ready") return noMatch;
  if (state.status === "failed")
    return (
      <span role="alert" className="k-error-text">
        {i18n.t("search:candidatesFailed", { error: errorText(state.error) })}
      </span>
    );
}

/** Keep the backend's order and identity. Only compare names within a category. */
export function searchTagOptions(candidates: Candidate[], query: string): TagOption[] {
  const groups = Map.groupBy(candidates, (c) => tagName(c.tag));
  const join = (names?: string[]) => names?.toSorted().join(i18n.t("search:listSeparator")) ?? "";
  return candidates.map((c) => {
    const option = tagOption(c, query);
    const group = groups.get(tagName(c.tag));
    if (!group || group.length < 2) return option;
    const original = join(c.sourceNames);
    const libraries = join(c.libraryNames);
    const originals = group.map((item) => join(item.sourceNames));
    const distinct = originals.every(Boolean) && new Set(originals).size === group.length;
    const showOriginal = original && (distinct || (original !== c.tag.name && originals.some((n) => n !== original)));
    if (!showOriginal && !libraries) return option;
    return {
      ...option,
      label: (
        <>
          {option.label}
          <span className="k-description search-tag-detail">
            {showOriginal && <span>{i18n.t("search:originalName", { name: original })}</span>}
            {!distinct && libraries && <span>{i18n.t("search:matchingLibraries", { names: libraries })}</span>}
          </span>
        </>
      ),
    };
  });
}

/** 一个候选标签在 Combobox 里的一行：名称、别名、未翻译图标与张数，匹配 `query` 的字标出来。 */
export function tagOption(c: Candidate, query: string): TagOption {
  return {
    id: c.tag.id,
    tag: c.tag,
    label: <Highlight text={tagName(c.tag)} query={query} />,
    via: c.via ? (
      <>
        {i18n.t("search:tagVia")} <Highlight text={c.via} query={query} />
      </>
    ) : undefined,
    untranslated: c.tag.untranslated,
    meta: c.count,
  };
}
