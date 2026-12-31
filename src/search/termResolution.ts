import type { ConditionInput } from "../bindings/ConditionInput";
import type { Condition } from "../bindings/Condition";
import type { ContentRating } from "../bindings/ContentRating";
import type { Term } from "../bindings/Term";
import type { TermInput } from "../bindings/TermInput";

const sameRatings = (a: ContentRating[], b: ContentRating[]) => a.length === b.length && a.every((r, i) => r === b[i]);

export function inputLabel(term: TermInput) {
  return term.kind === "text" ? `“${term.text}”` : "…";
}

// A refreshed tree supplies new condition objects. Keep the first occurrence,
// including its own similar tags, just as Array.find did.
const tagsByCondition = new WeakMap<Condition, Map<string, Term>>();

function resolveTag(condition: Condition, id: string) {
  let tags = tagsByCondition.get(condition);
  if (!tags) {
    tags = new Map<string, Term>();
    for (const item of condition.any) {
      if (item.kind !== "tag") continue;
      const key = item.tag.id;
      if (!tags.has(key)) tags.set(key, item);
    }
    tagsByCondition.set(condition, tags);
  }
  return tags.get(id);
}

/** 条件树里与搜索框中这一项对应的项；点选的标签已被删除时没有。 */
export function resolvedTerm(condition: Condition, term: TermInput): Term | undefined {
  if (term.kind === "tag") return resolveTag(condition, term.id);
  return condition.any.find((t) => {
    switch (term.kind) {
      case "text":
        return t.kind === "text" && t.text === term.text;
      case "rating":
        return t.kind === "rating" && sameRatings(t.rating.ratings, [...term.ratings].sort(byRank));
      case "taggingUnfinished":
        return t.kind === "taggingUnfinished";
      case "group":
      case "folder":
        return t.kind === term.kind && t.id === term.id;
      case "sourceLink":
        return t.kind === "sourceLink" && t.text === term.text;
      case "collected":
        // “最近几天”解析成以现在为准的下界（与保存的下界取晚的），上界照原样；定好的日期范围按上下界对上。
        return (
          t.kind === "collected" &&
          t.before === term.before &&
          (term.withinDays !== undefined ? t.after !== undefined : t.after === term.after)
        );
    }
  });
}

const RANK: ContentRating[] = ["general", "sensitive", "questionable", "explicit"];
const byRank = (a: ContentRating, b: ContentRating) => RANK.indexOf(a) - RANK.indexOf(b);

export const tagInput = (id: string): TermInput => ({ kind: "tag", id, dismissed: [] });

export function appendTerm(conditions: ConditionInput[], term: TermInput, alternative: boolean, negate = false) {
  const last = conditions.at(-1);
  return alternative && last
    ? conditions.with(-1, { ...last, any: [...last.any, term] })
    : [...conditions, { any: [term], negate }];
}
