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
import { type CommandSpec, type ResolvedCommand, resolveCommands } from "../wall/kit";
import { pageTarget, useOpenCollectedContext, workTarget } from "./openCollected";
import { stackable } from "./PixivStack";
import { usePixivInspectorContext } from "./PixivInspector";
import { wallSelection, type PixivWallItem } from "./pixivWallItems";
import {
  batchActions,
  selectedPages,
  workActions,
  type CollectedPages,
  type CollectManyOptions,
  type CollectOptions,
} from "./useCollect";
import { useFeedbackContext } from "./useFeedback";
import type { BatchMode } from "./workState";

/** 右键不在选择内时由墙提供单独的对象。页码与详情、底栏按同一规则归并。 */
export function menuTarget(target: ContextTarget<PixivWallItem>) {
  return { point: target.point, selection: target.kind === "blank" ? null : wallSelection(target.items) };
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

type MenuRow = PixivCommand<null>;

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
  target: ReturnType<typeof menuTarget>;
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
  const feedback = useFeedbackContext();
  const openCollected = useOpenCollectedContext();
  const rows: MenuRow[] = [];
  function row(
    id: string,
    label: string,
    Icon: typeof Heart,
    run: () => void,
    group?: string,
    disabled = false,
    kbd?: string,
  ) {
    rows.push({ id, label, icon: icon(Icon), run, group, kbd, disabled: () => disabled });
  }

  const selection = target.selection;
  let label: string;
  if (!selection) {
    label = t("browse.wall");
    row("selectAll", t("browse.selectAll"), Checkbox, onSelectAll, undefined, false, "Ctrl A");
  } else if (selection.works.length > 1) {
    const { works, pagesByWork } = selection;
    label = t("browse.selectedWorks", { count: works.length });
    if (onCollectMany) {
      const batch = batchActions(works, pagesByWork, onCollectMany);
      row("favorite", t("browse.bothShort"), Heart, batch.onFavorite, "collect", batchDisabled);
      row("collect", t("browse.collect"), ArrowDownToLine, batch.onCollect, "collect", batchDisabled);
      row(
        "collectElsewhere",
        t("browse.collectElsewhere"),
        FolderInput,
        batch.onCollectElsewhere,
        "collect",
        batchDisabled,
      );
    }
  } else {
    const {
      works: [work],
      pages,
    } = selection;
    const receipt = collected.get(work.id);
    const { state, heart: heartForWork, bookmarking, collectable, again } = workActions(work, receipt, feedback);
    const heart = pages ? null : heartForWork();
    const selected = pages && selectedPages(work, pages, receipt);
    const locked = busy.has(work.id) || collectDisabled;
    const bookmarkLocked = feedback?.expired || bookmarking;
    const canCollect = !!onCollect && (!!pages || collectable);
    const allCollected = selected?.allCollected ?? state.allCollected;
    label = !pages
      ? t("browse.work", { title: work.title, artist: work.artist.name })
      : selected?.single
        ? t("browse.pageCard", { title: work.title, page: work.pages[pages[0]].sourcePage + 1 })
        : t("browse.selectedPages", { count: pages.length });

    // 点击时再找飞向图库的格子。托盘按所选第一页定位。
    const collect = (options: CollectOptions) => {
      const from = pages
        ? ([...document.querySelectorAll<HTMLElement>(".pw-card.is-tray-page")].find(
            (el) => el.dataset.work === work.id && el.dataset.page === String(pages[0]),
          ) ?? null)
        : document.querySelector(`.pw-card[data-work="${CSS.escape(work.id)}"]`);
      onCollect?.(work, pages ? { pages, ...options, from } : { ...options, from });
    };
    if (!pages || selected?.single) {
      row(
        "open",
        t("browse.open"),
        Maximize,
        () => (pages ? onOpen(work, pages[0]) : onOpen(work)),
        "open",
        false,
        pages || !stackable(work) ? "Enter" : undefined,
      );
      if (openCollected && (pages ? allCollected : state.held))
        row(
          "openCollected",
          t("browse.openCollected"),
          Images,
          () => openCollected(pages ? pageTarget(work, pages[0]) : workTarget(work)),
          "open",
        );
    }
    // 收藏和关注针对整件作品，选页时只提供本地收图。
    if (heart === "bookmark" || (heart === "favorite" && canCollect)) {
      const only = heart === "bookmark";
      row(
        "favorite",
        t(only ? "browse.bookmark" : "browse.favoriteAndCollect"),
        Heart,
        () => collect({ bookmark: only ? "only" : true }),
        "collect",
        locked || bookmarkLocked,
      );
    }
    if (canCollect) {
      if (!allCollected) {
        const text = pages
          ? t(selected?.single ? "browse.collectPage" : "browse.collect")
          : state.partial
            ? t("browse.collectRest", { count: state.pages - state.collectedPages })
            : t("browse.collect");
        row(
          "collect",
          text,
          ArrowDownToLine,
          () => collect(pages ? {} : { missing: state.partial }),
          "collect",
          locked,
        );
      }
      if (selected ? allCollected : again)
        row("collectAgain", t("browse.collectAgain"), RotateCw, () => collect({ again: true }), "collect", locked);
      row(
        "collectElsewhere",
        t("browse.collectElsewhere"),
        FolderInput,
        () => collect({ choose: true }),
        "collect",
        locked,
      );
    }
    if (!pages && feedback && state.bookmarked)
      row("unbookmark", t("browse.unbookmark"), Heart, () => void feedback.unbookmark(work), "collect", bookmarkLocked);
    row(
      "openOnPixiv",
      t("browse.openOnPixiv"),
      ExternalLink,
      () => window.open(work.pageUrl, "_blank", "noreferrer"),
      "pixiv",
    );
    if (!pages && onArtist) row("viewArtist", t("browse.viewArtist"), User, () => onArtist(work.artist), "pixiv");
    if (!pages && feedback) {
      const following = feedback.followed(work.artist.userId) ?? work.followed;
      if (following !== null)
        row(
          "follow",
          t(following ? "browse.unfollow" : "browse.follow"),
          following ? UserMinus : UserPlus,
          () => void feedback.setFollow(work.artist, !following),
          "pixiv",
          feedback.followPending(work.artist.userId),
        );
    }
  }
  return (
    <PointerMenu point={target.point} label={label} onClose={onClose}>
      <CommandMenuItems commands={resolveCommands(rows, null).commands} />
      {inspector && (
        <>
          <MenuSeparator />
          <MenuCheckboxItem icon={icon(PanelRight)} checked={inspector.open} onCheckedChange={inspector.toggle} kbd="I">
            {t("browse.details")}
          </MenuCheckboxItem>
        </>
      )}
    </PointerMenu>
  );
}
