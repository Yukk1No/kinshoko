import { Check, ExternalLink, FolderInput, Heart, Images, MoreHorizontal, RotateCw } from "kubai-icons-react/line";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { InspectorDetails, InspectorMetadata } from "../shell/InspectorDetails";
import { Menu, MenuItem, MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { FollowButton } from "./FollowButton";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { collectedPlaces } from "./PixivCardCorners";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { pageCollected, workState } from "./workState";

// 订阅页详情面板的内容（#733，从 PixivInspector.tsx 原样移出）：一件作品、托盘里的页、几件作品。

const menuIcon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;

/** 一件作品：标题、画师、页数、标签，图库与 pixiv 收藏两种状态，以及收藏、收图与打开的操作。 */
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

  const busy = collecting.busy.has(work.id);
  const bookmarking = feedback?.bookmarkPending(work.id) ?? false;
  const from = (e: { currentTarget: Element }) => e.currentTarget.closest(".pw-inspector");
  const panel = () => document.querySelector(".pw-inspector");
  const collectable = !state.animation;
  const rest = state.pages - state.collectedPages;
  const collectLabel = state.partial ? t("browse.collectRest", { count: rest }) : t("browse.collect");
  return (
    <InspectorDetails tags={workTags(work)}>
      <WorkHeading work={work} onArtist={onArtist}>
        {(collectable || (openCollected && state.held)) && (
          <Menu.Root>
            <Tip label={t("browse.moreActions")}>
              <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={t("browse.moreActions")}>
                <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
              </Menu.Trigger>
            </Tip>
            <MenuPopup label={t("browse.moreActions")} align="end" width={220}>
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
            </MenuPopup>
          </Menu.Root>
        )}
      </WorkHeading>
      <div className="pw-insp-task" aria-busy={busy || bookmarking}>
        <BookmarkRow work={work} busy={busy} />
        <div className="pw-insp-row">
          <span>
            <Images size={16} trigger="none" aria-hidden="true" />
            {t("browse.libraryLabel")}
          </span>
          {state.animation ? (
            t("browse.animationSkipped")
          ) : state.allCollected ? (
            <span role="status">
              <Check size={15} trigger="none" aria-hidden="true" />
              {t("browse.collected")}
            </span>
          ) : (
            <button
              type="button"
              className="k-btn is-sm"
              disabled={busy}
              aria-label={collectLabel}
              onClick={(e) => collecting.collect(work, { missing: state.partial, from: from(e) })}
            >
              {busy ? t("browse.collecting") : state.partial ? collectLabel : t("browse.addShort")}
            </button>
          )}
        </div>
        <div role="status" className="pw-insp-receipt insp-file-meta">
          {state.held &&
            !state.allCollected &&
            (state.unverified
              ? t("browse.collected")
              : t("browse.collectedSome", { count: state.collectedPages, total: state.pages }))}
          {places && (
            <span role="group" aria-label={t("browse.places")}>
              {places}
            </span>
          )}
          {collecting.lookup.unreadable.has(work.id) && t("browse.receiptUnavailable")}
        </div>
        {feedback && !feedback.expired && !state.bookmarked && collectable && !state.allCollected && (
          <Tip label={t("browse.favoriteAndCollect")}>
            <button
              type="button"
              aria-label={t("browse.favoriteAndCollect")}
              className="k-btn is-primary pw-insp-both"
              disabled={busy || bookmarking}
              onClick={(e) => collecting.collect(work, { bookmark: true, from: from(e) })}
            >
              {t("browse.bothShort")}
            </button>
          </Tip>
        )}
      </div>
    </InspectorDetails>
  );
}

function BookmarkRow({ work, busy, whole = false }: { work: PixivWork; busy: boolean; whole?: boolean }) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const on = feedback?.bookmarked(work) ?? work.bookmarked;
  if (!feedback && !on) return null;
  const pending = feedback?.bookmarkPending(work.id) ?? false;
  const action = on ? t("browse.unbookmark") : t("browse.bookmark");
  const verb = whole
    ? on
      ? t("browse.removeWhole")
      : t("browse.bookmarkWhole")
    : on
      ? t("browse.removeBookmark")
      : t("browse.favorite");
  const name = whole ? t("browse.wholeBookmark", { action }) : action;
  return (
    <div className="pw-insp-row">
      <span>
        <Heart className={on ? "pw-heart-filled" : undefined} size={16} trigger="none" aria-hidden="true" />
        {t("browse.pixivLabel")}
      </span>
      {!feedback ? (
        t("browse.favorited")
      ) : feedback.expired ? (
        <span className="insp-file-meta">{t("reason.loginExpired")}</span>
      ) : (
        <Tip label={name}>
          <button
            type="button"
            className="k-btn is-sm"
            aria-label={name}
            disabled={busy || pending}
            onClick={(e) => {
              if (e.detail > 1) return;
              if (on) void feedback.unbookmark(work);
              else void feedback.setBookmark(work, true);
            }}
          >
            {pending ? t("browse.savingBookmark") : verb}
          </button>
        </Tip>
      )}
    </div>
  );
}

