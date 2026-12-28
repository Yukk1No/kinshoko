import { ArrowLeft, Check, ChevronDown } from "kubai-icons-react/line";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { RankingPeriod } from "../../bindings/RankingPeriod";
import { Menu, MenuCheckboxItem, MenuItem, MenuLabel, MenuPopup, MenuRadioItem, MenuSeparator } from "../../ui/Menu";
import { useArtistVisit } from "../../subscriptions/artistJump";
import { arcSpring } from "../../ui/motion";
import { useReducedMotion } from "../../ui/reducedMotion";
import { Segmented } from "../../ui/Segmented";
import { WarnIcon } from "../../ui/WarnIcon";
import { ArtistAvatar } from "../ArtistAvatar";
import { useArtistAvatar } from "../useArtistProfile";
import { DirectoryPill, type DirectoryTopControls } from "./DirectoryPill";
import { LibraryPicker, useLibraryHandoff, useCurrentLibrary } from "./libraries";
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

/** 自动收图（榜单）或自动同步（我的收藏）眼下的样子：开没开、收进的库在不在、读屏名称。 */
function useAutoCollect(label: string, auto: AutoCollect) {
  const { t } = useTranslation("subscriptions");
  const enabled = auto.subscriptionId !== null;
  const { name, state: library } = useCurrentLibrary(enabled ? auto.libraryId : null);
  const warn = enabled && (library === "offline" || library === "missing");
  const state = !enabled
    ? t("compass.autoOff", { name: label })
    : library === "offline"
      ? t("compass.autoOffline", { name: label })
      : library === "missing"
        ? t("compass.autoMissing", { name: label })
        : library === "loading"
          ? label
          : t("compass.autoOn", { name: label, library: name });
  return { enabled, warn, name, library, state };
}

/**
 * 自动收图的菜单项：开关，开着时下面写着收进哪个图库，另有一行“改收进的库”打开图库名单（`LibraryPicker`，由菜单的
 * 主人挂）。左上岛的自动收图菜单、主区很窄时收成一颗的选项菜单与 Dock 上再点当前去处弹出的菜单都用这一组。
 */
export function AutoCollectItems({
  label,
  auto,
  actions,
  onChangeLibrary,
}: {
  /** 开关的名字，如“自动收日榜”“同步收藏到图库”。 */
  label: string;
  auto: AutoCollect;
  actions: AutoCollectActions;
  onChangeLibrary: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const { name, state } = useCurrentLibrary(auto.libraryId);
  return (
    <>
      <MenuCheckboxItem
        checked={auto.subscriptionId !== null}
        disabled={auto.busy}
        closeOnClick={false}
        onCheckedChange={(on) => actions.onToggle(on)}
      >
        {label}
      </MenuCheckboxItem>
      {auto.subscriptionId !== null && (
        <>
          <MenuSeparator />
          {state !== "loading" && (
            <MenuLabel>
              {state === "missing"
                ? t("browse.savesIntoMissing")
                : t(state === "offline" ? "compass.intoOffline" : "compass.into", { library: name })}
            </MenuLabel>
          )}
          <MenuItem disabled={auto.busy} onClick={onChangeLibrary}>
            {t("browse.changeLibrary")}
          </MenuItem>
        </>
      )}
    </>
  );
}

/** 自动收图的图库名单：左上岛的两颗按钮与 Dock 共用，挂在打开菜单的那个按钮上。关掉自动收图后不再显示。 */
export function AutoCollectLibraryPicker({
  auto,
  actions,
  ...picker
}: {
  auto: AutoCollect;
  actions: AutoCollectActions;
} & Pick<ComponentProps<typeof LibraryPicker>, "open" | "anchor" | "side" | "align" | "offset" | "onClose">) {
  const id = auto.subscriptionId;
  if (id === null) return null;
  return (
    <LibraryPicker
      {...picker}
      current={auto.libraryId}
      disabled={auto.busy}
      onPick={(libraryId) => actions.onPickLibrary(id, libraryId)}
      onCreate={() => actions.onCreateLibrary(id)}
    />
  );
}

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
  label: string;
  auto: AutoCollect;
  actions: AutoCollectActions;
  compact: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  const { enabled, warn, name, library, state } = useAutoCollect(label, auto);
  const handoff = useLibraryHandoff();
  const autoText = compact ? t("compass.autoShort") : t("compass.autoCollect");
  return (
    <>
      <Menu.Root modal={false} onOpenChange={handoff.onMenuOpenChange}>
        <Menu.Trigger
          ref={handoff.trigger}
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
          <ChevronDown size={11} strokeWidth={2} trigger="parent" />
        </Menu.Trigger>
        <MenuPopup side="bottom" align="start" sideOffset={8} label={label} finalFocus={handoff.finalFocus}>
          <AutoCollectItems label={label} auto={auto} actions={actions} onChangeLibrary={handoff.show} />
        </MenuPopup>
      </Menu.Root>
      <AutoCollectLibraryPicker
        auto={auto}
        actions={actions}
        open={handoff.open}
        anchor={handoff.trigger.current}
        offset={8}
        onClose={handoff.close}
      />
    </>
  );
}

