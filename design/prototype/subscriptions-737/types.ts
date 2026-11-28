import type { Artist } from "../../../src/bindings/Artist";
import type { ContentRating } from "../../../src/bindings/ContentRating";
import type { FolderNode } from "../../../src/bindings/FolderNode";
import type { RankingPeriod } from "../../../src/bindings/RankingPeriod";
import type { SaveDestination } from "../../../src/bindings/SaveDestination";
import type { Subscription } from "../../../src/bindings/Subscription";
import type { WorkKind } from "../../../src/bindings/WorkKind";

export type ProtoPlace = "following" | "recommended" | "ranking" | "bookmarks" | "artists";

export type ProtoLibrary = {
  id: string;
  name: string;
  root: string;
  unavailable: boolean;
  folders: FolderNode[];
  unassignedCount: number;
};

export type ProtoArtist = Artist & {
  avatarUrl: string;
  followed: boolean;
  bio: string;
};

export type ProtoPage = {
  index: number;
  width: number;
  height: number;
  /** 多页作品模拟首次展开托盘前需要先测非首页尺寸（#734）。 */
  dimensionsMeasured: boolean;
  explicit: boolean;
};

export type SimulatedFailure = "collect_fail" | "bookmark_fail" | "rate_limit_429" | null;

export type ProtoWork = {
  id: string;
  title: string;
  kind: WorkKind;
  artistId: string;
  explicit: boolean;
  rating: ContentRating;
  tags: string[];
  postedAt: number;
  /** 作品所属去处标记，用于差异化喂给不同标签页与榜单/收藏流。 */
  places: {
    following?: boolean;
    recommended?: boolean;
    ranking?: RankingPeriod[];
    bookmarkVisibility?: "public" | "private";
  };
  /** pixiv 收藏状态。 */
  bookmarked: boolean;
  /** 非公开收藏（R-18 默认非公开）。 */
  bookmarkPrivate: boolean;
  /** 各资料库已收页下标（0-based），允许同一作品被收到多个库。 */
  collectedByLibrary: Record<string, number[]>;
  /** 动图/普通多页列表。 */
  pages: ProtoPage[];
  /** 样张配色索引。 */
  palette: number;
  /** 用于演练单张半成功拆解重试或批量 429 熔断。 */
  simulatedFailure: SimulatedFailure;
};

export type WorkBusy = {
  bookmark?: boolean;
  unbookmark?: boolean;
  collect?: boolean;
};

export type BatchMode = "favorite" | "collect" | "collectPages";

export type BatchTaskItem = {
  workId: string;
  /** `null` 表示处理整作（或补全缺页），数组表示托盘选中的精确页。 */
  pages: number[] | null;
};

export type BatchFailure = {
  workId: string;
  title: string;
  reason: string;
};

export type BatchJob = {
  id: string;
  mode: BatchMode;
  status: "running" | "stopped" | "paused_429" | "paused_expired" | "done";
  total: number;
  processed: number;
  succeeded: number;
  skipped: number;
  failures: BatchFailure[];
  /** 精确剩余快照（遇停/熔断后「重试未完成项」仅消费它，绝不重算）。 */
  remaining: BatchTaskItem[];
  /** 当前队列锁定的目标图库名。 */
  destinationLabel: string;
  destination: { libraryId: string; folderId: string | null };
  pauseReason?: string;
};

export type ProtoSubscription = Subscription;

export type SelectionTarget =
  | { kind: "work"; workId: string }
  | { kind: "page"; workId: string; pageIndex: number };

export type DestinationPrompt = {
  id: number;
  title: string;
  summary?: string;
  initial: SaveDestination | null;
  resolve: (dest: SaveDestination | null) => void;
};

export type ProtoState = {
  works: ReadonlyMap<string, ProtoWork>;
  workOrder: readonly string[];
  artists: ReadonlyMap<string, ProtoArtist>;
  libraries: readonly ProtoLibrary[];
  subscriptions: readonly ProtoSubscription[];
  goneSubscriptions: readonly ProtoSubscription[];
  pixivDestination: SaveDestination | null;
  subscriptionDestination: SaveDestination | null;
  pendingDestinationPrompt: DestinationPrompt | null;
  loginState: "loggedIn" | "expired";
  safeMode: boolean;
  openTrayWorkId: string | null;
  measuringTrayWorkId: string | null;
  selectedIds: ReadonlySet<string>;
  busyMap: ReadonlyMap<string, WorkBusy>;
  batchJob: BatchJob | null;
  theme: "light" | "dark";
  narrowPreview: boolean;
  wallRevision: number;
  lastCheckedAt: number;
  checking: boolean;
};
