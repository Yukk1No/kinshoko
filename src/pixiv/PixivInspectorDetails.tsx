import {
  ArrowDownToLine,
  Check,
  ExternalLink,
  FolderInput,
  Heart,
  Images,
  MoreHorizontal,
  RotateCw,
} from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { Menu, MenuItem, MenuPopup } from "../ui/Menu";
import { Tip } from "../ui/Tip";
import { FollowButton } from "./FollowButton";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { collectedPlaces } from "./PixivCardCorners";
import type { Collecting } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { heartAction, pageCollected, workState } from "./workState";

// 订阅页详情面板的内容（#733，从 PixivInspector.tsx 原样移出）：一件作品、托盘里的页、几件作品。

const menuIcon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;

/** 一件作品：缩略图、标题、画师、页数、标签，图库与 pixiv 收藏两种状态，以及收藏、收图与打开的操作。 */
export function WorkDetails({
  work,
  collecting,
  onArtist,
  onOpen,
}: {
  work: PixivWork;
  collecting: Collecting;
  onArtist?: (artist: Artist) => void;
  onOpen: (work: PixivWork) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const openCollected = useOpenCollectedContext();
  const receipt = collecting.collected.get(work.id);
  const state = workState(work, receipt, feedback?.bookmarked(work) ?? work.bookmarked);
  const places = state.held ? collectedPlaces(t, receipt) : null;
  const following = feedback ? (feedback.followed(work.artist.userId) ?? work.followed) : null;
  const busy = collecting.busy.has(work.id);
  const bookmarking = feedback?.bookmarkPending(work.id) ?? false;
  const src = pixivImageSrc(work.pages[0]?.preview ?? "");
  const from = (e: { currentTarget: Element }) => e.currentTarget.closest(".pw-inspector");
  const panel = () => document.querySelector(".pw-inspector");
  const collectable = !state.animation;
  // 唯一的实底按钮（#736）：没收藏时是心形动作（收藏，或图已收齐时只在 pixiv 收藏），已收藏但还有页没收时是收进图库
  // （收了几页、知道缺哪几页时是“补收其余 N 页”，只收缺的页）。
  const heart = heartAction(state, !!feedback);
  const primary = heart ?? (collectable && !state.allCollected ? "collect" : null);
  const rest = state.pages - state.collectedPages;
  const collectLabel = state.partial ? t("browse.collectRest", { count: rest }) : t("browse.collect");
  return (
    <div className="pw-insp">
      <button type="button" className="pw-insp-preview" aria-label={t("browse.viewFull")} onClick={() => onOpen(work)}>
        {src && <img src={src} alt="" draggable={false} />}
      </button>
      <div className="pw-insp-head">
        <h2 className="k-title pw-insp-title">{work.title}</h2>
        <div className="pw-insp-artist">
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
        <p className="insp-file-meta pw-insp-meta">
          {work.width > 0 && work.height > 0 && (
            <span>
              {work.width} × {work.height}
            </span>
          )}
          {state.pages > 1 && <span>{t("browse.pages", { count: state.pages })}</span>}
        </p>
      </div>
      <dl className="pw-insp-state">
        <div>
          <dt className="k-section-label">{t("browse.libraryState")}</dt>
          <dd data-on={state.collectedPages > 0 || undefined}>
            {state.animation ? (
              t("browse.animationSkipped")
            ) : busy ? (
              t("browse.collecting")
            ) : state.held ? (
              <>
                <Check size={14} strokeWidth={2} trigger="none" />
                {state.allCollected || state.unverified
                  ? t("browse.collected")
                  : t("browse.collectedSome", { count: state.collectedPages, total: state.pages })}
              </>
            ) : (
              t("browse.notCollected")
            )}
          </dd>
        </div>
        {places && (
          <div className="pw-insp-places">
            <dt className="k-section-label">{t("browse.places")}</dt>
            <dd>{places}</dd>
          </div>
        )}
        <div>
          <dt className="k-section-label">{t("browse.pixivState")}</dt>
          <dd data-on={state.bookmarked || undefined}>
            {state.bookmarked && <Heart size={14} strokeWidth={2} className="pw-heart-filled" trigger="none" />}
            {state.bookmarked ? t("browse.favorited") : t("browse.notBookmarked")}
          </dd>
        </div>
      </dl>
      {/* 一个实底主操作，旁边是安静的在 pixiv 打开；其余收图方式与取消收藏收在菜单里。 */}
      <div className="pw-insp-actions">
        {primary === "favorite" && (
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy || bookmarking}
            onClick={(e) => collecting.collect(work, { bookmark: true, from: from(e) })}
          >
            {t("browse.favorite")}
          </button>
        )}
        {primary === "bookmark" && feedback && (
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy || bookmarking}
            onClick={() => void feedback.setBookmark(work, true)}
          >
            {t("browse.bookmark")}
          </button>
        )}
        {primary === "collect" && (
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy}
            onClick={(e) => collecting.collect(work, { missing: state.partial, from: from(e) })}
          >
            {collectLabel}
          </button>
        )}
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
        {(collectable || (feedback && state.bookmarked) || (openCollected && state.held)) && (
          <Menu.Root>
            <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={t("browse.moreActions")}>
              <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
            </Menu.Trigger>
            <MenuPopup label={t("browse.moreActions")} align="end" width={220}>
              {openCollected && state.held && (
                <MenuItem icon={menuIcon(Images)} onClick={() => openCollected(workTarget(work))}>
                  {t("browse.openCollected")}
                </MenuItem>
              )}
              {collectable && !state.allCollected && primary !== "collect" && (
                <MenuItem
                  icon={menuIcon(ArrowDownToLine)}
                  disabled={busy}
                  onClick={() => collecting.collect(work, { missing: state.partial, from: panel() })}
                >
                  {collectLabel}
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
              {feedback && state.bookmarked && (
                <MenuItem icon={menuIcon(Heart)} disabled={bookmarking} onClick={() => void feedback.unbookmark(work)}>
                  {t("browse.unbookmark")}
                </MenuItem>
              )}
            </MenuPopup>
          </Menu.Root>
        )}
      </div>
      <WorkTags work={work} />
    </div>
  );
}

