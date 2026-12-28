import { useTranslation } from "react-i18next";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { useUiLang } from "../i18n";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { isLensChanged, thumbnailUrl } from "../ipc/tagsAndSearch";
import { stripAddress } from "../library/SharedDetails";
import { folderPath } from "../library/WorkspacePaneRows";
import { TagMarks, tagName } from "../search/SearchBox";
import {
  recentCardsKey,
  recentCardsMirror,
  topTagsKey,
  topTagsMirror,
  workspaceDirectoriesKey,
  workspaceDirectoriesMirror,
} from "../state/library";
import { smartFoldersMirror } from "../state/smartFolders";
import { InspectorEmpty } from "./InspectorEmpty";

/** 图片墙给空着的详情面板的内容与动作。 */
export type InspectorIdleProps = {
  scope: WorkspaceScope;
  /** 有查找条件：张数是结果的张数，标题写“查找结果”。 */
  searching: boolean;
  /** 图片墙上有多少；还没读到时为空。 */
  count: number | null;
  onTag: (catalogId: string) => void;
  onOpen: (card: WorkspaceCard) => void;
};

/** 正在看的范围叫什么：全部图片、回收站、图库名、文件夹名或智能文件夹名。 */
function useScopeName(scope: WorkspaceScope, safe: boolean): string {
  const { t } = useTranslation("workspace", { keyPrefix: "inspector.idle" });
  const { value } = useBackendMirror(workspaceDirectoriesMirror, workspaceDirectoriesKey(safe));
  const smart = scope.kind === "smartFolder";
  const smartFolders = useBackendMirror(smartFoldersMirror, smart ? scope.libraryId : "", smart);
  if (scope.kind === "all") return t("all");
  if (scope.kind === "trash") return t("trash");
  if (scope.kind === "smartFolder") return smartFolders.value?.find((folder) => folder.id === scope.id)?.name ?? "";
  const provider = value?.providers.find((entry) => entry.registration.library.id === scope.libraryId);
  if (scope.scope.kind === "all") return provider?.registration.library.name ?? "";
  if (scope.scope.kind === "trash") return t("trash");
  if (scope.scope.kind === "unassigned") return t("unassigned");
  return (provider?.sidebar && folderPath(provider.sidebar.folders, scope.scope.id)?.at(-1)) ?? "";
}

/** 没有选中图片时：正在看哪里、有多少，常用标签点一下查找，最近收进的点一下打开。还没有图时只有占位画。 */
export function InspectorIdle({
  scope,
  searching,
  count,
  safe,
  onTag,
  onOpen,
  onError,
}: InspectorIdleProps & { safe: boolean; onError: (error: unknown) => void }) {
  const { t } = useTranslation("workspace");
  const lang = useUiLang();
  const scopeName = useScopeName(scope, safe);
  const name = searching ? t("results") : scopeName;
  const topTags = useBackendMirror(topTagsMirror, topTagsKey(lang, safe));
  const recentCards = useBackendMirror(recentCardsMirror, recentCardsKey(safe));
  useMirrorErrorReport(topTags.error, onError, isLensChanged);
  useMirrorErrorReport(recentCards.error, onError, isLensChanged);
  const tags = topTags.value ?? [];
  const recent = recentCards.value ?? [];
  if (tags.length === 0 && recent.length === 0) return <InspectorEmpty />;
  return (
    <div className="insp-idle">
      {name && (
        <header>
          <h2 className="insp-headline">{name}</h2>
          {count !== null && <p className="k-description is-body">{t("resultCount", { count })}</p>}
        </header>
      )}
      {tags.length > 0 && (
        <section className="insp-sec">
          <h4>{t("inspector.idle.tags")}</h4>
          <ul className="insp-chips" aria-label={t("inspector.idle.tags")}>
            {tags.map(({ tag, count: images }) => (
              <li key={tag.id}>
                <button type="button" className="insp-chip is-button" onClick={() => onTag(tag.id)}>
                  {tagName(tag)}
                  <TagMarks tag={tag} />
                  <span className="insp-count">{images}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {recent.length > 0 && (
        <section className="insp-sec">
          <h4>{t("inspector.idle.recent")}</h4>
          <div className="insp-recent">
            {recent.map((card) => (
              <button
                key={card.id}
                type="button"
                aria-label={t("inspector.idle.open")}
                style={{ flexGrow: card.width / card.height }}
                onClick={() => onOpen(card)}
              >
                <img
                  src={thumbnailUrl(stripAddress(card.libraryId, card.imageId))}
                  alt=""
                  crossOrigin="anonymous"
                  draggable={false}
                />
              </button>
            ))}
          </div>
        </section>
      )}
      <p className="k-description k-phrases" role="note">
        {t("inspector.empty")}
      </p>
    </div>
  );
}
