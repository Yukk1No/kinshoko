import { Check, ChevronDown, ChevronUp, LayoutGrid } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { RankingPeriod } from "../../bindings/RankingPeriod";
import { Menu, MenuCheckboxItem, MenuLabel, MenuPopup, MenuSeparator } from "../../ui/Menu";
import { Segmented } from "../../ui/Segmented";
import { WarnIcon } from "../../ui/WarnIcon";
import { LibraryChoiceItems, useLibraryRows } from "./libraries";
import type {
  ArtistControls,
  ArtistKind,
  AutoCollect,
  AutoCollectActions,
  BookmarkControls,
  BookmarkVisibility,
  RankingControls,
} from "./types";

/**
 * 自动收图（榜单）或自动同步（我的收藏）的开关与收进哪个图库，点开向上弹菜单。关着时写“自动收图”，开着时写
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
        className="pw-dock-pill-btn"
        data-state={enabled ? (warn ? "offline" : "on") : "off"}
        disabled={auto.busy}
        aria-label={state}
        data-kubai-trigger=""
      >
        {warn ? <WarnIcon /> : <span className="pw-dock-auto-dot" aria-hidden="true" />}
        {!enabled || library === "loading" ? (
          <span className="pw-dock-pill-text">{autoText}</span>
        ) : warn ? (
          <span className="pw-dock-pill-text">
            {library === "offline" ? t("compass.libraryOffline") : t("browse.savesIntoMissing")}
          </span>
        ) : (
          <>
            {!compact && <span className="pw-dock-pill-text">{t("browse.savesTo")}</span>}
            <span className="k-name">{name}</span>
          </>
        )}
        <ChevronDown size={13} strokeWidth={2} trigger="parent" />
      </Menu.Trigger>
      <MenuPopup side="top" align="end" sideOffset={10} label={label}>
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

const Sep = () => <span className="pw-dock-pill-sep" aria-hidden="true" />;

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
        className="pw-dock-pill-btn"
        aria-pressed={bookmarks.onlyUncollected}
        aria-label={t("compass.onlyUncollected")}
        onClick={() => bookmarks.onOnlyUncollected(!bookmarks.onlyUncollected)}
      >
        {bookmarks.onlyUncollected && <Check size={13} strokeWidth={2} trigger="none" />}
        <span className="pw-dock-pill-text">{compact ? t("browse.notCollected") : t("compass.onlyUncollected")}</span>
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

/** 画师去处的胶囊。名录时是“速切画师 ▲ | N 位画师”；看一位画师时是“画师名 ▲ | 插画/漫画 | 名录”。 */
export function ArtistsPill({
  artists,
  compact,
  trayOpen,
  onToggleTray,
}: {
  artists: ArtistControls;
  compact: boolean;
  trayOpen: boolean;
  onToggleTray: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const toggle = (
    <button
      type="button"
      className="pw-dock-pill-btn"
      data-tray-toggle=""
      aria-expanded={trayOpen}
      aria-label={artists.current ? undefined : t("compass.quickSwitch")}
      onClick={onToggleTray}
      data-kubai-trigger=""
    >
      {artists.current ? (
        <span className="k-name">{artists.current.name}</span>
      ) : (
        <span className="pw-dock-pill-text">{t("compass.quickSwitch")}</span>
      )}
      <ChevronUp size={13} strokeWidth={2} trigger="parent" />
    </button>
  );
  if (!artists.current)
    return (
      <>
        {toggle}
        <Sep />
        <span className="pw-dock-pill-stat k-description">{t("compass.artistCount", { count: artists.count })}</span>
      </>
    );
  return (
    <>
      {toggle}
      <Segmented<ArtistKind>
        label={t("browse.artistKind")}
        value={artists.kind}
        onChange={artists.onKind}
        options={[
          { value: "illust", label: t("browse.illust") },
          { value: "manga", label: t("browse.manga") },
        ]}
      />
      <button
        type="button"
        className="pw-dock-pill-btn"
        aria-label={t("compass.openDirectory")}
        onClick={artists.onOpenDirectory}
        data-kubai-trigger=""
      >
        <LayoutGrid size={13} strokeWidth={2} trigger="parent" />
        {!compact && <span className="pw-dock-pill-text">{t("compass.directory")}</span>}
      </button>
    </>
  );
}