function WorkTags({ work }: { work: PixivWork }) {
  const { t } = useTranslation("subscriptions");
  const names = work.displayTags ?? work.tags.map((tag) => tag.name);
  if (!names.length) return null;
  return (
    <section className="insp-sec" aria-label={t("browse.tags")}>
      <h4>{t("browse.tags")}</h4>
      <ul className="insp-chips">
        {names.map((name) => (
          <li key={name} className="insp-chip">
            {name}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * 托盘里选中的页（#734）：一页时是这一页的缩略图、页序与是否已收；几页时是页数。整件作品已收几页写在旁边。
 * 页上只收图，不写 pixiv 收藏：pixiv 收藏是整件作品的事，在这一摞上做。
 */
export function PageDetails({
  work,
  pages,
  collecting,
  onOpen,
}: {
  work: PixivWork;
  pages: number[];
  collecting: Collecting;
  onOpen: (work: PixivWork, page?: number) => void;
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
  const src = pixivImageSrc(work.pages[page]?.preview ?? "");
  const from = (e: { currentTarget: Element }) => e.currentTarget.closest(".pw-inspector");
  const panel = () => document.querySelector(".pw-inspector");
  return (
    <div className="pw-insp">
      {single && (
        <button
          type="button"
          className="pw-insp-preview"
          aria-label={t("browse.viewFull")}
          onClick={() => onOpen(work, page)}
        >
          {src && <img src={src} alt="" draggable={false} />}
        </button>
      )}
      <div className="pw-insp-head">
        <h2 className="k-title pw-insp-title">
          {single
            ? t("browse.page", { page: work.pages[page].sourcePage + 1, count: state.pages })
            : t("browse.selectedPages", { count: pages.length })}
        </h2>
        <p className="insp-file-meta pw-insp-meta">
          <span>{work.title}</span>
        </p>
      </div>
      <dl className="pw-insp-state">
        {!state.unverified && (
          <div>
            <dt className="k-section-label">{single ? t("browse.thisPage") : t("browse.libraryState")}</dt>
            <dd data-on={done > 0 || undefined}>
              {busy ? (
                t("browse.collecting")
              ) : done > 0 ? (
                <>
                  <Check size={14} strokeWidth={2} trigger="none" />
                  {allCollected
                    ? t("browse.collected")
                    : t("browse.collectedSome", { count: done, total: pages.length })}
                </>
              ) : (
                t("browse.notCollected")
              )}
            </dd>
          </div>
        )}
        <div>
          <dt className="k-section-label">{t("browse.wholeWork")}</dt>
          <dd data-on={state.held || undefined}>
            {state.allCollected || state.unverified
              ? t("browse.collected")
              : state.collectedPages > 0
                ? t("browse.collectedSome", { count: state.collectedPages, total: state.pages })
                : t("browse.notCollected")}
          </dd>
        </div>
      </dl>
      <div className="pw-insp-actions">
        {!allCollected && (
          <button
            type="button"
            className="k-btn is-primary"
            disabled={busy}
            onClick={(e) => collecting.collect(work, { pages, from: from(e) })}
          >
            {single ? t("browse.collectPage") : t("browse.collect")}
          </button>
        )}
        <a className="k-btn" href={work.pageUrl} target="_blank" rel="noreferrer">
          {t("browse.openOnPixiv")}
        </a>
        <Menu.Root>
          <Menu.Trigger className="k-icon-btn" data-kubai-trigger aria-label={t("browse.moreActions")}>
            <MoreHorizontal size={16} strokeWidth={1.75} trigger="parent" />
          </Menu.Trigger>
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
      </div>
      {single && <WorkTags work={work} />}
    </div>
  );
}

/** 选了几件：张数与批量处理（收藏、收进图库；收到别处先选保存目标，已收的也再收一次）。 */
export function ManyDetails({ works, collecting }: { works: PixivWork[]; collecting: Collecting }) {
  const { t } = useTranslation("subscriptions");
  return (
    <div className="pw-insp">
      <p className="k-title pw-insp-title">{t("browse.selectedWorks", { count: works.length })}</p>
      <div className="pw-insp-actions">
        <button
          type="button"
          className="k-btn is-primary"
          disabled={collecting.batching}
          onClick={() => collecting.collectMany(works, "favorite")}
        >
          {t("browse.favorite")}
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
    </div>
  );
}
