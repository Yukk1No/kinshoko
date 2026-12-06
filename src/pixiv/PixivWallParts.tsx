import { Fragment, type ReactNode } from "react";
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
import type { ContextTarget } from "../wall/core";
import { type CommandSpec, type ResolvedCommand, useWallCommands } from "../wall/kit";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { usePixivInspectorContext } from "./PixivInspector";
import { dedupe, type PixivWallItem } from "./pixivWallItems";
import type { CollectedPages, CollectManyOptions, CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { type BatchMode, pageCollected, type WorkReceipt, type WorkState, workState } from "./workState";

/**
 * 右键菜单的对象：一件或几件作品（右键的作品不在选择里时只是它），托盘里同一件作品的一页或几页（#734），
 * 或墙上的空白处。
 */
export type MenuTarget =
  | { kind: "works"; works: PixivWork[]; point: { x: number; y: number } }
  | { kind: "pages"; work: PixivWork; pages: number[]; point: { x: number; y: number } }
  | { kind: "blank"; point: { x: number; y: number } };

/** 墙上右键的格子换成菜单的对象：都是托盘里的页时按页，否则按作品（一摞代表整件作品）。 */
export function menuTarget(target: ContextTarget<PixivWallItem>): MenuTarget {
  if (target.kind === "blank") return target;
  const pages = target.items.flatMap((item) => (item.page === null ? [] : [item.page]));
  return pages.length === target.items.length
    ? { kind: "pages", work: target.items[0].work, pages, point: target.point }
    : { kind: "works", works: dedupe(target.items.map((item) => item.work)), point: target.point };
}

const icon = (Icon: typeof Heart) => <Icon size={16} strokeWidth={1.75} trigger="parent" />;

/** 订阅动作表的一行（`wall/kit` 的动作行）加上菜单里显示的字与图标。墙的右键菜单与查看器的 Dock、菜单共用。 */
export type PixivCommand<Target> = CommandSpec<Target> & { label: string; icon: ReactNode };

/** 把解析好的动作行画成菜单项：换组处加分隔线，不可用的行灰掉。 */
type CommandMenuItemsProps<Target> = { commands: readonly ResolvedCommand<PixivCommand<Target>>[] };

export function CommandMenuItems<Target>({ commands }: CommandMenuItemsProps<Target>) {
  return (
    <>
      {commands.map(({ spec, disabled, separated, run }) => (
        <Fragment key={spec.id}>
          {separated && <MenuSeparator />}
          <MenuItem icon={spec.icon} kbd={spec.kbd} disabled={disabled} onClick={run}>
            {spec.label}
          </MenuItem>
        </Fragment>
      ))}
    </>
  );
}

/**
 * 墙的右键菜单（#733），与选中状态一致：一件作品时是打开、在图库里查看（已收时）、收藏、收进图库、收到别处、
 * 取消 pixiv 收藏、在 pixiv 打开、查看这位画师与关注；几件作品时是“收藏”“收进图库”与“收到别处…”（先选保存目标）
 * 三种批量处理；空白处是全选。都带详情面板的开关。每一种对象一张动作表（`wall/kit` 的 `useWallCommands`）。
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
      <BlankMenu point={target.point} onSelectAll={onSelectAll} onClose={onClose}>
        {details}
      </BlankMenu>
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
      <WorksMenu
        works={works}
        point={target.point}
        batching={batching}
        onCollectMany={onCollectMany}
        onClose={onClose}
      >
        {details}
      </WorksMenu>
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

type Point = { x: number; y: number };

/** 空白处：全选。 */
function BlankMenu({
  point,
  onSelectAll,
  onClose,
  children,
}: {
  point: Point;
  onSelectAll: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const table: PixivCommand<null>[] = [
    { id: "selectAll", label: t("browse.selectAll"), icon: icon(Checkbox), kbd: "Ctrl A", run: onSelectAll },
  ];
  const { commands } = useWallCommands(table, null);
  return (
    <PointerMenu point={point} label={t("browse.wall")} onClose={onClose}>
      <CommandMenuItems commands={commands} />
      {children}
    </PointerMenu>
  );
}

/** 几件作品：三种批量处理，一次批量处理没做完时都先不能点。 */
function WorksMenu({
  works,
  point,
  batching,
  onCollectMany,
  onClose,
  children,
}: {
  works: PixivWork[];
  point: Point;
  batching: boolean;
  onCollectMany?: (works: PixivWork[], mode: BatchMode, options?: CollectManyOptions) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const can = () => !!onCollectMany;
  const locked = () => batching;
  const table: PixivCommand<PixivWork[]>[] = [
    {
      id: "favorite",
      label: t("browse.favorite"),
      icon: icon(Heart),
      when: can,
      disabled: locked,
      run: (target) => onCollectMany?.(target, "favorite"),
    },
    {
      id: "collect",
      label: t("browse.collect"),
      icon: icon(ArrowDownToLine),
      when: can,
      disabled: locked,
      run: (target) => onCollectMany?.(target, "collect"),
    },
    {
      id: "collectElsewhere",
      label: t("browse.collectElsewhere"),
      icon: icon(FolderInput),
      when: can,
      disabled: locked,
      run: (target) => onCollectMany?.(target, "collect", { choose: true }),
    },
  ];
  const { commands } = useWallCommands(table, works);
  return (
    <PointerMenu point={point} label={t("browse.selectedWorks", { count: works.length })} onClose={onClose}>
      <CommandMenuItems commands={commands} />
      {children}
    </PointerMenu>
  );
}

/** 一件作品的菜单对象：作品与它眼下的收藏、收图、关注状态。 */
type WorkMenuTarget = {
  work: PixivWork;
  state: WorkState;
  busy: boolean;
  bookmarking: boolean;
  following: boolean | null;
  followLocked: boolean;
};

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
  point: Point;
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
  const openCollected = useOpenCollectedContext();
  const state = workState(work, collected, feedback?.bookmarked(work) ?? work.bookmarked);
  const following = feedback ? (feedback.followed(work.artist.userId) ?? work.followed) : null;
  const target: WorkMenuTarget = {
    work,
    state,
    busy,
    bookmarking: feedback?.bookmarkPending(work.id) ?? false,
    following,
    followLocked: !feedback || feedback.followPending(work.artist.userId),
  };
  const done = (x: WorkMenuTarget) => x.state.allCollected && x.state.bookmarked;
  const collectable = (x: WorkMenuTarget) => !!onCollect && !x.state.animation;
  const isBusy = (x: WorkMenuTarget) => x.busy;
  // 收好的图从墙上这一格飞向图库图标：点下去时才找这一格。
  const card = (x: WorkMenuTarget) => document.querySelector(`.pw-card[data-work="${CSS.escape(x.work.id)}"]`);
  const collect = (x: WorkMenuTarget, options: CollectOptions) => onCollect?.(x.work, { ...options, from: card(x) });
  const table: PixivCommand<WorkMenuTarget>[] = [
    {
      id: "open",
      group: "open",
      label: t("browse.open"),
      icon: icon(Maximize),
      kbd: "Enter",
      run: (x) => onOpen(x.work),
    },
    {
      id: "openCollected",
      group: "open",
      label: t("browse.openCollected"),
      icon: icon(Images),
      when: (x) => !!openCollected && x.state.held,
      run: (x) => openCollected?.(workTarget(x.work)),
    },
    {
      id: "favorite",
      group: "collect",
      label: done(target) ? t("browse.favorited") : t("browse.favorite"),
      icon: icon(Heart),
      when: collectable,
      disabled: (x) => x.busy || done(x) || x.bookmarking,
      run: (x) => collect(x, { bookmark: true }),
    },
    {
      id: "collect",
      group: "collect",
      label: state.partial
        ? t("browse.collectRest", { count: state.pages - state.collectedPages })
        : t("browse.collect"),
      icon: icon(ArrowDownToLine),
      when: (x) => collectable(x) && !x.state.allCollected,
      disabled: isBusy,
      run: (x) => collect(x, { missing: x.state.partial }),
    },
    {
      id: "collectAgain",
      group: "collect",
      label: t("browse.collectAgain"),
      icon: icon(RotateCw),
      when: (x) => collectable(x) && (x.state.allCollected || x.state.unverified),
      disabled: isBusy,
      run: (x) => collect(x, { again: true }),
    },
    {
      id: "collectElsewhere",
      group: "collect",
      label: t("browse.collectElsewhere"),
      icon: icon(FolderInput),
      when: collectable,
      disabled: isBusy,
      run: (x) => collect(x, { choose: true }),
    },
    {
      id: "unbookmark",
      group: "collect",
      label: t("browse.unbookmark"),
      icon: icon(Heart),
      when: (x) => collectable(x) && !!feedback && x.state.bookmarked,
      disabled: (x) => x.bookmarking,
      run: (x) => void feedback?.unbookmark(x.work),
    },
    {
      id: "openOnPixiv",
      group: "pixiv",
      label: t("browse.openOnPixiv"),
      icon: icon(ExternalLink),
      run: (x) => window.open(x.work.pageUrl, "_blank", "noreferrer"),
    },
    {
      id: "viewArtist",
      group: "pixiv",
      label: t("browse.viewArtist"),
      icon: icon(User),
      when: () => !!onArtist,
      run: (x) => onArtist?.(x.work.artist),
    },
    {
      id: "follow",
      group: "pixiv",
      label: following ? t("browse.unfollow") : t("browse.follow"),
      icon: following ? icon(UserMinus) : icon(UserPlus),
      when: (x) => !!feedback && x.following !== null,
      disabled: (x) => x.followLocked,
      run: (x) => void feedback?.setFollow(x.work.artist, !x.following),
    },
  ];
  const { commands } = useWallCommands(table, target);
  return (
    <PointerMenu
      point={point}
      label={t("browse.work", { title: work.title, artist: work.artist.name })}
      onClose={onClose}
    >
      <CommandMenuItems commands={commands} />
      {children}
    </PointerMenu>
  );
}

/** 托盘里几页的菜单对象。 */
type PageMenuTarget = { work: PixivWork; pages: number[]; busy: boolean; allCollected: boolean };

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
  point: Point;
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
  const target: PageMenuTarget = {
    work,
    pages,
    busy,
    allCollected: pages.every((page) => pageCollected(collected, work.pages[page].sourcePage)),
  };
  // 收好的图从托盘里的第一页飞向图库图标：点下去时才找这一格。
  const from = (x: PageMenuTarget) =>
    [...document.querySelectorAll<HTMLElement>(".pw-card.is-tray-page")].find(
      (el) => el.dataset.work === x.work.id && el.dataset.page === String(x.pages[0]),
    ) ?? null;
  const collect = (x: PageMenuTarget, options: CollectOptions) =>
    onCollect?.(x.work, { pages: x.pages, ...options, from: from(x) });
  const canCollect = () => !!onCollect;
  const isBusy = (x: PageMenuTarget) => x.busy;
  const table: PixivCommand<PageMenuTarget>[] = [
    {
      id: "open",
      group: "open",
      label: t("browse.open"),
      icon: icon(Maximize),
      kbd: "Enter",
      when: () => single,
      run: (x) => onOpen(x.work, x.pages[0]),
    },
    {
      id: "openCollected",
      group: "open",
      label: t("browse.openCollected"),
      icon: icon(Images),
      when: (x) => !!openCollected && single && x.allCollected,
      run: (x) => openCollected?.(pageTarget(x.work, x.pages[0])),
    },
    {
      id: "collectAgain",
      group: "collect",
      label: t("browse.collectAgain"),
      icon: icon(RotateCw),
      when: (x) => canCollect() && x.allCollected,
      disabled: isBusy,
      run: (x) => collect(x, { again: true }),
    },
    {
      id: "collect",
      group: "collect",
      label: single ? t("browse.collectPage") : t("browse.collect"),
      icon: icon(ArrowDownToLine),
      when: (x) => canCollect() && !x.allCollected,
      disabled: isBusy,
      run: (x) => collect(x, {}),
    },
    {
      id: "collectElsewhere",
      group: "collect",
      label: t("browse.collectElsewhere"),
      icon: icon(FolderInput),
      when: canCollect,
      disabled: isBusy,
      run: (x) => collect(x, { choose: true }),
    },
    {
      id: "openOnPixiv",
      group: "pixiv",
      label: t("browse.openOnPixiv"),
      icon: icon(ExternalLink),
      run: (x) => window.open(x.work.pageUrl, "_blank", "noreferrer"),
    },
  ];
  const { commands } = useWallCommands(table, target);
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
      <CommandMenuItems commands={commands} />
      {children}
    </PointerMenu>
  );
}
