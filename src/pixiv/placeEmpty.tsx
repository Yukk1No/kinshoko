import { Search as SearchIcon } from "kubai-icons-react/line";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PLACE_ICON } from "./compass/CompassDock";
import type { SearchKind } from "./compass/types";
import { PixivEmpty } from "./Status";

const icon = (Icon: typeof SearchIcon) => <Icon size={24} strokeWidth={1.75} trigger="none" />;

function EmptyButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="k-btn" onClick={onClick}>
      <span className="k-label">{label}</span>
    </button>
  );
}

/**
 * 订阅页每一处读完了一件也没有时说的话（`PixivEmpty`）：图标与 Dock 上这一处相同，标题按这一处说，
 * 有下一步时给一个按钮。画师作品的空状态跟着卷首名片，在 `ArtistsView` 里。
 */
export function usePlaceEmpty({
  results,
  onClearSearch,
  onFindArtists,
  visibility,
  onlyUncollected,
  onShowAllBookmarks,
}: {
  /** 眼下的搜索结果；没有搜索时为空。 */
  results: { word: string; kind: SearchKind } | null;
  onClearSearch: () => void;
  /** 打开搜索并换到找画师。 */
  onFindArtists: () => void;
  visibility: "public" | "private";
  onlyUncollected: boolean;
  /** 关掉“仅看未收”。 */
  onShowAllBookmarks: () => void;
}): Record<"results" | "following" | "recommended" | "ranking" | "bookmarks", ReactNode> {
  const { t } = useTranslation("subscriptions");
  return {
    results: results && (
      <PixivEmpty
        icon={icon(SearchIcon)}
        title={t(results.kind === "works" ? "browse.emptySearchWorks" : "browse.emptySearchArtists", {
          word: results.word,
        })}
        action={<EmptyButton label={t("browse.clearSearch")} onClick={onClearSearch} />}
      />
    ),
    following: (
      <PixivEmpty
        icon={icon(PLACE_ICON.following)}
        title={t("browse.emptyFollowing")}
        action={<EmptyButton label={t("browse.findArtists")} onClick={onFindArtists} />}
      />
    ),
    recommended: <PixivEmpty icon={icon(PLACE_ICON.recommended)} title={t("browse.emptyRecommended")} />,
    ranking: <PixivEmpty icon={icon(PLACE_ICON.ranking)} title={t("browse.emptyRanking")} />,
    bookmarks: onlyUncollected ? (
      <PixivEmpty
        icon={icon(PLACE_ICON.bookmarks)}
        title={t("browse.emptyUncollected")}
        action={<EmptyButton label={t("browse.showAllBookmarks")} onClick={onShowAllBookmarks} />}
      />
    ) : (
      <PixivEmpty
        icon={icon(PLACE_ICON.bookmarks)}
        title={t(visibility === "private" ? "browse.emptyBookmarksPrivate" : "browse.emptyBookmarksPublic")}
      />
    ),
  };
}
