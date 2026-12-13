import type { Condition } from "../bindings/Condition";
import type { ContentRating } from "../bindings/ContentRating";
import type { Term } from "../bindings/Term";
import type { TermInput } from "../bindings/TermInput";

const sameRatings = (a: ContentRating[], b: ContentRating[]) => a.length === b.length && a.every((r, i) => r === b[i]);

export function inputLabel(term: TermInput) {
  return term.kind === "text" ? `“${term.text}”` : "…";
}

/** 条件树里与搜索框中这一项对应的项；点选的标签已被删除时没有。 */
export function resolvedTerm(condition: Condition, term: TermInput): Term | undefined {
  return condition.any.find((t) => {
    switch (term.kind) {
      case "tag":
        return t.kind === "tag" && t.tag.id === term.id;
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
        // “最近几天”解析成以现在为准的下界、没有上界；定好的日期范围按上下界对上。
        return (
          t.kind === "collected" &&
          (term.withinDays !== undefined
            ? t.before === undefined && t.after !== undefined
            : t.after === term.after && t.before === term.before)
        );
    }
  });
}

const RANK: ContentRating[] = ["general", "sensitive", "questionable", "explicit"];
const byRank = (a: ContentRating, b: ContentRating) => RANK.indexOf(a) - RANK.indexOf(b);
