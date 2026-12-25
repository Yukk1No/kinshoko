import {
  ArrowDownToLine,
  Check,
  ChevronRight,
  ExternalLink,
  FolderInput,
  Heart,
  Images,
  LoaderCircle,
  MoreHorizontal,
  RotateCw,
  UserPlus,
  UserRoundCheck,
} from "kubai-icons-react/line";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { InspectorDetails, InspectorName, InspectorTags, InspectorTray } from "../shell/InspectorDetails";
import { InspectorLook, InspectorSize } from "../shell/InspectorSize";
import { ReadOnlyTag } from "../tags/TagChip";
import { Menu, MenuItem, MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { knownPageSizes } from "./pageSizes";
import { collectedPlaces } from "./PixivCardCorners";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { pageCollected, workState } from "./workState";

// 订阅页详情面板的内容（#733）：一件作品、托盘里的页、几件作品。
// 默认继承主图库标本卡的共用骨架与视觉规则（InspectorDetails、InspectorName、InspectorLook、InspectorSize、
// InspectorTags、InspectorTray）。动作与信息分离：紧凑动作行放一键双操作与独立动作（不撑满整宽、不两端拉开），
// 下方浅暖沙托盘只在有真实事实或异常状态时出现，且只放事实信息，不把操作按钮强塞进表格行。

const menuIcon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;

/** 一件作品：标题与画师、尺寸与页数、原作标签、紧凑动作行、按需纯事实托盘。 */
export function WorkDetails({
  work,
  collecting,
  onArtist,
}: {
  work: PixivWork;
  collecting: Collecting;
  onArtist?: (artist: Artist) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const openCollected = useOpenCollectedContext();
  const receipt = collecting.collected.get(work.id);
  const state = workState(work, receipt, feedback?.bookmarked(work) ?? work.bookmarked);
  const places = state.held ? collectedPlaces(t, receipt) : null;
  const unreadable = collecting.lookup.unreadable.has(work.id);

  const busy = collecting.busy.has(work.id);
  const bookmarking = feedback?.bookmarkPending(work.id) ?? false;
  const from = (e: { currentTarget: Element }) => e.currentTarget.closest(".pw-inspector");
  const panel = () => document.querySelector(".pw-inspector");
  const collectable = !state.animation;
  const canBookmark = Boolean(feedback && !feedback.expired);
  const canCollect = collectable && !state.allCollected;
  const canDoBoth = canBookmark && !state.bookmarked && canCollect;
  const rest = state.pages - state.collectedPages;
  const collectLabel = state.partial ? t("browse.collectRest", { count: rest }) : t("browse.collect");
  const collectTip = state.partial ? collectLabel : t("browse.onlyLocal");

  const hasActions = canBookmark || canCollect;
  const pixivFact = (!feedback && state.bookmarked) || Boolean(feedback?.expired);
  const libraryFact = state.animation || unreadable || state.held;
  const hasFacts = pixivFact || libraryFact;
  const fit = JSON.stringify([work, state, places, unreadable, Boolean(feedback), feedback?.expired]);

  const toggleBookmark = () => {
    if (!feedback || feedback.expired) return;
    if (state.bookmarked) void feedback.unbookmark(work);
    else collecting.collect(work, { bookmark: "only" });
  };
  const collectLocal = (event: { currentTarget: Element }) =>
    collecting.collect(work, { missing: state.partial, from: from(event) });

  return (
    <InspectorDetails fit={fit}>
      <WorkName work={work} onArtist={onArtist}>
        {(collectable || (openCollected && state.held)) && (
          <MoreActions>
            {openCollected && state.held && (
              <MenuItem icon={menuIcon(Images)} onClick={() => openCollected(workTarget(work))}>
                {t("browse.openCollected")}
              </MenuItem>
            )}
            {collectable && (state.allCollected || state.unverified) && (
              <MenuItem
                icon={menuIcon(RotateCw)}
                disabled={busy}
                onClick={() => collecting.collect(work, { again: true, from: panel() })}
              >
                {t("browse.collectAgain")}
              </MenuItem>
            )}
            {collectable && (
              <MenuItem
                icon={menuIcon(FolderInput)}
                disabled={busy}
                onClick={() => collecting.collect(work, { choose: true, from: panel() })}
              >
                {t("browse.collectElsewhere")}
              </MenuItem>
            )}
          </MoreActions>
        )}
      </WorkName>
      <WorkSize work={work} paging={work.pageCount > 1 && t("browse.pages", { count: work.pageCount })} />
      <WorkTags work={work} />
      {(hasActions || hasFacts) && (
        <div className="pw-insp-task" aria-busy={busy || bookmarking}>
          {hasActions && (
            <div className="pw-insp-actions">
              {canDoBoth ? (
                <>
                  <Tip label={t("browse.favoriteAndCollect")}>
                    <button
                      type="button"
                      aria-label={t("browse.favoriteAndCollect")}
                      className="k-btn"
                      disabled={busy || bookmarking}
                      onClick={(e) => {
                        if (e.detail < 2) collecting.collect(work, { bookmark: true, from: from(e) });
                      }}
                    >
                      <BothLabel />
                    </button>
                  </Tip>
                  <span className="pw-insp-sep" aria-hidden="true" />
                  <span className="pw-insp-singles">
                    <HeartIconButton
                      on={false}
                      label={t("browse.bookmark")}
                      tip={t("browse.onlyBookmark")}
                      busy={busy || bookmarking}
                      pending={bookmarking}
                      onPress={toggleBookmark}
                    />
                    <CollectIconButton label={collectLabel} tip={collectTip} busy={busy} onCollect={collectLocal} />
                  </span>
                </>
              ) : canCollect ? (
                <>
                  <Tip label={collectTip}>
                    <button
                      type="button"
                      className="k-btn"
                      data-kubai-trigger
                      aria-busy={busy}
                      disabled={busy}
                      onClick={(e) => {
                        if (e.detail < 2) collectLocal(e);
                      }}
                    >
                      {busy ? <Writing /> : <ArrowDownToLine size={14} strokeWidth={1.75} trigger="parent" />}
                      <span className="k-label">{collectLabel}</span>
                    </button>
                  </Tip>
                  {canBookmark && (
                    <HeartIconButton
                      on={state.bookmarked}
                      label={state.bookmarked ? t("browse.unbookmark") : t("browse.bookmark")}
                      tip={state.bookmarked ? t("browse.unbookmark") : t("browse.onlyBookmark")}
                      busy={busy || bookmarking}
                      pending={bookmarking}
                      onPress={toggleBookmark}
                    />
                  )}
                </>
              ) : (
                canBookmark &&
                (state.bookmarked ? (
                  <Tip label={t("browse.unbookmark")}>
                    <button
                      type="button"
                      className="k-btn is-quiet insp-like"
                      data-kubai-trigger
                      aria-pressed="true"
                      aria-busy={bookmarking}
                      aria-label={t("browse.unbookmark")}
                      disabled={busy || bookmarking}
                      onClick={(e) => {
                        if (e.detail < 2) toggleBookmark();
                      }}
                    >
                      <Heart className="pw-heart-filled" size={14} strokeWidth={1.75} trigger="parent" />
                      <span className="k-label">{t("browse.favorited")}</span>
                      {bookmarking && <Writing />}
                    </button>
                  </Tip>
                ) : (
                  <Tip label={t("browse.bookmark")}>
                    <button
                      type="button"
                      className="k-btn"
                      data-kubai-trigger
                      aria-pressed="false"
                      aria-busy={bookmarking}
                      disabled={busy || bookmarking}
                      onClick={(e) => {
                        if (e.detail < 2) toggleBookmark();
                      }}
                    >
                      <Heart size={14} strokeWidth={1.75} trigger="parent" />
                      <span className="k-label">{t("browse.bookmark")}</span>
                      {bookmarking && <Writing />}
                    </button>
                  </Tip>
                ))
              )}
            </div>
          )}
          {hasFacts && (
            <InspectorTray>
              {pixivFact && (
                <>
                  <dt>{t("browse.pixivLabel")}</dt>
                  <dd role="status" className="pw-insp-fact">
                    {!feedback ? (
                      <span>{t("browse.favorited")}</span>
                    ) : (
                      <span className="k-description">{t("reason.loginExpired")}</span>
                    )}
                  </dd>
                </>
              )}
              {libraryFact && (
                <>
                  <dt>{t("browse.libraryLabel")}</dt>
                  <dd role="status" className="pw-insp-fact">
                    {state.animation && <span className="k-description">{t("browse.animationSkipped")}</span>}
                    {state.allCollected && (
                      <span className="pw-insp-fact-held">
                        <Check size={13} strokeWidth={2} aria-hidden="true" trigger="none" />
                        {places ? (
                          <>
                            <span className="sr-only">{t("browse.collected")}</span>
                            <span role="group" aria-label={t("browse.places")}>
                              {places}
                            </span>
                          </>
                        ) : (
                          <span>{t("browse.collected")}</span>
                        )}
                      </span>
                    )}
                    {state.held && state.unverified && <span>{t("browse.collected")}</span>}
                    {state.partial && (
                      <span>{t("browse.collectedSome", { count: state.collectedPages, total: state.pages })}</span>
                    )}
                    {places && !state.allCollected && (
                      <span role="group" aria-label={t("browse.places")} className="k-description">
                        {places}
                      </span>
                    )}
                    {unreadable && <span className="k-description">{t("browse.receiptUnavailable")}</span>}
                  </dd>
                </>
              )}
            </InspectorTray>
          )}
        </div>
      )}
    </InspectorDetails>
  );
}

function MoreActions({ children }: { children: ReactNode }) {
  const { t } = useTranslation("subscriptions");
  return (
    <Menu.Root>
      <Tip label={t("browse.moreActions")}>
        <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={t("browse.moreActions")}>
          <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
        </Menu.Trigger>
      </Tip>
      <MenuPopup label={t("browse.moreActions")} align="end" width={220}>
        {children}
      </MenuPopup>
    </Menu.Root>
  );
}

function Writing({ size = 14 }: { size?: number }) {
  return (
    <span className="pw-insp-writing" aria-hidden="true">
      <LoaderCircle className="k-spinner" size={size} strokeWidth={2} trigger="none" />
    </span>
  );
}

/** “收藏 + 收图”：心形与收图箭头两个图标，和右侧独立图标一一对应。 */
function BothLabel() {
  const { t } = useTranslation("subscriptions");
  return (
    <>
      <span className="pw-insp-pair" aria-hidden="true">
        <Heart size={14} strokeWidth={1.75} trigger="none" />
        <ArrowDownToLine size={14} strokeWidth={1.75} trigger="none" />
      </span>
      <span className="k-label">{t("browse.bothShort")}</span>
    </>
  );
}

function HeartIconButton({
  on,
  label,
  tip,
  busy,
  pending,
  onPress,
}: {
  on: boolean;
  label: string;
  tip: string;
  busy: boolean;
  pending: boolean;
  onPress: () => void;
}) {
  return (
    <Tip label={tip}>
      <button
        type="button"
        className="k-icon-btn insp-like"
        data-kubai-trigger
        aria-pressed={on}
        aria-busy={pending}
        aria-label={label}
        disabled={busy}
        onClick={(e) => {
          if (e.detail < 2) onPress();
        }}
      >
        <Heart className={on ? "pw-heart-filled" : undefined} size={16} strokeWidth={1.75} trigger="parent" />
        {pending && <Writing size={10} />}
      </button>
    </Tip>
  );
}

function CollectIconButton({
  label,
  tip,
  busy,
  onCollect,
}: {
  label: string;
  tip: string;
  busy: boolean;
  onCollect: (event: { currentTarget: Element }) => void;
}) {
  return (
    <Tip label={tip}>
      <button
        type="button"
        className="k-icon-btn"
        data-kubai-trigger
        aria-label={label}
        aria-busy={busy}
        disabled={busy}
        onClick={(event) => {
          if (event.detail < 2) onCollect(event);
        }}
      >
        {busy ? <Writing /> : <ArrowDownToLine size={16} strokeWidth={1.75} trigger="parent" />}
      </button>
    </Tip>
  );
}

/** 名字一栏：作品名是标题，下面是画师与关注，行尾是在 pixiv 打开与更多操作（`children`）。选中几页时标题写页数。 */
function WorkName({
  work,
  onArtist,
  children,
  selected,
}: {
  work: PixivWork;
  onArtist?: (artist: Artist) => void;
  children: ReactNode;
  /** 选中了几页；给了就当标题，作品名写在下面。 */
  selected?: string;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const following = feedback ? (feedback.followed(work.artist.userId) ?? work.followed) : null;
  const followPending = feedback?.followPending(work.artist.userId) ?? false;
  const ArtistIcon = following ? UserRoundCheck : UserPlus;
  return (
    <InspectorName
      actions={
        <div className="insp-acts">
          <OpenWork work={work} />
          {children}
        </div>
      }
    >
      <h2 className="k-title pw-insp-name">{selected ?? work.title}</h2>
      {selected && <p className="pw-insp-by">{work.title}</p>}
      <div className="pw-insp-by">
        {onArtist ? (
          <button type="button" className="insp-link" data-kubai-trigger onClick={() => onArtist(work.artist)}>
            <span>{work.artist.name}</span>
            <ChevronRight size={11} aria-hidden="true" trigger="parent" strokeWidth={2} />
          </button>
        ) : (
          <span>{work.artist.name}</span>
        )}
        {feedback && following !== null && (
          <Tip label={following ? t("browse.unfollowArtist") : t("browse.follow")}>
            <button
              type="button"
              className="k-icon-btn is-sm"
              data-kubai-trigger
              aria-label={following ? t("browse.followed") : t("browse.follow")}
              aria-pressed={following}
              disabled={followPending}
              aria-busy={followPending && !feedback.expired}
              onClick={(event) => {
                if (event.detail < 2) void feedback.setFollow(work.artist, !following);
              }}
            >
              <ArtistIcon size={14} strokeWidth={1.75} trigger="parent" />
              {followPending && !feedback.expired && <Writing size={10} />}
            </button>
          </Tip>
        )}
      </div>
    </InspectorName>
  );
}

/**
 * 尺寸一行，行尾是有几页或第几页（`paging`）。pixiv 只给第一页的尺寸：别的页只在托盘量过预览图时写比例，
 * 没量过就只写第几页，不借第一页的。
 */
function WorkSize({ work, page = 0, paging }: { work: PixivWork; page?: number; paging: string | false }) {
  const size = page === 0 ? work : knownPageSizes(work)?.[page];
  const label = paging && <span className="pw-insp-paging">{paging}</span>;
  const sized = Boolean(size && size.width > 0 && size.height > 0);
  if (!sized && !label) return null;
  return (
    <InspectorLook>
      <InspectorSize
        width={sized ? size?.width : undefined}
        height={sized ? size?.height : undefined}
        estimated={page > 0}
      >
        {label}
      </InspectorSize>
    </InspectorLook>
  );
}

function OpenWork({ work }: { work: PixivWork }) {
  const { t } = useTranslation("subscriptions");
  return (
    <Tip label={t("browse.openOnPixiv")}>
      <a
        className="k-icon-btn"
        data-kubai-trigger
        href={work.pageUrl}
        target="_blank"
        rel="noreferrer"
        aria-label={t("browse.openOnPixiv")}
      >
        <ExternalLink size={16} strokeWidth={1.75} trigger="parent" />
      </a>
    </Tip>
  );
}

/** pixiv 给的作品标签，只读。没有标签时整块不出现。 */
function WorkTags({ work }: { work: PixivWork }) {
  const names = work.displayTags ?? work.tags.map((tag) => tag.name);
  if (names.length === 0) return null;
  return (
    <InspectorTags>
      <ul className="tag-list k-tag-chips">
        {names.map((name) => (
          <ReadOnlyTag key={name}>{name}</ReadOnlyTag>
        ))}
      </ul>
    </InspectorTags>
  );
}

/**
 * 托盘里选中的页（#734）：动作行区分当前页收图与整作 pixiv 收藏（写明“pixiv 整作”，避免范围歧义）；
 * 整件作品的已收进度或异常放在下方按需出现的纯事实托盘。
 */
export function PageDetails({
  work,
  pages,
  collecting,
  onArtist,
}: {
  work: PixivWork;
  pages: number[];
  collecting: Collecting;
  onArtist?: (artist: Artist) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const openCollected = useOpenCollectedContext();
  const receipt = collecting.collected.get(work.id);
  const state = workState(work, receipt, feedback?.bookmarked(work) ?? work.bookmarked);
  const busy = collecting.busy.has(work.id);
  const bookmarking = feedback?.bookmarkPending(work.id) ?? false;
  const unreadable = collecting.lookup.unreadable.has(work.id);
  const single = pages.length === 1;
  const page = pages[0];
  // 旧版多页记录不知道收的是哪几页：页上不说收没收，也不按页跳到图库。
  const done = pages.filter((p) => pageCollected(receipt, work.pages[p].sourcePage)).length;
  const allCollected = done === pages.length;
  const from = (e: { currentTarget: Element }) => e.currentTarget.closest(".pw-inspector");
  const panel = () => document.querySelector(".pw-inspector");
  const canBookmark = Boolean(feedback && !feedback.expired);
  const wholeAction = state.bookmarked ? t("browse.unbookmark") : t("browse.bookmark");
  const wholeLabel = t("browse.wholeBookmark", { action: wholeAction });
  const pixivFact = (!feedback && state.bookmarked) || Boolean(feedback?.expired);
  const libraryFact = unreadable || state.held;
  const hasFacts = pixivFact || libraryFact;
  const fit = JSON.stringify([work, pages, state, done, unreadable, Boolean(feedback), feedback?.expired]);

  return (
    <InspectorDetails fit={fit}>
      <WorkName
        work={work}
        onArtist={onArtist}
        selected={single ? undefined : t("browse.selectedPages", { count: pages.length })}
      >
        <MoreActions>
          {openCollected && single && done > 0 && (
            <MenuItem icon={menuIcon(Images)} onClick={() => openCollected(pageTarget(work, page))}>
              {t("browse.openCollected")}
            </MenuItem>
          )}
          {allCollected && (
            <MenuItem
              icon={menuIcon(RotateCw)}
              disabled={busy}
              onClick={() => collecting.collect(work, { pages, again: true, from: panel() })}
            >
              {t("browse.collectAgain")}
            </MenuItem>
          )}
          <MenuItem
            icon={menuIcon(FolderInput)}
            disabled={busy}
            onClick={() => collecting.collect(work, { pages, choose: true, from: panel() })}
          >
            {t("browse.collectElsewhere")}
          </MenuItem>
        </MoreActions>
      </WorkName>
      {single && (
        <WorkSize
          work={work}
          page={page}
          paging={t("browse.page", { page: work.pages[page].sourcePage + 1, count: state.pages })}
        />
      )}
      {single && <WorkTags work={work} />}
      <div className="pw-insp-task" aria-busy={busy || bookmarking}>
        <div className="pw-insp-actions">
          {allCollected ? (
            <span role="status" className="pw-insp-done">
              <Check size={14} strokeWidth={2} aria-hidden="true" trigger="none" />
              {single ? t("browse.pageHeld") : t("browse.collected")}
            </span>
          ) : (
            <button
              type="button"
              className="k-btn"
              data-kubai-trigger
              aria-busy={busy}
              disabled={busy}
              onClick={(e) => {
                if (e.detail < 2) collecting.collect(work, { pages, from: from(e) });
              }}
            >
              {busy ? <Writing /> : <ArrowDownToLine size={14} strokeWidth={1.75} trigger="parent" />}
              <span className="k-label">{single ? t("browse.collectPage") : t("browse.collect")}</span>
            </button>
          )}
          {canBookmark && (
            <>
              <span className="pw-insp-sep" aria-hidden="true" />
              <Tip label={wholeLabel}>
                <button
                  type="button"
                  className="k-btn is-quiet insp-like"
                  data-kubai-trigger
                  aria-pressed={state.bookmarked}
                  aria-busy={bookmarking}
                  aria-label={wholeLabel}
                  disabled={busy || bookmarking}
                  onClick={(e) => {
                    if (e.detail > 1) return;
                    if (state.bookmarked) void feedback?.unbookmark(work);
                    else collecting.collect(work, { bookmark: "only" });
                  }}
                >
                  <Heart
                    className={state.bookmarked ? "pw-heart-filled" : undefined}
                    size={14}
                    strokeWidth={1.75}
                    trigger="parent"
                  />
                  <span className="k-label">{t("browse.pixivWork")}</span>
                  {bookmarking && <Writing />}
                </button>
              </Tip>
            </>
          )}
        </div>
        {hasFacts && (
          <InspectorTray>
            {pixivFact && (
              <>
                <dt>{t("browse.pixivWork")}</dt>
                <dd role="status" className="pw-insp-fact">
                  {!feedback ? (
                    <span>{t("browse.favorited")}</span>
                  ) : (
                    <span className="k-description">{t("reason.loginExpired")}</span>
                  )}
                </dd>
              </>
            )}
            {libraryFact && (
              <>
                <dt>{t("browse.libraryLabel")}</dt>
                <dd role="status" className="pw-insp-fact">
                  {unreadable ? (
                    <span className="k-description">{t("browse.receiptUnavailable")}</span>
                  ) : (
                    <>
                      <span>
                        {state.unverified
                          ? t("browse.workHeld")
                          : state.allCollected
                            ? t("browse.allHeld")
                            : t("browse.collectedSome", { count: state.collectedPages, total: state.pages })}
                      </span>
                      {!single && done > 0 && !allCollected && (
                        <span className="k-description">
                          {t("browse.selectionHeld", { count: done, total: pages.length })}
                        </span>
                      )}
                    </>
                  )}
                </dd>
              </>
            )}
          </InspectorTray>
        )}
      </div>
    </InspectorDetails>
  );
}

/** 选了几件：紧凑动作行放“收藏 + 收图”与两个独立批量动作，不套事实托盘、不撑满整宽。 */
export function ManyDetails({ works, collecting }: { works: PixivWork[]; collecting: Collecting }) {
  const { t } = useTranslation("subscriptions");
  return (
    <InspectorDetails fit={works.length}>
      <InspectorName>
        <h2 className="k-title">{t("browse.selectedWorks", { count: works.length })}</h2>
      </InspectorName>
      <div className="pw-insp-task" aria-busy={collecting.batching}>
        <div className="pw-insp-actions">
          <Tip label={t("browse.favoriteAndCollect")}>
            <button
              type="button"
              className="k-btn"
              aria-label={t("browse.favoriteAndCollect")}
              disabled={collecting.batching}
              onClick={() => collecting.collectMany(works, "favorite")}
            >
              <BothLabel />
            </button>
          </Tip>
          <span className="pw-insp-sep" aria-hidden="true" />
          <span className="pw-insp-singles">
            <Tip label={t("browse.onlyLocal")}>
              <button
                type="button"
                className="k-icon-btn"
                data-kubai-trigger
                aria-label={t("browse.collect")}
                disabled={collecting.batching}
                onClick={() => collecting.collectMany(works, "collect")}
              >
                <ArrowDownToLine size={16} strokeWidth={1.75} trigger="parent" />
              </button>
            </Tip>
            <Tip label={t("browse.collectElsewhere")}>
              <button
                type="button"
                className="k-icon-btn"
                data-kubai-trigger
                aria-label={t("browse.collectElsewhere")}
                disabled={collecting.batching}
                onClick={() => collecting.collectMany(works, "collect", { choose: true })}
              >
                <FolderInput size={16} strokeWidth={1.75} trigger="parent" />
              </button>
            </Tip>
          </span>
        </div>
      </div>
    </InspectorDetails>
  );
}
