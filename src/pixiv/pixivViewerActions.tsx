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
import { useWallCommands } from "../wall/kit";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { CommandMenuItems, type PixivCommand } from "./PixivWallParts";
import type { CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { type HeartAction, heartAction, pageCollected, type WorkReceipt, type WorkState, workState } from "./workState";

const dockIcon = (Icon: typeof Heart) => <Icon size={19} strokeWidth={1.75} trigger="parent" />;
const menuIcon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;

/** 查看器动作的对象：眼下这一页，与作品的收藏、收图状态。 */
type ViewerTarget = {
  work: PixivWork;
  page: number;
  state: WorkState;
  heart: HeartAction;
  multi: boolean;
  thisPage: boolean;
  busy: boolean;
  collectDisabled: boolean;
  bookmarking: boolean;
  collectable: boolean;
};

/** 图库那一格（已收时）点开的小菜单里的几项。 */
const COLLECTED_MENU = new Set(["openCollected", "collectAgain", "collectElsewhere"]);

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
 * 一格 Dock 至多一个实底主按钮。Dock、图库那一格的小菜单与右键菜单读同一张动作表（`wall/kit` 的 `useWallCommands`）：
 * Dock 按 id 派发，菜单按表里的条件列出。
 */
export function usePixivViewerActions({
  work,
  page,
  collected,
  busy,
  collectDisabled = false,
  onCollect,
  onArtist,
  from,
}: {
  work: PixivWork;
  page: number;
  collected: WorkReceipt | undefined;
  busy: boolean;
  /** 单件与按页收图现在不能点（登录过期或订阅关着）。 */
  collectDisabled?: boolean;
  onCollect?: (work: PixivWork, options?: CollectOptions) => void;
  onArtist?: (artist: Artist) => void;
  /** 收好的图从哪里飞向图标轨上的图库图标。 */
  from: () => Element | null;
}) {
  const { t } = useTranslation("subscriptions");
  const feedback = useFeedbackContext();
  const openCollected = useOpenCollectedContext();
  const state = workState(work, collected, feedback?.bookmarked(work) ?? work.bookmarked);
  const heart = heartAction(state, !!feedback, feedback?.removedBookmark(work.id));
  const bookmarking = feedback?.expired || feedback?.bookmarkPending(work.id) || false;
  const collectable = !!onCollect && !state.animation;
  const multi = state.pages > 1;
  const thisPage = pageCollected(collected, work.pages[page].sourcePage);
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

  const viewInLibrary =
    openCollected && state.held
      ? () => openCollected(multi && thisPage ? pageTarget(work, page) : workTarget(work))
      : null;
  const target: ViewerTarget = {
    work,
    page,
    state,
    heart,
    multi,
    thisPage,
    busy,
    collectDisabled,
    bookmarking,
    collectable,
  };
  const collect = (x: ViewerTarget, options: CollectOptions = {}) => onCollect?.(x.work, { from: from(), ...options });
  const onlyPage = (x: ViewerTarget) => (x.multi ? [x.page] : null);
  const collectLocked = (x: ViewerTarget) => x.busy || x.collectDisabled;
  const table: PixivCommand<ViewerTarget>[] = [
    {
      id: "favorite",
      label: t("browse.favoriteAndCollect"),
      icon: menuIcon(Heart),
      when: (x) => x.heart === "favorite" && !!onCollect,
      disabled: (x) => x.busy || x.bookmarking || x.collectDisabled,
      run: (x) => collect(x, { bookmark: true }),
    },
    {
      id: "bookmark",
      label: t("browse.bookmark"),
      icon: menuIcon(Heart),
      when: (x) => x.heart === "bookmark",
      disabled: (x) => x.bookmarking || x.collectDisabled,
      run: (x) => collect(x, { bookmark: "only" }),
    },
    {
      id: "openCollected",
      label: t("browse.openCollected"),
      icon: menuIcon(Images),
      when: () => viewInLibrary !== null,
      run: () => viewInLibrary?.(),
    },
    {
      id: "collectPage",
      label: t("browse.collectPage"),
      icon: menuIcon(ArrowDownToLine),
      when: (x) => x.collectable && x.multi && !x.thisPage,
      disabled: collectLocked,
      run: (x) => collect(x, { pages: [x.page] }),
    },
    {
      id: "collect",
      label: multi ? t("browse.collectWork") : t("browse.collect"),
      icon: menuIcon(ArrowDownToLine),
      when: (x) => x.collectable && !x.state.allCollected,
      disabled: collectLocked,
      run: (x) => collect(x),
    },
    {
      id: "collectAgain",
      label: t("browse.collectAgain"),
      icon: menuIcon(RotateCw),
      when: (x) => x.collectable && (x.multi ? x.thisPage : x.state.allCollected),
      disabled: collectLocked,
      run: (x) => collect(x, { pages: onlyPage(x), again: true }),
    },
    {
      id: "collectElsewhere",
      label: t("browse.collectElsewhere"),
      icon: menuIcon(FolderInput),
      when: (x) => x.collectable,
      disabled: collectLocked,
      run: (x) => collect(x, { pages: onlyPage(x), choose: true }),
    },
    {
      id: "unbookmark",
      label: t("browse.unbookmark"),
      icon: menuIcon(Heart),
      when: (x) => !!feedback && x.state.bookmarked,
      disabled: (x) => x.bookmarking,
      run: (x) => void feedback?.unbookmark(x.work),
    },
    {
      id: "openOnPixiv",
      group: "pixiv",
      label: t("browse.openOnPixiv"),
      icon: menuIcon(ExternalLink),
      run: (x) => window.open(x.work.pageUrl, "_blank", "noreferrer"),
    },
    {
      id: "viewArtist",
      group: "pixiv",
      label: t("browse.viewArtist"),
      icon: menuIcon(User),
      when: () => !!onArtist,
      run: (x) => onArtist?.(x.work.artist),
    },
  ];
  const actions = useWallCommands(table, target);

  /** 图库那一格点开的小菜单：在图库里查看、已收的这一页（或整件）再收一次、收到别处。 */
  const collectedMenu = (
    <CommandMenuItems commands={actions.commands.filter((command) => COLLECTED_MENU.has(command.spec.id))} />
  );

  const slots: DockItem[] = [];
  if (heart === "favorite" && onCollect)
    slots.push({
      id: "favorite",
      label: t("browse.favoriteAndCollect"),
      tone: "primary",
      icon: dockIcon(Heart),
      disabled: busy || bookmarking || collectDisabled,
    });
  else if (heart === "bookmark")
    slots.push({
      id: "bookmark",
      label: t("browse.bookmark"),
      tone: "primary",
      icon: dockIcon(Heart),
      disabled: bookmarking || collectDisabled,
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
        // 有“在图库里查看”时登录过期仍要能点开小菜单，只在收图两项上禁用。
        disabled: busy || (collectDisabled && viewInLibrary === null),
        menu: collectedMenu,
        menuWidth: 200,
      });
    else if (multi)
      slots.push({
        id: "collectPage",
        label: t("browse.collectPage"),
        tone: primaryTaken ? undefined : "primary",
        icon: dockIcon(ArrowDownToLine),
        disabled: busy || collectDisabled,
      });
    else if (!primaryTaken)
      slots.push({
        id: "collect",
        label: t("browse.collect"),
        tone: "primary",
        icon: dockIcon(ArrowDownToLine),
        disabled: busy || collectDisabled,
      });
  }
  const openItem: DockItem = { id: "openOnPixiv", label: t("browse.openOnPixiv"), icon: dockIcon(ExternalLink) };

  /** Dock 上的按钮按 id 派发到同一张表；表里此刻不提供的那一项不跑。 */
  const onDock = (id: string): boolean => actions.run(id);

  /** 右键菜单里的订阅动作：Dock 上的那几样，加上次级的收图方式、在 pixiv 打开与查看这位画师。 */
  const menu: ReactNode = <CommandMenuItems commands={actions.commands} />;

  return { slots, openItem, onDock, menu };
}