/**
 * 左岛很窄（< 176 px）时左上岛只剩一颗按钮（订阅页补充件 §4.4）：写着眼下的选项（如“日榜”“公开”），点开向下弹出
 * 全部选项与自动收图。自动收图的图库不在线时按钮带警示图标。
 */
function OptionsButton({
  text,
  label,
  autoLabel,
  auto,
  actions,
  children,
}: {
  text: string;
  label: string;
  autoLabel: string;
  auto: AutoCollect;
  actions: AutoCollectActions;
  children: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const { warn, state } = useAutoCollect(autoLabel, auto);
  const handoff = useLibraryHandoff();
  return (
    <>
      <Menu.Root modal={false} onOpenChange={handoff.onMenuOpenChange}>
        <Menu.Trigger
          ref={handoff.trigger}
          className="pw-top-btn"
          aria-label={t("compass.narrowOptions", { value: text, auto: state })}
          data-kubai-trigger=""
        >
          {warn && <WarnIcon />}
          <span className="pw-top-text">{text}</span>
          <ChevronDown size={11} strokeWidth={2} trigger="parent" />
        </Menu.Trigger>
        <MenuPopup side="bottom" align="start" sideOffset={8} label={label} finalFocus={handoff.finalFocus}>
          {children}
          <MenuSeparator />
          <AutoCollectItems label={autoLabel} auto={auto} actions={actions} onChangeLibrary={handoff.show} />
        </MenuPopup>
      </Menu.Root>
      <AutoCollectLibraryPicker
        auto={auto}
        actions={actions}
        open={handoff.open}
        anchor={handoff.trigger.current}
        offset={8}
        onClose={handoff.close}
      />
    </>
  );
}

const Sep = () => <span className="pw-top-sep" aria-hidden="true" />;

/** 左上岛按可用宽度分三档：宽、紧凑（短文字）、很窄（收成一颗按钮），见 SubscriptionCanvasFrame 的 fitFor。 */
export type TopFit = "wide" | "compact" | "narrow";

export function RankingPill({ ranking, fit }: { ranking: RankingControls; fit: TopFit }) {
  const { t } = useTranslation("subscriptions");
  const periods: RankingPeriod[] = ["day", "week", "month"];
  const autoLabel = t("browse.autoRanking", { ranking: t(`browse.${ranking.period}`) });
  if (fit === "narrow")
    return (
      <OptionsButton
        text={t(`browse.${ranking.period}`)}
        label={t("browse.rankingPeriod")}
        autoLabel={autoLabel}
        auto={ranking.auto}
        actions={ranking}
      >
        <RankingOptionItems ranking={ranking} />
      </OptionsButton>
    );
  return (
    <>
      <Segmented<RankingPeriod>
        label={t("browse.rankingPeriod")}
        value={ranking.period}
        onChange={ranking.onPeriod}
        options={periods.map((p) => ({
          value: p,
          label: fit === "compact" ? t(`compass.${p}Short`) : t(`browse.${p}`),
          ariaLabel: t(`browse.${p}`),
        }))}
      />
      <Sep />
      <AutoCollectControl label={autoLabel} auto={ranking.auto} actions={ranking} compact={fit === "compact"} />
    </>
  );
}

export function BookmarksPill({ bookmarks, fit }: { bookmarks: BookmarkControls; fit: TopFit }) {
  const { t } = useTranslation("subscriptions");
  if (fit === "narrow")
    return (
      <OptionsButton
        text={t(`browse.${bookmarks.visibility}`)}
        label={t("browse.bookmarksVisibility")}
        autoLabel={t("browse.syncBookmarks")}
        auto={bookmarks.auto}
        actions={bookmarks}
      >
        <BookmarkOptionItems bookmarks={bookmarks} />
      </OptionsButton>
    );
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
        <span className="pw-top-text">
          {fit === "compact" ? t("browse.notCollected") : t("compass.onlyUncollected")}
        </span>
      </button>
      <Sep />
      <AutoCollectControl
        label={t("browse.syncBookmarks")}
        auto={bookmarks.auto}
        actions={bookmarks}
        compact={fit === "compact"}
      />
    </>
  );
}

