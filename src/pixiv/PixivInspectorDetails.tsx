import {
  Check,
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
import { InspectorDetails, InspectorMetadata } from "../shell/InspectorDetails";
import { Menu, MenuItem, MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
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
        <BookmarkRow work={work} busy={busy} collecting={collecting} />
        <div className="pw-insp-row">
          <span>{t("browse.libraryLabel")}</span>
          {state.animation ? (
            t("browse.animationSkipped")
          ) : state.allCollected ? (
            <Held label={t("browse.collected")} />
          ) : (
            <AddButton
              label={collectLabel}
              busy={busy}
              progress={
                state.partial
                  ? t("browse.collectedSome", { count: state.collectedPages, total: state.pages })
                  : undefined
              }
              onAdd={(e) => collecting.collect(work, { missing: state.partial, from: from(e) })}
            />
          )}
        </div>
        <div role="status" className="pw-insp-receipt insp-file-meta">
          {state.held && state.unverified && t("browse.collected")}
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
              className="k-btn is-sm pw-insp-both"
              disabled={busy || bookmarking}
              onClick={(e) => {
                if (e.detail < 2) collecting.collect(work, { bookmark: true, from: from(e) });
              }}
            >
              <BothIcons />
              {t("browse.bothShort")}
            </button>
          </Tip>
        )}
      </div>
    </InspectorDetails>
  );
}

function Writing() {
  return (
    <span className="pw-insp-writing" aria-hidden="true">
      <LoaderCircle className="k-spinner" size={12} strokeWidth={2} trigger="none" />
    </span>
  );
}

function BothIcons() {
  return (
    <span className="pw-insp-pair" aria-hidden="true">
      <Heart size={14} strokeWidth={1.75} trigger="none" />
      <Images size={14} strokeWidth={1.75} trigger="none" />
    </span>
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
  progress,
  onAdd,
}: {
  label: string;
  busy: boolean;
  progress?: string;
  onAdd: (event: { currentTarget: Element }) => void;
}) {
  return (
    <Tip label={label}>
      <button
        type="button"
        className="k-icon-btn pw-insp-toggle"
        data-kubai-trigger
        data-progress={progress ? "" : undefined}
        aria-label={label}
        aria-busy={busy}
        disabled={busy}
        onClick={(event) => {
          if (event.detail < 2) onAdd(event);
        }}
      >
        {progress && <span className="insp-file-meta">{progress}</span>}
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
    <div className="pw-insp-row">
      <span>{whole ? t("browse.pixivWork") : t("browse.pixivLabel")}</span>
      {!feedback ? (
        t("browse.favorited")
      ) : feedback.expired ? (
        <span className="insp-file-meta">{t("reason.loginExpired")}</span>
      ) : (
        <Tip label={name}>
          <button
            type="button"
            className="k-icon-btn pw-insp-toggle"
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
  const followPending = feedback?.followPending(work.artist.userId) ?? false;
  const ArtistIcon = following ? UserRoundCheck : UserPlus;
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
          <Tip label={following ? t("browse.unfollowArtist") : t("browse.follow")}>
            <button
              type="button"
              className="k-icon-btn pw-insp-toggle"
              data-kubai-trigger
              aria-label={following ? t("browse.followed") : t("browse.follow")}
              aria-pressed={following}
              disabled={followPending}
              aria-busy={followPending && !feedback.expired}
              onClick={(event) => {
                if (event.detail < 2) void feedback.setFollow(work.artist, !following);
              }}
            >
              <ArtistIcon size={16} strokeWidth={1.75} trigger="parent" />
              {followPending && !feedback.expired && <Writing />}
            </button>
          </Tip>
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
  const names = work.displayTags ?? work.tags.map((tag) => tag.name);
  return { items: names.map((name) => ({ key: name, label: name })) };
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
    <AddButton
      label={single ? t("browse.collectPage") : t("browse.collect")}
      busy={busy}
      onAdd={(e) => collecting.collect(work, { pages, from: from(e) })}
    />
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
        <BookmarkRow work={work} busy={busy} collecting={collecting} whole />
        <div className="pw-insp-row">
          <span>
            <span>{t("browse.libraryLabel")}</span>
            <span className="insp-file-meta">
              {single ? t("browse.page", { page: work.pages[page].sourcePage + 1, count: state.pages }) : work.title}
            </span>
          </span>
          {allCollected ? <Held label={single ? t("browse.pageHeld") : t("browse.collected")} /> : collectButton}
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
          <BothIcons />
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
