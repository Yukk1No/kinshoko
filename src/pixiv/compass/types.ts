import type { ReactNode } from "react";
import type { RankingPeriod } from "../../bindings/RankingPeriod";

/** 订阅页的五个去处。 */
export type CompassPlace = "following" | "recommended" | "ranking" | "bookmarks" | "artists";

/** 罗盘 Dock 的四种样子，见 `compassMode`。 */
export type CompassMode = "cruise" | "selection" | "search" | "artistTray";

export type BookmarkVisibility = "public" | "private";
export type ArtistKind = "illust" | "manga";
export type SearchKind = "works" | "artists";

/** 榜单的自动收图、我的收藏的自动同步：关着时 `subscriptionId` 为空。 */
export type AutoCollect = {
  subscriptionId: string | null;
  libraryId: string | null;
  busy?: boolean;
};

/** 左上的岛里改自动收图用的回调；新建图库的对话框由页面挂。 */
export type AutoCollectActions = {
  onToggle: (on: boolean) => void;
  onPickLibrary: (subscriptionId: string, libraryId: string) => void;
  onCreateLibrary: (subscriptionId: string) => void;
};

/** 一位画师；`avatar` 是 pixiv 的头像地址，有就带上（如从搜索结果进来），托盘里正在看的画师用它。 */
export type CompassArtist = { userId: string; name: string; avatar?: string | null };

/**
 * 速切托盘的一行。头像与收图动态来自统一画师目录，托盘自己不读 pixiv，也就不会为一位画师单独请求资料。
 */
export type TrayArtist = CompassArtist & {
  avatar: string | null;
  /** 最近一次收进新图的时间（Unix 毫秒）；还没收过时为空。 */
  lastNewAt: number | null;
  /** 收进来的图还有没看过的；没有这项记录时不传。 */
  unseen?: boolean;
  /** 上次检查没有完成。 */
  failed: boolean;
};

export type RankingControls = {
  period: RankingPeriod;
  onPeriod: (period: RankingPeriod) => void;
  auto: AutoCollect;
} & AutoCollectActions;

export type BookmarkControls = {
  visibility: BookmarkVisibility;
  onVisibility: (visibility: BookmarkVisibility) => void;
  onlyUncollected: boolean;
  onOnlyUncollected: (on: boolean) => void;
  auto: AutoCollect;
} & AutoCollectActions;

export type ArtistControls = {
  /** 正在看的画师；在名录时为空。 */
  current: CompassArtist | null;
  kind: ArtistKind;
  onKind: (kind: ArtistKind) => void;
  /** 订阅了几位画师。 */
  count: number;
  tray: readonly TrayArtist[];
  onPick: (artist: CompassArtist) => void;
  onBackToSearch?: () => void;
  onBackToLibrary?: () => void;
  onOpenDirectory: () => void;
  /** 单画师页的卷首名片还露在顶行下面；不给时按露着算。 */
  heroShown?: boolean;
};

/** 全站搜索提交的内容：关键词，或认出来的作品、画师链接与 ID。 */
export type SearchQuery = { kind: SearchKind; word: string } | { kind: "work" | "artist"; id: string };

export type SearchControls = {
  open: boolean;
  text: string;
  kind: SearchKind;
  onOpen: () => void;
  onText: (text: string) => void;
  onKind: (kind: SearchKind) => void;
  onSubmit: (query: SearchQuery) => void;
  onClose: () => void;
};

/** 多选时 Dock 接管的批量动作：作品、托盘里的页、画师名录。 */
export type CompassSelection =
  | {
      kind: "works";
      count: number;
      /** 收图的几格不能点；退出选择照常。 */
      disabled?: boolean;
      onFavorite: () => void;
      onCollect: () => void;
      onCollectElsewhere: () => void;
      onClear: () => void;
    }
  | {
      kind: "pages";
      count: number;
      /** 收图的几格不能点；退出选择照常。 */
      disabled?: boolean;
      /** 选中的页都已收：主操作改为再收一次。 */
      allCollected?: boolean;
      onCollect: () => void;
      onCollectElsewhere: () => void;
      onClear: () => void;
    }
  | {
      kind: "artists";
      count: number;
      busy?: boolean;
      /** 选中的画师都收进的那个库；收进不同的库或未订阅时为空。 */
      libraryId: string | null;
      /** 选中的未订阅画师数。 */
      subscribable: number;
      /** 选中的已订阅画师数。 */
      unsubscribable: number;
      /** 把未订阅的画师订阅到指定图库。 */
      onSubscribe: (libraryId: string) => void;
      onPickLibrary: (libraryId: string) => void;
      /** “订阅到图库”菜单里的新建图库；没有时沿用 `onCreateLibrary`。 */
      onCreateSubscriptionLibrary?: () => void;
      onCreateLibrary: () => void;
      onUnsubscribe: () => void;
      onClear: () => void;
    };

/**
 * Dock 最右的 pixiv 账号格：头像地址（没有或读不出时显示名字的第一个字）、登录是否失效，以及面板的内容。
 * 面板里要不要放图片大小由 Dock 定（右下角放不下图片大小圆钮时放）；`hold` 报告面板里的下拉开着没有。
 */
export type CompassAccount = {
  name: string;
  avatar: string | null;
  expired: boolean;
  panel: (options: { density: boolean; close: () => void; hold: (holding: boolean) => void }) => ReactNode;
};

/** 订阅页墙的图片大小（与图片页共用一个设置）：右下角的浮岛与账号面板里的那一组都改它。 */
export type CompassDensity = { value: number; onCommit: (value: number) => void };
