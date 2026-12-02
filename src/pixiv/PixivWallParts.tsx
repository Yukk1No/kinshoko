import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowDownToLine,
  Checkbox,
  ExternalLink,
  FolderInput,
  Heart,
  Images,
  Maximize,
  RotateCw,
  User,
  UserMinus,
  UserPlus,
} from "kubai-icons-react/line";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { MenuCheckboxItem, MenuItem, MenuSeparator, PointerMenu } from "../ui/Menu";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { usePixivInspectorContext } from "./PixivInspector";
import type { CollectedPages, CollectManyOptions, CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { useSubscriptionsContext } from "./useSubscriptions";
import { type BatchMode, pageCollected, type WorkReceipt, workState } from "./workState";

/**
 * 右键菜单的对象：一件或几件作品（右键的作品不在选择里时只是它），托盘里同一件作品的一页或几页（#734），
 * 或墙上的空白处。
 */
export type MenuTarget =
  | { kind: "works"; works: PixivWork[]; point: { x: number; y: number } }
  | { kind: "pages"; work: PixivWork; pages: number[]; point: { x: number; y: number } }
  | { kind: "blank"; point: { x: number; y: number } };

const icon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;

/**
 * 墙的右键菜单（#733），与选中状态一致：一件作品时是打开、在图库里查看（已收时）、收藏、收进图库、收到别处、
 * 取消 pixiv 收藏、在 pixiv 打开、查看这位画师与关注；几件作品时是“收藏”“收进图库”与“收到别处…”（先选保存目标）
 * 三种批量处理；空白处是全选。都带详情面板的开关。
 */
export function WorkMenu({
  target,
  collected,
  busy,
  onOpen,
  onCollect,
  onCollectMany,
  batching = false,
  onArtist,
  onSelectAll,
  onClose,
}: {
  target: MenuTarget;
  collected: CollectedPages;
  busy: ReadonlySet<string>;
  onOpen: (work: PixivWork, page?: number) => void;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onCollectMany?: (works: PixivWork[], mode: BatchMode, options?: CollectManyOptions) => void;
  /** 一次批量处理还没做完：批量处理都先不能点。 */
  batching?: boolean;
  onArtist?: (artist: Artist) => void;
  onSelectAll: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const inspector = usePixivInspectorContext();
  const details = inspector && (
    <>
      <MenuSeparator />
      <MenuCheckboxItem checked={inspector.open} onCheckedChange={inspector.toggle} kbd="I">
        {t("browse.details")}
      </MenuCheckboxItem>
    </>
  );
  if (target.kind === "blank") {
    return (
      <PointerMenu point={target.point} label={t("browse.wall")} onClose={onClose}>
        <MenuItem icon={icon(Checkbox)} kbd="Ctrl A" onClick={onSelectAll}>
          {t("browse.selectAll")}
        </MenuItem>
        {details}
      </PointerMenu>
    );
  }
  if (target.kind === "pages") {
    return (
      <PageMenu
        work={target.work}
        pages={target.pages}
        point={target.point}
        collected={collected.get(target.work.id)}
        busy={busy.has(target.work.id)}
        onOpen={onOpen}
        onCollect={onCollect}
        onClose={onClose}
      >
        {details}
      </PageMenu>
    );
  }
  const { works } = target;
  if (works.length > 1) {
    return (
      <PointerMenu point={target.point} label={t("browse.selectedWorks", { count: works.length })} onClose={onClose}>
        {onCollectMany && (
          <>
            <MenuItem icon={icon(Heart)} disabled={batching} onClick={() => onCollectMany(works, "favorite")}>
              {t("browse.favorite")}
            </MenuItem>
            <MenuItem icon={icon(ArrowDownToLine)} disabled={batching} onClick={() => onCollectMany(works, "collect")}>
              {t("browse.collect")}
            </MenuItem>
            <MenuItem
              icon={icon(FolderInput)}
              disabled={batching}
              onClick={() => onCollectMany(works, "collect", { choose: true })}
            >
              {t("browse.collectElsewhere")}
            </MenuItem>
          </>
        )}
        {details}
      </PointerMenu>
    );
  }
  return (
    <SingleWorkMenu
      work={works[0]}
      point={target.point}
      collected={collected.get(works[0].id)}
      busy={busy.has(works[0].id)}
      onOpen={onOpen}
      onCollect={onCollect}
      onArtist={onArtist}
      onClose={onClose}
    >
      {details}
    </SingleWorkMenu>
  );
}

function SingleWorkMenu({
  work,
  point,
  collected,
  busy,
  onOpen,
  onCollect,
  onArtist,
  onClose,
  children,
}: {
  work: PixivWork;
  point: { x: number; y: number };
  collected: WorkReceipt | undefined;
  busy: boolean;
  onOpen: (work: PixivWork) => void;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onArtist?: (artist: Artist) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const subs = useSubscriptionsContext();
  const openCollected = useOpenCollectedContext();
  const state = workState(work, collected, feedback?.bookmarked(work) ?? work.bookmarked);
  const collectable = !!onCollect && !state.animation;
  const bookmarking = feedback?.bookmarkPending(work.id) ?? false;
  const following = feedback ? (feedback.followed(work.artist.userId) ?? work.followed) : null;
  const userId = work.artist.userId;
  const removing = subs?.artist(userId);
  const followLocked =
    !feedback ||
    feedback.followPending(userId) ||
    !!subs?.pending(`artist:${userId}`) ||
    (!!removing && !!subs?.pending(removing.id)) ||
    (!!subs && !subs.ready);
  const card = () => document.querySelector(`.pw-card[data-work="${CSS.escape(work.id)}"]`);
  const done = state.allCollected && state.bookmarked;
  return (
    <PointerMenu
      point={point}
      label={t("browse.work", { title: work.title, artist: work.artist.name })}
      onClose={onClose}
    >
      <MenuItem icon={icon(Maximize)} kbd="Enter" onClick={() => onOpen(work)}>
        {t("browse.open")}
      </MenuItem>
      {openCollected && state.held && (
        <MenuItem icon={icon(Images)} onClick={() => openCollected(workTarget(work))}>
          {t("browse.openCollected")}
        </MenuItem>
      )}
      {collectable && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={icon(Heart)}
            disabled={busy || done || bookmarking}
            onClick={() => onCollect(work, { bookmark: true, from: card() })}
          >
            {done ? t("browse.favorited") : t("browse.favorite")}
          </MenuItem>
          {!state.allCollected && (
            <MenuItem
              icon={icon(ArrowDownToLine)}
              disabled={busy}
              onClick={() => onCollect(work, { missing: state.partial, from: card() })}
            >
              {state.partial
                ? t("browse.collectRest", { count: state.pages - state.collectedPages })
                : t("browse.collect")}
            </MenuItem>
          )}
          {(state.allCollected || state.unverified) && (
            <MenuItem
              icon={icon(RotateCw)}
              disabled={busy}
              onClick={() => onCollect(work, { again: true, from: card() })}
            >
              {t("browse.collectAgain")}
            </MenuItem>
          )}
          <MenuItem
            icon={icon(FolderInput)}
            disabled={busy}
            onClick={() => onCollect(work, { choose: true, from: card() })}
          >
            {t("browse.collectElsewhere")}
          </MenuItem>
          {feedback && state.bookmarked && (
            <MenuItem icon={icon(Heart)} disabled={bookmarking} onClick={() => void feedback.unbookmark(work)}>
              {t("browse.unbookmark")}
            </MenuItem>
          )}
        </>
      )}
      <MenuSeparator />
      <MenuItem icon={icon(ExternalLink)} onClick={() => window.open(work.pageUrl, "_blank", "noreferrer")}>
        {t("browse.openOnPixiv")}
      </MenuItem>
      {onArtist && (
        <MenuItem icon={icon(User)} onClick={() => onArtist(work.artist)}>
          {t("browse.viewArtist")}
        </MenuItem>
      )}
      {feedback && following !== null && (
        <MenuItem
          icon={following ? icon(UserMinus) : icon(UserPlus)}
          disabled={followLocked}
          onClick={() => void feedback.setFollow(work.artist, !following)}
        >
          {following ? t("browse.unfollow") : t("browse.follow")}
        </MenuItem>
      )}
      {children}
    </PointerMenu>
  );
}

/**
 * 托盘里的页（#734）：只对这几页收图，不写 pixiv 收藏（pixiv 收藏是整件作品的事，在这一摞上做）。一页时有打开；
 * 这几页都已收时是“再收一次”。
 */
function PageMenu({
  work,
  pages,
  point,
  collected,
  busy,
  onOpen,
  onCollect,
  onClose,
  children,
}: {
  work: PixivWork;
  pages: number[];
  point: { x: number; y: number };
  collected: WorkReceipt | undefined;
  busy: boolean;
  onOpen: (work: PixivWork, page?: number) => void;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const openCollected = useOpenCollectedContext();
  const single = pages.length === 1;
  // 旧版多页记录不知道收的是哪几页：页上按没收处理，也不按页跳到图库。
  const allCollected = pages.every((page) => pageCollected(collected, work.pages[page].sourcePage));
  const from = () =>
    [...document.querySelectorAll<HTMLElement>(".pw-card.is-tray-page")].find(
      (el) => el.dataset.work === work.id && el.dataset.page === String(pages[0]),
    ) ?? null;
  return (
    <PointerMenu
      point={point}
      label={
        single
          ? t("browse.pageCard", { title: work.title, page: work.pages[pages[0]].sourcePage + 1 })
          : t("browse.selectedPages", { count: pages.length })
      }
      onClose={onClose}
    >
      {single && (
        <MenuItem icon={icon(Maximize)} kbd="Enter" onClick={() => onOpen(work, pages[0])}>
          {t("browse.open")}
        </MenuItem>
      )}
      {openCollected && single && allCollected && (
        <MenuItem icon={icon(Images)} onClick={() => openCollected(pageTarget(work, pages[0]))}>
          {t("browse.openCollected")}
        </MenuItem>
      )}
      {onCollect && (
        <>
          {single && <MenuSeparator />}
          {allCollected ? (
            <MenuItem
              icon={icon(RotateCw)}
              disabled={busy}
              onClick={() => onCollect(work, { pages, again: true, from: from() })}
            >
              {t("browse.collectAgain")}
            </MenuItem>
          ) : (
            <MenuItem
              icon={icon(ArrowDownToLine)}
              disabled={busy}
              onClick={() => onCollect(work, { pages, from: from() })}
            >
              {single ? t("browse.collectPage") : t("browse.collect")}
            </MenuItem>
          )}
          <MenuItem
            icon={icon(FolderInput)}
            disabled={busy}
            onClick={() => onCollect(work, { pages, choose: true, from: from() })}
          >
            {t("browse.collectElsewhere")}
          </MenuItem>
        </>
      )}
      <MenuSeparator />
      <MenuItem icon={icon(ExternalLink)} onClick={() => window.open(work.pageUrl, "_blank", "noreferrer")}>
        {t("browse.openOnPixiv")}
      </MenuItem>
      {children}
    </PointerMenu>
  );
}
