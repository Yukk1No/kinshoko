import { useTranslation } from "react-i18next";
import type { Term } from "../bindings/Term";
import type { TermInput } from "../bindings/TermInput";
import { useUiLang } from "../i18n";
import { formatDateTime } from "../i18n/format";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { folderPath } from "../library/WorkspacePaneRows";
import { workspaceDirectoriesKey, workspaceDirectoriesMirror } from "../state/library";
import { tagGroupPickerMirror } from "../state/search";
import { Tip } from "../ui/Tip";
import { tagName } from "./tagLabel";

/** 查找框里没有候选能选出、只从智能文件夹（或 Eagle 转换）带进来的几种项。 */
export type ScopeTerm = Extract<Term, { kind: "group" | "folder" | "sourceLink" | "collected" }>;

export const isScopeTerm = (term: Term): term is ScopeTerm =>
  term.kind === "group" || term.kind === "folder" || term.kind === "sourceLink" || term.kind === "collected";

const DAY = { year: "numeric", month: "numeric", day: "numeric" } as const;

/**
 * 这几种项在查找框里的名字（docs/design/smart-folders.md 4.2）：编辑智能文件夹的条件时看得出每一项是什么，
 * 去掉或保存都照原样。分组与文件夹按当前的名字显示，已不在时照“已删除的标签”那样写明。
 */
export function ScopeTermName({ term, input, safe }: { term: ScopeTerm; input: TermInput; safe: boolean }) {
  const { t } = useTranslation("search");
  const lang = useUiLang();
  const groups = useBackendMirror(
    tagGroupPickerMirror,
    JSON.stringify(["workspace", safe, true, lang]),
    term.kind === "group",
  );
  const directories = useBackendMirror(
    workspaceDirectoriesMirror,
    workspaceDirectoriesKey(safe),
    term.kind === "folder",
  );
  switch (term.kind) {
    case "group": {
      const group = groups.value?.find((g) => g.id === term.id);
      const names = term.tags.map(tagName).join(t("listSeparator"));
      return (
        <Tip label={names || undefined}>
          <span>
            {group || !groups.value
              ? t("scopeTerms.group", { name: group?.name ?? "…" })
              : t("scopeTerms.groupUnnamed")}
          </span>
        </Tip>
      );
    }
    case "folder": {
      const providers = directories.value?.providers ?? [];
      const owner = term.libraryId ? providers.find((p) => p.registration.library.id === term.libraryId) : providers[0];
      const path = owner?.sidebar ? folderPath(owner.sidebar.folders, term.id) : null;
      return (
        <span>
          {path
            ? t("scopeTerms.folder", { name: path.join(" / ") })
            : directories.value
              ? t("scopeTerms.missingFolder")
              : t("scopeTerms.folder", { name: "…" })}
        </span>
      );
    }
    case "sourceLink":
      return <span>{t("scopeTerms.sourceLink", { text: term.text })}</span>;
    case "collected": {
      // 保存的是“最近几天”时照这样写，不写成解析时算出的日期。
      const within = input.kind === "collected" ? input.withinDays : undefined;
      if (within !== undefined) return <span>{t("scopeTerms.collectedWithin", { count: within })}</span>;
      const day = (at: number | undefined) => (at === undefined ? null : formatDateTime(at, DAY));
      const after = day(term.after);
      // 上界不含：“某日前”照原样写；“某日至某日”两头都含，写上界的前一天。
      const before = day(term.before);
      return (
        <span>
          {after && before
            ? t("scopeTerms.collectedBetween", { after, before: day(term.before! - 1) })
            : after
              ? t("scopeTerms.collectedAfter", { after })
              : t("scopeTerms.collectedBefore", { before })}
        </span>
      );
    }
  }
}
