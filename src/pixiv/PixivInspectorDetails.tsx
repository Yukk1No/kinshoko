import {
  Check,
  ChevronRight,
  ExternalLink,
  FolderInput,
  Heart,
  Images,
  LoaderCircle,
  Plus,
  UserPlus,
  UserRoundCheck,
  MoreHorizontal,
  RotateCw,
} from "kubai-icons-react/line";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { InspectorFit } from "../library/InspectorFit";
import { InspectorDetails, InspectorName, InspectorTags } from "../shell/InspectorDetails";
import { InspectorSize } from "../shell/InspectorSize";
import { ReadOnlyTag } from "../tags/TagChip";
import { Menu, MenuItem, MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { knownPageSizes } from "./pageSizes";
import { collectedPlaces } from "./PixivCardCorners";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { pageCollected, workState } from "./workState";

// 订阅页详情面板的内容（#733）：一件作品、托盘里的页、几件作品。名字一栏、尺寸行、标签和高度规则与图库共用
// （InspectorName、InspectorSize、InspectorTags、InspectorFit），这里只写订阅才有的操作与状态。

const menuIcon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;

/** 一件作品：标题、画师、尺寸与页数，图库与 pixiv 收藏两种状态和它们的操作，标签。 */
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
  const rest = state.pages - state.collectedPages;
  const canDoBoth = feedback && !feedback.expired && !state.bookmarked && collectable && !state.allCollected;
  return (
    <InspectorDetails>
      <InspectorFit content={JSON.stringify([work, state, places, unreadable, Boolean(feedback), feedback?.expired])}>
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
        <div className="pw-insp-task" aria-busy={busy || bookmarking}>
          <dl className="insp-facts">
            <BookmarkRow work={work} busy={busy} collecting={collecting} />
            <Destination
              label={t("browse.libraryLabel")}
              action={
                state.animation ? null : state.allCollected ? (
                  <Held label={t("browse.collected")} />
                ) : (
                  <AddButton
                    label={state.partial ? t("browse.collectRest", { count: rest }) : t("browse.collect")}
                    busy={busy}
                    onAdd={(e) => collecting.collect(work, { missing: state.partial, from: from(e) })}
                  />
                )
              }
            >
              {state.animation && <span className="insp-file-meta">{t("browse.animationSkipped")}</span>}
              {state.held && state.unverified && <span>{t("browse.collected")}</span>}
              {state.partial && (
                <span>{t("browse.collectedSome", { count: state.collectedPages, total: state.pages })}</span>
              )}
              {places && (
                <span
                  role="group"
                  aria-label={t("browse.places")}
                  className={state.partial || state.unverified ? "k-description" : undefined}
                >
                  {places}
                </span>
              )}
              {unreadable && <span className="insp-file-meta">{t("browse.receiptUnavailable")}</span>}
            </Destination>
          </dl>
          {canDoBoth && (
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
          )}
        </div>
        <WorkTags work={work} />
      </InspectorFit>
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

function Writing() {
  return (
    <span className="pw-insp-writing" aria-hidden="true">
      <LoaderCircle className="k-spinner" size={12} strokeWidth={2} trigger="none" />
    </span>
  );
}

/** “收藏 + 收图”：心形和图集两个图标，加这几个字。 */
function BothLabel() {
  const { t } = useTranslation("subscriptions");
  return (
    <>
      <span className="pw-insp-pair" aria-hidden="true">
        <Heart size={14} strokeWidth={1.75} trigger="none" />
        <Images size={14} strokeWidth={1.75} trigger="none" />
      </span>
      <span className="k-label">{t("browse.bothShort")}</span>
    </>
  );
}

/** 一个去向占一行：左边写去向，中间写眼下的情形，动作总在右边同一个位置。 */
function Destination({ label, action, children }: { label: string; action: ReactNode; children?: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>
        <div role="status" className="pw-insp-say">
          {children}
        </div>
        {action}
      </dd>
    </>
  );
}

function Held({ label }: { label: string }) {
  return (
    <Tip label={label}>
      <span role="status" className="pw-insp-held">
        <Check size={16} strokeWidth={1.75} trigger="none" />
        <span className="sr-only">{label}</span>
      </span>
    </Tip>
  );
}

function AddButton({
  label,
  busy,
  onAdd,
}: {
  label: string;
  busy: boolean;
  onAdd: (event: { currentTarget: Element }) => void;
}) {
  return (
    <Tip label={label}>
      <button
        type="button"
        className="k-icon-btn"
        data-kubai-trigger
        aria-label={label}
        aria-busy={busy}
        disabled={busy}
        onClick={(event) => {
          if (event.detail < 2) onAdd(event);
        }}
      >
        {busy ? <Writing /> : <Plus size={16} strokeWidth={1.75} trigger="parent" />}
      </button>
    </Tip>
  );
}

/** pixiv 收藏一行，始终作用于整件作品。取消能撤销，直接做；新增收藏先确认公开或非公开（`collecting` 弹出确认框）。 */
function BookmarkRow({
  work,
  busy,
  collecting,
  whole = false,
}: {
  work: PixivWork;
  busy: boolean;
  collecting: Collecting;
  whole?: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const on = feedback?.bookmarked(work) ?? work.bookmarked;
  if (!feedback && !on) return null;
  const pending = feedback?.bookmarkPending(work.id) ?? false;
  const action = on ? t("browse.unbookmark") : t("browse.bookmark");
  const name = whole ? t("browse.wholeBookmark", { action }) : action;
  return (
    <Destination
      label={whole ? t("browse.pixivWork") : t("browse.pixivLabel")}
      action={
        feedback &&
        !feedback.expired && (
          <Tip label={name}>
            <button
              type="button"
              className="k-icon-btn insp-like"
              data-kubai-trigger
              aria-pressed={on}
              aria-busy={pending}
              aria-label={name}
              disabled={busy || pending}
              onClick={(e) => {
                if (e.detail > 1) return;
                if (on) void feedback.unbookmark(work);
                else collecting.collect(work, { bookmark: "only" });
              }}
            >
              <Heart className={on ? "pw-heart-filled" : undefined} size={16} strokeWidth={1.75} trigger="parent" />
              {pending && <Writing />}
            </button>
          </Tip>
        )
      }
    >
      {!feedback && <span>{t("browse.favorited")}</span>}
      {feedback?.expired && <span className="insp-file-meta">{t("reason.loginExpired")}</span>}
    </Destination>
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
              {followPending && !feedback.expired && <Writing />}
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
  const sized = size && size.width > 0 && size.height > 0;
  if (!sized && !label) return null;
  return (
    <div className="insp-look">
      {sized ? (
        <InspectorSize width={size.width} height={size.height} estimated={page > 0}>
          {label}
        </InspectorSize>
      ) : (
        <div className="insp-size">{label}</div>
      )}
    </div>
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
 * 托盘里选中的页（#734）：一页时是这一页的页序与是否已收；几页时是页数。整件作品已收几页写在图库一行。
 * 收图只作用于选中的页，单列的 pixiv 收藏始终作用于整件作品。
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
  const state = workState(work, receipt);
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
  return (
    <InspectorDetails>
      <InspectorFit
        content={JSON.stringify([work, pages, state, done, unreadable, Boolean(feedback), feedback?.expired])}
      >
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
        <div className="pw-insp-task" aria-busy={busy || bookmarking}>
          <dl className="insp-facts">
            <BookmarkRow work={work} busy={busy} collecting={collecting} whole />
            <Destination
              label={t("browse.libraryLabel")}
              action={
                allCollected ? (
                  <Held label={single ? t("browse.pageHeld") : t("browse.collected")} />
                ) : (
                  <AddButton
                    label={single ? t("browse.collectPage") : t("browse.collect")}
                    busy={busy}
                    onAdd={(e) => collecting.collect(work, { pages, from: from(e) })}
                  />
                )
              }
            >
              {unreadable ? (
                <span className="insp-file-meta">{t("browse.receiptUnavailable")}</span>
              ) : (
                state.held && (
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
                )
              )}
            </Destination>
          </dl>
        </div>
        {single && <WorkTags work={work} />}
      </InspectorFit>
    </InspectorDetails>
  );
}

/** 选了几件：件数与批量处理（收进图库、收藏加收图；收到别处先选保存目标，已收的也再收一次）。 */
export function ManyDetails({ works, collecting }: { works: PixivWork[]; collecting: Collecting }) {
  const { t } = useTranslation("subscriptions");
  return (
    <InspectorDetails>
      <InspectorFit content={works.length}>
        <InspectorName>
          <h2 className="k-title">{t("browse.selectedWorks", { count: works.length })}</h2>
        </InspectorName>
        <div className="pw-insp-task" aria-busy={collecting.batching}>
          <div className="pw-insp-batch">
            <button
              type="button"
              className="k-btn is-quiet is-sm"
              data-kubai-trigger
              disabled={collecting.batching}
              onClick={() => collecting.collectMany(works, "collect")}
            >
              <Plus size={16} aria-hidden="true" strokeWidth={1.75} trigger="parent" />
              <span className="k-label">{t("browse.collect")}</span>
            </button>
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
          </div>
          <button
            type="button"
            className="k-btn"
            disabled={collecting.batching}
            onClick={() => collecting.collectMany(works, "favorite")}
          >
            <BothLabel />
          </button>
        </div>
      </InspectorFit>
    </InspectorDetails>
  );
}