function WorkHeading({
  work,
  onArtist,
  children,
  title,
  pageSelection = false,
}: {
  work: PixivWork;
  onArtist?: (artist: Artist) => void;
  children: ReactNode;
  title?: string;
  pageSelection?: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const following = feedback ? (feedback.followed(work.artist.userId) ?? work.followed) : null;
  return (
    <div className="pw-insp-head">
      <h2 className="insp-file-name">{title ?? work.title}</h2>
      <div className="pw-insp-actions">
        <OpenWork work={work} />
        {children}
      </div>
      <div className="insp-file-meta pw-insp-artist">
        {onArtist ? (
          <button type="button" className="pw-insp-link" onClick={() => onArtist(work.artist)}>
            {work.artist.name}
          </button>
        ) : (
          <span>{work.artist.name}</span>
        )}
        {feedback && following !== null && (
          <FollowButton
            quiet
            followed={following}
            busy={feedback.followPending(work.artist.userId)}
            onToggle={() => void feedback.setFollow(work.artist, !following)}
          />
        )}
      </div>

      {work.width > 0 && work.height > 0 ? (
        <InspectorMetadata
          summary={
            !pageSelection && work.pageCount > 1 ? t("browse.pages", { count: work.pageCount }) : t("browse.dimensions")
          }
        >
          {work.width} × {work.height}
        </InspectorMetadata>
      ) : (
        !pageSelection &&
        work.pageCount > 1 && <span className="insp-file-meta">{t("browse.pages", { count: work.pageCount })}</span>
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

function workTags(work: PixivWork) {
  return { items: work.tags.map(({ name }) => ({ key: name, label: name })) };
}

/**
 * 托盘里选中的页（#734）：一页时是这一页的页序与是否已收；几页时是页数。整件作品已收几页写在旁边。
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
  const openCollected = useOpenCollectedContext();
  const receipt = collecting.collected.get(work.id);
  const state = workState(work, receipt);
  const busy = collecting.busy.has(work.id);
  const single = pages.length === 1;
  const page = pages[0];
  // 旧版多页记录不知道收的是哪几页：页上不说收没收，也不按页跳到图库。
  const done = pages.filter((p) => pageCollected(receipt, work.pages[p].sourcePage)).length;
  const allCollected = done === pages.length;
  const from = (e: { currentTarget: Element }) => e.currentTarget.closest(".pw-inspector");
  const panel = () => document.querySelector(".pw-inspector");
  const collectButton = (
    <button
      type="button"
      className="k-btn is-sm"
      disabled={busy}
      onClick={(e) => collecting.collect(work, { pages, from: from(e) })}
    >
      {busy ? t("browse.collecting") : single ? t("browse.collectPage") : t("browse.collect")}
    </button>
  );
  return (
    <InspectorDetails tags={single ? workTags(work) : undefined}>
      <WorkHeading
        work={work}
        onArtist={onArtist}
        pageSelection
        title={single ? undefined : t("browse.selectedPages", { count: pages.length })}
      >
        <Menu.Root>
          <Tip label={t("browse.moreActions")}>
            <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={t("browse.moreActions")}>
              <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
            </Menu.Trigger>
          </Tip>
          <MenuPopup label={t("browse.moreActions")} align="end" width={220}>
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
          </MenuPopup>
        </Menu.Root>
      </WorkHeading>
      <div className="pw-insp-task" aria-busy={busy}>
        <BookmarkRow work={work} busy={busy} whole />
        <div className="pw-insp-row">
          <span>
            <Images size={16} trigger="none" aria-hidden="true" />
            {single ? t("browse.page", { page: work.pages[page].sourcePage + 1, count: state.pages }) : work.title}
          </span>
          {allCollected ? <span>{single ? t("browse.pageHeld") : t("browse.collected")}</span> : collectButton}
        </div>
        <div role="status" className="pw-insp-receipt insp-file-meta">
          {collecting.lookup.unreadable.has(work.id)
            ? t("browse.receiptUnavailable")
            : state.held && (
                <>
                  {state.unverified
                    ? t("browse.workHeld")
                    : state.allCollected
                      ? t("browse.allHeld")
                      : t("browse.collectedSome", { count: state.collectedPages, total: state.pages })}
                  {!single && done > 0 && !allCollected && (
                    <span>{t("browse.selectionHeld", { count: done, total: pages.length })}</span>
                  )}
                </>
              )}
        </div>
      </div>
    </InspectorDetails>
  );
}

/** 选了几件：张数与批量处理（收藏、收进图库；收到别处先选保存目标，已收的也再收一次）。 */
export function ManyDetails({ works, collecting }: { works: PixivWork[]; collecting: Collecting }) {
  const { t } = useTranslation("subscriptions");
  return (
    <InspectorDetails>
      <p className="k-title pw-insp-title">{t("browse.selectedWorks", { count: works.length })}</p>
      <div className="pw-insp-actions">
        <button
          type="button"
          className="k-btn is-primary"
          disabled={collecting.batching}
          onClick={() => collecting.collectMany(works, "favorite")}
        >
          {t("browse.bothShort")}
        </button>
        <button
          type="button"
          className="k-btn is-quiet"
          disabled={collecting.batching}
          onClick={() => collecting.collectMany(works, "collect")}
        >
          {t("browse.collect")}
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
    </InspectorDetails>
  );
}
