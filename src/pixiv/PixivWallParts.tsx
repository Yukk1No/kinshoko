import { Fragment, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  ArrowDownToLine,
  Checkbox,
  ExternalLink,
  FolderInput,
  Heart,
  Images,
  Maximize,
  PanelRight,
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
import { stackable } from "./PixivStack";
import { usePixivInspectorContext } from "./PixivInspector";
import { wallSelection, type PixivWallItem } from "./pixivWallItems";
import type { CollectedPages, CollectManyOptions, CollectOptions } from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import { type BatchMode, heartAction, pageCollected, type WorkReceipt, type WorkState, workState } from "./workState";

/**
 * 右键菜单的对象：一件或几件作品（右键的作品不在选择里时只是它），托盘里同一件作品的一页或几页（#734），
 * 或墙上的空白处。
 */
export type MenuTarget =
  | { kind: "works"; works: PixivWork[]; pagesByWork: Map<string, number[]>; point: { x: number; y: number } }
  | { kind: "pages"; work: PixivWork; pages: number[]; point: { x: number; y: number } }
  | { kind: "blank"; point: { x: number; y: number } };

/** 墙上右键的格子换成菜单的对象：都是托盘里的页时按页，否则按作品（一摞代表整件作品）。 */
export function menuTarget(target: ContextTarget<PixivWallItem>): MenuTarget {
  if (target.kind === "blank") return target;
  const { works, pages, pagesByWork } = wallSelection(target.items);
  return pages
    ? { kind: "pages", work: works[0], pages, point: target.point }
    : { kind: "works", works, pagesByWork, point: target.point };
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

type MenuWorkTarget = { work: PixivWork; busy: boolean };
type RowOptions<Target> = Pick<CommandSpec<Target>, "group" | "kbd" | "when" | "disabled">;

/** 一件作品与托盘页共用的菜单状态：打开、收图与在 pixiv 打开的行都从这一份真相画。 */
type SharedWorkMenuTarget = MenuWorkTarget & {
  collectDisabled: boolean;
  open: (() => void) | null;
  openCollected: (() => void) | null;
  collectable: boolean;
  allCollected: boolean;
  unverified: boolean;
  collectLabel: string;
  collectOptions: CollectOptions;
  collect: (options: CollectOptions) => void;
};

/** 菜单表项的统一构造：表现字段在前，可见性、禁用与按键留在 `options`。 */
const pixivRow = <Target,>(
  id: string,
  label: string,
  rowIcon: ReactNode,
  run: (target: Target) => void,
  options: RowOptions<Target> = {},
): PixivCommand<Target> => ({ id, label, icon: rowIcon, run, ...options });

const openRows = <Target extends SharedWorkMenuTarget>(
  t: TFunction<"subscriptions">,
  enterOpens: boolean,
): PixivCommand<Target>[] => [
  pixivRow("open", t("browse.open"), icon(Maximize), (x) => x.open?.(), {
    group: "open",
    kbd: enterOpens ? "Enter" : undefined,
    when: (x) => x.open !== null,
  }),
  pixivRow("openCollected", t("browse.openCollected"), icon(Images), (x) => x.openCollected?.(), {
    group: "open",
    when: (x) => x.openCollected !== null,
  }),
];

/** “收图 / 再收一次 / 收到别处”三行；页上后两行互斥，单行原来的先后不变。 */
const collectRows = <Target extends SharedWorkMenuTarget>(
  t: TFunction<"subscriptions">,
  target: Target,
): PixivCommand<Target>[] => [
  pixivRow("collect", target.collectLabel, icon(ArrowDownToLine), (x) => x.collect(x.collectOptions), {
    group: "collect",
    when: (x) => x.collectable && !x.allCollected,
    disabled: (x) => x.busy || x.collectDisabled,
  }),
  pixivRow("collectAgain", t("browse.collectAgain"), icon(RotateCw), (x) => x.collect({ again: true }), {
    group: "collect",
    when: (x) => x.collectable && (x.allCollected || x.unverified),
    disabled: (x) => x.busy || x.collectDisabled,
  }),
  pixivRow("collectElsewhere", t("browse.collectElsewhere"), icon(FolderInput), (x) => x.collect({ choose: true }), {
    group: "collect",
    when: (x) => x.collectable,
    disabled: (x) => x.busy || x.collectDisabled,
  }),
];

const openOnPixivRow = <Target extends SharedWorkMenuTarget>(t: TFunction<"subscriptions">): PixivCommand<Target> =>
  pixivRow(
    "openOnPixiv",
    t("browse.openOnPixiv"),
    icon(ExternalLink),
    (x) => window.open(x.work.pageUrl, "_blank", "noreferrer"),
    { group: "pixiv" },
  );

/** 一张动作表画完的右键菜单壳：墙上几种对象的菜单只差定位标签与表项。 */
function CommandPointerMenu<Target>({
  point,
  label,
  commands,
  onClose,
  children,
}: {
  point: Point;
  label: string;
  commands: readonly ResolvedCommand<PixivCommand<Target>>[];
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <PointerMenu point={point} label={label} onClose={onClose}>
      <CommandMenuItems commands={commands} />
      {children}
    </PointerMenu>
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
  collectDisabled = false,
  batchDisabled = false,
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
  /** 单件与按页收图现在不能点（`useCollect`）。 */
  collectDisabled?: boolean;
  /** 几件一起收现在不能点（`useCollect`）。 */
  batchDisabled?: boolean;
  onArtist?: (artist: Artist) => void;
  onSelectAll: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const inspector = usePixivInspectorContext();
  const details = inspector && (
    <>
      <MenuSeparator />
      <MenuCheckboxItem icon={icon(PanelRight)} checked={inspector.open} onCheckedChange={inspector.toggle} kbd="I">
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
        collectDisabled={collectDisabled}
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
        disabled={batchDisabled}
        onCollectMany={
          onCollectMany &&
          ((items, mode, options) => onCollectMany(items, mode, { ...options, pagesByWork: target.pagesByWork }))
        }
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
      collectDisabled={collectDisabled}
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
  const table = [pixivRow<null>("selectAll", t("browse.selectAll"), icon(Checkbox), onSelectAll, { kbd: "Ctrl A" })];
  const { commands } = useWallCommands(table, null);
  return (
    <CommandPointerMenu point={point} label={t("browse.wall")} commands={commands} onClose={onClose}>
      {children}
    </CommandPointerMenu>
  );
}

/** 几件作品：三种批量处理，`disabled` 时都不能点。 */
function WorksMenu({
  works,
  point,
  disabled,
  onCollectMany,
  onClose,
  children,
}: {
  works: PixivWork[];
  point: Point;
  disabled: boolean;
  onCollectMany?: (works: PixivWork[], mode: BatchMode, options?: CollectManyOptions) => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  const can = () => !!onCollectMany;
  const locked = () => disabled;
  const table: PixivCommand<PixivWork[]>[] = [
    pixivRow("favorite", t("browse.bothShort"), icon(Heart), (target) => onCollectMany?.(target, "favorite"), {
      when: can,
      disabled: locked,
    }),
    pixivRow("collect", t("browse.collect"), icon(ArrowDownToLine), (target) => onCollectMany?.(target, "collect"), {
      when: can,
      disabled: locked,
    }),
    pixivRow(
      "collectElsewhere",
      t("browse.collectElsewhere"),
      icon(FolderInput),
      (target) => onCollectMany?.(target, "collect", { choose: true }),
      { when: can, disabled: locked },
    ),
  ];
  const { commands } = useWallCommands(table, works);
  return (
    <CommandPointerMenu
      point={point}
      label={t("browse.selectedWorks", { count: works.length })}
      commands={commands}
      onClose={onClose}
    >
      {children}
    </CommandPointerMenu>
  );
}

/** 一件作品的菜单对象：作品与它眼下的收藏、收图、关注状态。 */
type WorkMenuTarget = SharedWorkMenuTarget & {
  state: WorkState;
  bookmarking: boolean;
  following: boolean | null;
  followLocked: boolean;
};

function SingleWorkMenu({
  work,
  point,
  collected,
  busy,
  collectDisabled,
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
  collectDisabled: boolean;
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
  // 收好的图从墙上这一格飞向图库图标：点下去时才找这一格。
  const card = () => document.querySelector(`.pw-card[data-work="${CSS.escape(work.id)}"]`);
  const target: WorkMenuTarget = {
    work,
    state,
    busy,
    collectDisabled,
    bookmarking: feedback?.expired || feedback?.bookmarkPending(work.id) || false,
    following,
    followLocked: !feedback || feedback.followPending(work.artist.userId),
    open: () => onOpen(work),
    openCollected: openCollected && state.held ? () => openCollected?.(workTarget(work)) : null,
    collectable: !!onCollect && !state.animation,
    allCollected: state.allCollected,
    unverified: state.unverified,
    collectLabel: state.partial
      ? t("browse.collectRest", { count: state.pages - state.collectedPages })
      : t("browse.collect"),
    collectOptions: { missing: state.partial },
    collect: (options) => onCollect?.(work, { ...options, from: card() }),
  };
  const heart = heartAction(state, !!feedback, feedback?.removedBookmark(work.id));
  const bookmarkOnly = heart === "bookmark";
  const table: PixivCommand<WorkMenuTarget>[] = [
    ...openRows<WorkMenuTarget>(t, !stackable(work)),
    pixivRow<WorkMenuTarget>(
      "favorite",
      bookmarkOnly ? t("browse.bookmark") : t("browse.favoriteAndCollect"),
      icon(Heart),
      (x) => x.collect({ bookmark: bookmarkOnly ? "only" : true }),
      {
        group: "collect",
        when: (x) => bookmarkOnly || (heart === "favorite" && x.collectable),
        disabled: (x) => x.busy || x.bookmarking || x.collectDisabled,
      },
    ),
    ...collectRows(t, target),
    pixivRow<WorkMenuTarget>(
      "unbookmark",
      t("browse.unbookmark"),
      icon(Heart),
      (x) => void feedback?.unbookmark(x.work),
      {
        group: "collect",
        when: (x) => !!feedback && x.state.bookmarked,
        disabled: (x) => x.bookmarking,
      },
    ),
    openOnPixivRow<WorkMenuTarget>(t),
    pixivRow<WorkMenuTarget>("viewArtist", t("browse.viewArtist"), icon(User), (x) => onArtist?.(x.work.artist), {
      group: "pixiv",
      when: () => !!onArtist,
    }),
    pixivRow<WorkMenuTarget>(
      "follow",
      following ? t("browse.unfollow") : t("browse.follow"),
      following ? icon(UserMinus) : icon(UserPlus),
      (x) => void feedback?.setFollow(x.work.artist, !x.following),
      { group: "pixiv", when: (x) => !!feedback && x.following !== null, disabled: (x) => x.followLocked },
    ),
  ];
  const { commands } = useWallCommands(table, target);
  return (
    <CommandPointerMenu
      point={point}
      label={t("browse.work", { title: work.title, artist: work.artist.name })}
      commands={commands}
      onClose={onClose}
    >
      {children}
    </CommandPointerMenu>
  );
}

/** 托盘里几页的菜单对象。 */
type PageMenuTarget = SharedWorkMenuTarget & { pages: number[] };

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
  collectDisabled,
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
  collectDisabled: boolean;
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
  // 收好的图从托盘里的第一页飞向图库图标：点下去时才找这一格。
  const from = () =>
    [...document.querySelectorAll<HTMLElement>(".pw-card.is-tray-page")].find(
      (el) => el.dataset.work === work.id && el.dataset.page === String(pages[0]),
    ) ?? null;
  const target: PageMenuTarget = {
    work,
    pages,
    busy,
    collectDisabled,
    allCollected,
    open: single ? () => onOpen(work, pages[0]) : null,
    openCollected: openCollected && single && allCollected ? () => openCollected?.(pageTarget(work, pages[0])) : null,
    collectable: !!onCollect,
    unverified: false,
    collectLabel: single ? t("browse.collectPage") : t("browse.collect"),
    collectOptions: {},
    collect: (options) => onCollect?.(work, { pages, ...options, from: from() }),
  };
  const table: PixivCommand<PageMenuTarget>[] = [
    ...openRows<PageMenuTarget>(t, true),
    ...collectRows(t, target),
    openOnPixivRow<PageMenuTarget>(t),
  ];
  const { commands } = useWallCommands(table, target);
  return (
    <CommandPointerMenu
      point={point}
      label={
        single
          ? t("browse.pageCard", { title: work.title, page: work.pages[pages[0]].sourcePage + 1 })
          : t("browse.selectedPages", { count: pages.length })
      }
      commands={commands}
      onClose={onClose}
    >
      {children}
    </CommandPointerMenu>
  );
}