/** 榜单的周期菜单项：日榜、周榜、月榜。很窄时的一颗按钮与 Dock 上再点“榜单”都用它。 */
export function RankingOptionItems({ ranking }: { ranking: RankingControls }) {
  const { t } = useTranslation("subscriptions");
  const periods: RankingPeriod[] = ["day", "week", "month"];
  return (
    <Menu.RadioGroup value={ranking.period} onValueChange={(value) => ranking.onPeriod(value as RankingPeriod)}>
      {periods.map((p) => (
        <MenuRadioItem key={p} value={p}>
          {t(`browse.${p}`)}
        </MenuRadioItem>
      ))}
    </Menu.RadioGroup>
  );
}

/** 我的收藏的选项菜单项：公开或非公开、仅看未收。很窄时的一颗按钮与 Dock 上再点“我的收藏”都用它。 */
export function BookmarkOptionItems({ bookmarks }: { bookmarks: BookmarkControls }) {
  const { t } = useTranslation("subscriptions");
  return (
    <>
      <Menu.RadioGroup
        value={bookmarks.visibility}
        onValueChange={(value) => bookmarks.onVisibility(value as BookmarkVisibility)}
      >
        <MenuRadioItem value="public">{t("browse.public")}</MenuRadioItem>
        <MenuRadioItem value="private">{t("browse.private")}</MenuRadioItem>
      </Menu.RadioGroup>
      <MenuSeparator />
      <MenuCheckboxItem checked={bookmarks.onlyUncollected} onCheckedChange={(on) => bookmarks.onOnlyUncollected(on)}>
        {t("compass.onlyUncollected")}
      </MenuCheckboxItem>
    </>
  );
}

/** 顶栏和 Dock 指向同一个来处。名录返回后由 Dock 自己接回焦点。 */
export function artistBack(artists: ArtistControls) {
  if (artists.onBackToSearch)
    return { label: "browse.backToSearch", title: "browse.search", go: artists.onBackToSearch } as const;
  if (artists.onBackToLibrary)
    return { label: "compass.backToLibrary", title: "compass.library", go: artists.onBackToLibrary } as const;
  return { label: "compass.backToArtists", title: "browse.artists", go: artists.onOpenDirectory } as const;
}

/**
 * 看一位画师时的左上岛（订阅页补充件 §2.4、§4.4）。卷首名片还露着时只放“← 画师”，名字与作品类型在名片上；名片滚到
 * 顶行后面以后展开成“← 头像 名字 | 插画 / 漫画”。主区很窄时滚出后只有“← 头像”。两种样子之间各段按宽度展开、收起
 * （`Fold`），岛跟着伸缩，箭头不动。
 */
export function ArtistsPill({ artists, fit }: { artists: ArtistControls; fit: TopFit }) {
  const { t } = useTranslation("subscriptions");
  const still = useReducedMotion();
  const current = artists.current;
  const avatar = useArtistAvatar(current?.userId ?? "", current?.avatar);
  const back = useRef<HTMLButtonElement>(null);
  const destination = artistBack(artists);
  /** 从搜索或图库过来时把焦点交给返回按钮。带着作品来时焦点归查看器。 */
  const visit = useArtistVisit();
  const arrived = !!artists.onBackToSearch || (artists.onBackToLibrary !== undefined && !visit?.work);
  useEffect(() => {
    if (arrived) back.current?.focus({ preventScroll: true });
  }, [arrived]);
  if (!current) return null;
  const shown = artists.heroShown !== false;
  return (
    <>
      <button
        ref={back}
        type="button"
        className="pw-top-btn"
        aria-label={t(destination.label)}
        onClick={destination.go}
        data-kubai-trigger=""
      >
        <ArrowLeft size={16} strokeWidth={1.75} trigger="parent" />
        <Fold show={shown} still={still} className="pw-top-text">
          {t(destination.title)}
        </Fold>
      </button>
      <Fold show={!shown} still={still}>
        <ArtistAvatar name={current.name} avatar={avatar} className="pw-mini-avatar" />
        <Fold show={fit !== "narrow"} still={still}>
          <span className="k-name pw-top-name">{current.name}</span>
          <Sep />
          <Segmented<ArtistKind>
            label={t("browse.artistKind")}
            value={artists.kind}
            onChange={artists.onKind}
            options={[
              { value: "illust", label: t("browse.illust") },
              { value: "manga", label: t("browse.manga") },
            ]}
          />
        </Fold>
      </Fold>
    </>
  );
}

