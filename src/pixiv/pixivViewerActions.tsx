import {
  ArrowDownToLine,
  Check,
  ExternalLink,
  FolderInput,
  Heart,
  Images,
  RotateCw,
  User,
} from "kubai-icons-react/line";
import { type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import type { DockItem } from "../ui/Dock";
import { MenuItem, MenuSeparator } from "../ui/Menu";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import type { CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { heartAction, pageCollected, type WorkReceipt, workState } from "./workState";

const dockIcon = (Icon: typeof Heart) => <Icon size={19} strokeWidth={1.75} trigger="parent" />;
const menuIcon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;

/**
 * 订阅页查看器里的订阅动作（#735，#738 的两格分治）：
 *
 * - 作品一格（心形）：没收藏时是唯一的实底主操作“收藏”（写 pixiv 收藏并收进图库；图已收齐或是动图时是“在 pixiv 收藏”）；
 *   已收藏时是按下的心形“取消 pixiv 收藏”，不删已收的图。
 * - 图库一格：单页作品收齐了是勾形“已收”，点开是在图库里查看、再收一次与收到别处；已收藏但还没收时“收进图库”是主操作。
 *   多页作品这一格只管眼下这一页（“只收这一页”或这一页的勾形）。没收藏、也没收的单页作品不另放“收进图库”：它在右键菜单里。
 * - “在图库里查看”：这一页能证实已收时按页打开；否则作品收过就按整件打开（旧版多页记录不按页跳）。
 * - “在 pixiv 打开”一直在。钉住、复制、在资源管理器中显示、回收站这些资料库参考图的动作不在这里。
 *
 * 一格 Dock 至多一个实底主按钮。
 */
export function usePixivViewerActions({
  work,
  page,
  collected,
  busy,
  onCollect,
  onArtist,
  from,
}: {
  work: PixivWork;
  page: number;
  collected: WorkReceipt | undefined;
  busy: boolean;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onArtist?: (artist: Artist) => void;
  /** 收好的图从哪里飞向图标轨上的图库图标。 */
  from: () => Element | null;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const openCollected = useOpenCollectedContext();
  const state = workState(work, collected, feedback?.bookmarked(work) ?? work.bookmarked);
  const heart = heartAction(state, !!feedback);
  const bookmarking = feedback?.bookmarkPending(work.id) ?? false;
  const collectable = !!onCollect && !state.animation;
  const multi = state.pages > 1;
  const thisPage = pageCollected(collected, work.pages[page].sourcePage);
  const onlyPage = multi ? [page] : null;
  const done = multi ? thisPage : state.allCollected;
  // 在这一页上刚收藏、刚收好时心形与勾形轻轻一跳；翻到别的页、打开查看器时已是这样的不跳。
  const changed = useRef<{ key: string; bookmarked: boolean; done: boolean; pop: Set<"heart" | "check"> } | null>(null);
  const key = `${work.id}:${page}`;
  const before = changed.current;
  const pop = before?.key === key ? before.pop : new Set<"heart" | "check">();
  if (before?.key === key) {
    if (!before.bookmarked && state.bookmarked) pop.add("heart");
    if (!before.done && done) pop.add("check");
  }
  changed.current = { key, bookmarked: state.bookmarked, done, pop };
  const popClass = (mark: "heart" | "check") => (pop.has(mark) ? " is-new" : "");

  const favorite = () => onCollect?.(work, { bookmark: true, from: from() });
  const bookmark = () => void feedback?.setBookmark(work, true);
  const unbookmark = () => void feedback?.unbookmark(work);
  const collect = (options: CollectOptions = {}) => onCollect?.(work, { from: from(), ...options });
  const openOnPixiv = () => window.open(work.pageUrl, "_blank", "noreferrer");
  const viewInLibrary =
    openCollected && state.held
      ? () => openCollected(multi && thisPage ? pageTarget(work, page) : workTarget(work))
      : null;
  const viewInLibraryItem = viewInLibrary && (
    <MenuItem icon={menuIcon(Images)} onClick={viewInLibrary}>
      {t("browse.openCollected")}
    </MenuItem>
  );

  /** 图库那一格点开的小菜单：在图库里查看、已收的这一页（或整件）再收一次、收到别处。 */
  const collectedMenu = (
    <>
      {viewInLibraryItem}
      <MenuItem icon={menuIcon(RotateCw)} disabled={busy} onClick={() => collect({ pages: onlyPage, again: true })}>
        {t("browse.collectAgain")}
      </MenuItem>
      <MenuItem icon={menuIcon(FolderInput)} disabled={busy} onClick={() => collect({ pages: onlyPage, choose: true })}>
        {t("browse.collectElsewhere")}
      </MenuItem>
    </>
  );

  const slots: DockItem[] = [];
  if (heart === "favorite" && onCollect)
    slots.push({
      id: "favorite",
      label: t("browse.favorite"),
      tone: "primary",
      icon: dockIcon(Heart),
      disabled: busy || bookmarking,
    });
  else if (heart === "bookmark")
    slots.push({
      id: "bookmark",
      label: t("browse.bookmark"),
      tone: "primary",
      icon: dockIcon(Heart),
      disabled: bookmarking,
    });
  else if (feedback && state.bookmarked)
    slots.push({
      id: "unbookmark",
      label: t("browse.unbookmark"),
      pressed: true,
      icon: <span className={`pw-viewer-heart is-on${popClass("heart")}`}>{dockIcon(Heart)}</span>,
      disabled: bookmarking,
    });
  const primaryTaken = slots.some((slot) => slot !== "sep" && slot.tone === "primary");
  if (collectable) {
    if (done)
      slots.push({
        id: "collected",
        label: multi ? t("browse.pageCollected") : t("browse.collectedInLibrary"),
        icon: <span className={`pw-viewer-check${popClass("check")}`}>{dockIcon(Check)}</span>,
        disabled: busy,
        menu: collectedMenu,
        menuWidth: 200,
      });
    else if (multi)
      slots.push({
        id: "collectPage",
        label: t("browse.collectPage"),
        tone: primaryTaken ? undefined : "primary",
        icon: dockIcon(ArrowDownToLine),
        disabled: busy,
      });
    else if (!primaryTaken)
      slots.push({
        id: "collect",
        label: t("browse.collect"),
        tone: "primary",
        icon: dockIcon(ArrowDownToLine),
        disabled: busy,
      });
  }
  const openItem: DockItem = { id: "openOnPixiv", label: t("browse.openOnPixiv"), icon: dockIcon(ExternalLink) };

  const onDock = (id: string): boolean => {
    if (id === "favorite") favorite();
    else if (id === "bookmark") bookmark();
    else if (id === "unbookmark") unbookmark();
    else if (id === "collectPage") collect({ pages: [page] });
    else if (id === "collect") collect();
    else if (id === "openOnPixiv") openOnPixiv();
    else return false;
    return true;
  };

  /** 右键菜单里的订阅动作：Dock 上的那几样，加上次级的收图方式、在 pixiv 打开与查看这位画师。 */
  const menu: ReactNode = (
    <>
      {heart === "favorite" && onCollect && (
        <MenuItem icon={menuIcon(Heart)} disabled={busy || bookmarking} onClick={favorite}>
          {t("browse.favorite")}
        </MenuItem>
      )}
      {heart === "bookmark" && (
        <MenuItem icon={menuIcon(Heart)} disabled={bookmarking} onClick={bookmark}>
          {t("browse.bookmark")}
        </MenuItem>
      )}
      {viewInLibraryItem}
      {collectable && multi && !thisPage && (
        <MenuItem icon={menuIcon(ArrowDownToLine)} disabled={busy} onClick={() => collect({ pages: [page] })}>
          {t("browse.collectPage")}
        </MenuItem>
      )}
      {collectable && !state.allCollected && (
        <MenuItem icon={menuIcon(ArrowDownToLine)} disabled={busy} onClick={() => collect()}>
          {multi ? t("browse.collectWork") : t("browse.collect")}
        </MenuItem>
      )}
      {collectable && (multi ? thisPage : state.allCollected) && (
        <MenuItem icon={menuIcon(RotateCw)} disabled={busy} onClick={() => collect({ pages: onlyPage, again: true })}>
          {t("browse.collectAgain")}
        </MenuItem>
      )}
      {collectable && (
        <MenuItem
          icon={menuIcon(FolderInput)}
          disabled={busy}
          onClick={() => collect({ pages: onlyPage, choose: true })}
        >
          {t("browse.collectElsewhere")}
        </MenuItem>
      )}
      {feedback && state.bookmarked && (
        <MenuItem icon={menuIcon(Heart)} disabled={bookmarking} onClick={unbookmark}>
          {t("browse.unbookmark")}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem icon={menuIcon(ExternalLink)} onClick={openOnPixiv}>
        {t("browse.openOnPixiv")}
      </MenuItem>
      {onArtist && (
        <MenuItem icon={menuIcon(User)} onClick={() => onArtist(work.artist)}>
          {t("browse.viewArtist")}
        </MenuItem>
      )}
    </>
  );

  return { slots, openItem, onDock, menu };
}
