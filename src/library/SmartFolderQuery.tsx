import { useTranslation } from "react-i18next";
import type { SearchInput } from "../bindings/SearchInput";
import type { Term } from "../bindings/Term";
import type { TermInput } from "../bindings/TermInput";
import { useUiLang } from "../i18n";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { isScopeTerm, ScopeTermName } from "../search/ScopeTermName";
import { ratingName, tagName } from "../search/tagLabel";
import { inputLabel, resolvedTerm } from "../search/termResolution";
import { searchTreeKey, searchTreeMirror } from "../state/search";

/** 一项的名字，和查找框里的写法一样（不列相近标签）。 */
function TermText({ term, input, safe }: { term: Term; input: TermInput; safe: boolean }) {
  const { t } = useTranslation("search");
  if (isScopeTerm(term)) return <ScopeTermName term={term} input={input} safe={safe} />;
  switch (term.kind) {
    case "tag":
      return <span>{tagName(term.tag)}</span>;
    case "text":
      return <span>{t("quoted", { text: term.text })}</span>;
    case "rating":
      return <span>{ratingName(term.rating)}</span>;
    default:
      return <span>{t("taggingUnfinished")}</span>;
  }
}

/**
 * 智能文件夹保存的条件（侧栏行上名字的悬停提示，docs/design/smart-folders.md 第 5 节）：每个条件一行，
 * 一个条件里的几项用“、”分开，排除的前面写“不要”。只在提示打开时读；读不出时照输入写，不另报（进墙时会报）。
 * `shown`：只看得见前几个条件，其余仍排着供量宽度（查找框前的纸签）。
 */
export function SmartFolderQuery({
  query,
  libraryId,
  safe,
  shown: visible = Infinity,
}: {
  query: SearchInput;
  libraryId: string;
  safe: boolean;
  shown?: number;
}) {
  const { t } = useTranslation("search");
  const lang = useUiLang();
  const tree = useBackendMirror(searchTreeMirror, searchTreeKey(query, lang, safe, [], libraryId)).value;
  return (
    <span className="smart-folder-query">
      {query.conditions.map((condition, i) => {
        const resolved = tree?.conditions[i];
        const terms = condition.any.map((input) => ({ input, term: resolved && resolvedTerm(resolved, input) }));
        const shown = resolved ? terms.filter((x) => x.term) : terms;
        return (
          <span key={i} data-collapsed={i >= visible || undefined}>
            {condition.negate && <span className="smart-folder-query-not">{t("not")}</span>}
            {shown.length === 0
              ? t("missingTag")
              : shown.map(({ input, term }, j) => (
                  <span key={j}>
                    {j > 0 && t("or")}
                    {term ? <TermText term={term} input={input} safe={safe} /> : inputLabel(input)}
                  </span>
                ))}
          </span>
        );
      })}
    </span>
  );
}