const FOLD_OPEN = { width: "auto", opacity: 1, transition: { width: arcSpring.morph, opacity: arcSpring.snappy } };
// 收起用不回弹的一档：宽度弹到 0 以下就不是合法值，那一帧会按原宽画出来。
const FOLD_SHUT = { width: 0, opacity: 0, transition: { width: arcSpring.smooth, opacity: arcSpring.snappy } };

/**
 * 左上岛里随卷首名片进退的一段（#195）：出现时从 0 宽展开并淡入，离开时收回 0 宽并淡出，中途反向时同一个节点从当前
 * 宽度接着走。宽度动画只在这一段上，岛的外壳跟着内容伸缩，所以圆角与玻璃不被拉伸，换去处、换画师时也没有形变。
 * 正在离开的一段不再接受焦点，也不再被读屏读到。减弱动效时不过渡，直接换成终态。
 */
function Fold({
  show,
  still,
  className = "",
  children,
}: {
  show: boolean;
  still: boolean;
  className?: string;
  children: ReactNode;
}) {
  const name = `pw-top-fold ${className}`.trimEnd();
  if (still)
    return show ? (
      <span className={name}>
        <span className="pw-top-fold-row">{children}</span>
      </span>
    ) : null;
  return (
    <AnimatePresence initial={false}>
      {show && (
        <FoldMotion key="fold" className={name}>
          {children}
        </FoldMotion>
      )}
    </AnimatePresence>
  );
}

function FoldMotion({ className, children }: { className: string; children: ReactNode }) {
  const present = useIsPresent();
  const [moving, setMoving] = useState(false);
  return (
    <motion.span
      className={className}
      initial={{ width: 0, opacity: 0 }}
      animate={FOLD_OPEN}
      exit={FOLD_SHUT}
      // 被打断的那一段不会报完成，新的一段会再报开始，所以这两个回调足以标出“正在动”。
      onAnimationStart={() => setMoving(true)}
      onAnimationComplete={() => setMoving(false)}
      data-moving={moving || undefined}
      inert={!present}
      aria-hidden={present ? undefined : true}
    >
      <span className="pw-top-fold-row">{children}</span>
    </motion.span>
  );
}

/**
 * 订阅页左上的岛（订阅页补充件 §4）：榜单是“日榜 / 周榜 / 月榜 | 自动收图”，我的收藏是“公开 / 非公开、仅看未收 |
 * 同步收藏”，看一位画师时见 `ArtistsPill`；其余去处没有。主区很窄时榜单与我的收藏收成一颗按钮。
 */
export function CompassTop({
  place,
  ranking,
  bookmarks,
  artists,
  directory,
  fit,
}: {
  place: CompassPlace;
  ranking: RankingControls;
  bookmarks: BookmarkControls;
  artists: ArtistControls;
  directory?: DirectoryTopControls;
  fit: TopFit;
}) {
  const { t } = useTranslation("subscriptions");
  const content =
    place === "ranking" ? (
      <RankingPill ranking={ranking} fit={fit} />
    ) : place === "bookmarks" ? (
      <BookmarksPill bookmarks={bookmarks} fit={fit} />
    ) : place === "artists" && artists.current ? (
      // 换一位画师就是新的一页：岛按新画师的样子直接摆好，不从上一位的样子形变过来。
      <ArtistsPill key={artists.current.userId} artists={artists} fit={fit} />
    ) : place === "artists" && directory ? (
      <DirectoryPill directory={directory} fit={fit} />
    ) : null;
  if (!content) return null;
  return (
    <div className="pw-top-island" role="group" aria-label={t("compass.options")}>
      {content}
    </div>
  );
}
