import { ArrowLeft, Check, ChevronDown } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { RankingPeriod } from "../../bindings/RankingPeriod";
import { Menu, MenuCheckboxItem, MenuLabel, MenuPopup, MenuSeparator } from "../../ui/Menu";
import { Segmented } from "../../ui/Segmented";
import { WarnIcon } from "../../ui/WarnIcon";
import { LibraryChoiceItems, useLibraryRows } from "./libraries";
import type {
  ArtistControls,
  CompassPlace,
  ArtistKind,
  AutoCollect,
  AutoCollectActions,
  BookmarkControls,
  BookmarkVisibility,
  RankingControls,
} from "./types";

/**
 * 自动收图（榜单）或自动同步（我的收藏）的开关与收进哪个图库，点开向下弹菜单。关着时写“自动收图”，开着时写
 * 收进的图库名；图库未连接或已移除时带警示图标；图库名单还在读时只写“自动收图”。紧凑时只写“自动”或图库名。
 */
function AutoCollectControl({
  label,
  auto,
  actions,
  compact,
}: {
  /** 开关的名字，如“自动收日榜”“同步收藏到图库”。 */
  label: string;
  auto: AutoCollect;
  actions: AutoCollectActions;
  compact: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  const enabled = auto.subscriptionId !== null;
  const { name, state: library } = useLibraryRows(enabled ? auto.libraryId : null);
  const warn = enabled && (library === "offline" || library === "missing");
  const autoText = compact ? t("compass.autoShort") : t("compass.autoCollect");
  const state = !enabled
    ? t("compass.autoOff", { name: label })
    : library === "offline"
      ? t("compass.autoOffline", { name: label })
      : library === "missing"
        ? t("compass.autoMissing", { name: label })
        : library === "loading"
          ? label
          : t("compass.autoOn", { name: label, library: name });
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className="pw-top-btn"
        data-state={enabled ? (warn ? "offline" : "on") : "off"}
        disabled={auto.busy}
        aria-label={state}
        data-kubai-trigger=""
      >
        {warn ? <WarnIcon /> : <span className="pw-top-auto-dot" aria-hidden="true" />}
        {!enabled || library === "loading" ? (
          <span className="pw-top-text">{autoText}</span>
        ) : warn ? (
          <span className="pw-top-text">
            {library === "offline" ? t("compass.libraryOffline") : t("browse.savesIntoMissing")}
          </span>
        ) : (
          <>
            {!compact && <span className="pw-top-text">{t("browse.savesTo")}</span>}
            <span className="k-name">{name}</span>
          </>
        )}
        <ChevronDown size={13} strokeWidth={2} trigger="parent" />
      </Menu.Trigger>
      <MenuPopup side="bottom" align="start" sideOffset={8} label={label}>
        <MenuCheckboxItem
          checked={enabled}
          disabled={auto.busy}
          closeOnClick={false}
          onCheckedChange={(on) => actions.onToggle(on)}
        >
          {label}
        </MenuCheckboxItem>
        {auto.subscriptionId !== null && (
          <>
            <MenuSeparator />
            <MenuLabel>{t("browse.savesIntoMenu")}</MenuLabel>
            <LibraryChoiceItems
              current={auto.libraryId}
              disabled={auto.busy}
              onPick={(libraryId) => auto.subscriptionId && actions.onPickLibrary(auto.subscriptionId, libraryId)}
              onCreate={() => auto.subscriptionId && actions.onCreateLibrary(auto.subscriptionId)}
            />
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}

const Sep = () => <span className="pw-top-sep" aria-hidden="true" />;

export function RankingPill({ ranking, compact }: { ranking: RankingControls; compact: boolean }) {
  const { t } = useTranslation("subscriptions");
  const periods: RankingPeriod[] = ["day", "week", "month"];
  return (
    <>
      <Segmented<RankingPeriod>
        label={t("browse.rankingPeriod")}
        value={ranking.period}
        onChange={ranking.onPeriod}
        options={periods.map((p) => ({
          value: p,
          label: compact ? t(`compass.${p}Short`) : t(`browse.${p}`),
          ariaLabel: t(`browse.${p}`),
        }))}
      />
      <Sep />
      <AutoCollectControl
        label={t("browse.autoRanking", { ranking: t(`browse.${ranking.period}`) })}
        auto={ranking.auto}
        actions={ranking}
        compact={compact}
      />
    </>
  );
}

export function BookmarksPill({ bookmarks, compact }: { bookmarks: BookmarkControls; compact: boolean }) {
  const { t } = useTranslation("subscriptions");
  return (
    <>
      <Segmented<BookmarkVisibility>
        label={t("browse.bookmarksVisibility")}
        value={bookmarks.visibility}
        onChange={bookmarks.onVisibility}
        options={[
          { value: "public", label: t("browse.public") },
          { value: "private", label: t("browse.private") },
        ]}
      />
      <button
        type="button"
        className="pw-top-btn"
        aria-pressed={bookmarks.onlyUncollected}
        aria-label={t("compass.onlyUncollected")}
        onClick={() => bookmarks.onOnlyUncollected(!bookmarks.onlyUncollected)}
      >
        {bookmarks.onlyUncollected && <Check size={13} strokeWidth={2} trigger="none" />}
        <span className="pw-top-text">{compact ? t("browse.notCollected") : t("compass.onlyUncollected")}</span>
      </button>
      <Sep />
      <AutoCollectControl
        label={t("browse.syncBookmarks")}
        auto={bookmarks.auto}
        actions={bookmarks}
        compact={compact}
      />
    </>
  );
}

/**
 * 看一位画师时的左上岛：“← 名录 | 画师名 | 插画 / 漫画”。名录本身的工具在名录卷首的工具卡里，岛里不放东西；
 * 速切托盘从 Dock 上再点“画师”拉出。
 */
export function ArtistsPill({ artists, compact }: { artists: ArtistControls; compact: boolean }) {
  const { t } = useTranslation("subscriptions");
  if (!artists.current) return null;
  return (
    <>
      <button
        type="button"
        className="pw-top-btn"
        aria-label={t("compass.openDirectory")}
        onClick={artists.onOpenDirectory}
        data-kubai-trigger=""
      >
        <ArrowLeft size={16} strokeWidth={1.75} trigger="parent" />
        {!compact && <span className="pw-top-text">{t("compass.directory")}</span>}
      </button>
      <Sep />
      <span className="k-name pw-top-name">{artists.current.name}</span>
      <Segmented<ArtistKind>
        label={t("browse.artistKind")}
        value={artists.kind}
        onChange={artists.onKind}
        options={[
          { value: "illust", label: t("browse.illust") },
          { value: "manga", label: t("browse.manga") },
        ]}
      />
    </>
  );
}

/**
 * 订阅页左上的岛（订阅页补充件 §4）：榜单是“日榜 / 周榜 / 月榜 | 自动收图”，我的收藏是“公开 / 非公开、仅看未收 |
 * 同步收藏”，看一位画师时是“← 名录 | 画师名 | 插画 / 漫画”；其余去处没有。`compact` 是主区窄于 400 px。
 */
export function CompassTop({
  place,
  ranking,
  bookmarks,
  artists,
  compact,
}: {
  place: CompassPlace;
  ranking: RankingControls;
  bookmarks: BookmarkControls;
  artists: ArtistControls;
  compact: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  const content =
    place === "ranking" ? (
      <RankingPill ranking={ranking} compact={compact} />
    ) : place === "bookmarks" ? (
      <BookmarksPill bookmarks={bookmarks} compact={compact} />
    ) : place === "artists" && artists.current ? (
      <ArtistsPill artists={artists} compact={compact} />
    ) : null;
  if (!content) return null;
  return (
    <div className="pw-top-island" role="group" aria-label={t("compass.options")}>
      {content}
    </div>
  );
}
