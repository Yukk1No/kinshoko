import { onBackendEvent, type Unlisten as UnlistenFn } from "./stateEvents";
import type { Artist } from "../bindings/Artist";
import type { MovedWork } from "../bindings/MovedWork";
import type { MoveReport } from "../bindings/MoveReport";
import type { NewSubscription } from "../bindings/NewSubscription";
import type { OldImages } from "../bindings/OldImages";
import type { Subscription } from "../bindings/Subscription";
import type { SubscriptionPreview } from "../bindings/SubscriptionPreview";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import type { SubscriptionLibraryWrite } from "../bindings/SubscriptionLibraryWrite";
import type { ExpectedSubscription } from "../bindings/ExpectedSubscription";
import { commands } from "../bindings/commands";

// 订阅（#368）。订阅记录打不开时这些命令都 reject（`subscriptionsUnavailable`）。

/** 订阅入口与托盘的状态；订阅记录打不开时 reject。 */
export function subscriptionStatus(): Promise<SubscriptionStatus> {
  return commands.subscription.subscriptionStatus();
}

/** 检查开始或结束、登录变化、新图数量或安全模式变化时推送。 */
export function onSubscriptionStatus(handler: (status: SubscriptionStatus) => void): Promise<UnlistenFn> {
  return onBackendEvent<SubscriptionStatus>("subscription-status", handler);
}

/** 设置里的订阅开关。 */
export function setSubscriptionsEnabled(on: boolean): Promise<SubscriptionStatus> {
  return commands.subscription.setSubscriptionsEnabled({ on });
}

/** 立即检查全部订阅（退避中仍不查）。 */
export function subscriptionCheckNow(): Promise<void> {
  return commands.subscription.subscriptionCheckNow().then(() => undefined);
}

export function subscriptions(): Promise<Subscription[]> {
  return commands.subscription.subscriptions();
}

/** 每条订阅收进来的图的概况：张数、最近一次收图的时间、最近几个作品的首页（画师页的卡片用）。 */
export function subscriptionPreviews(safeMode: boolean): Promise<SubscriptionPreview[]> {
  return commands.subscription.subscriptionPreviews({ safeMode });
}

/** 把几条订阅以后收进的资料库改成 `libraryId`；已收的图留在原来的库。 */
export function subscriptionSetLibrary(ids: string[], libraryId: string): Promise<Subscription[]> {
  return commands.subscription.subscriptionSetLibrary({ ids, libraryId });
}

/** 按各自的目标库批量改库；先逐条核对调用方读到的状态，任一条冲突就一条都不改。 */
export function subscriptionSetLibraries(changes: SubscriptionLibraryWrite[]): Promise<Subscription[]> {
  return commands.subscription.subscriptionSetLibraries({ changes });
}

/** 这几条订阅留在旧库的图：每条订阅每个旧库能移几张、留下几张（整理过的留下）。 */
export function subscriptionOldImages(ids: string[]): Promise<OldImages[]> {
  return commands.subscription.subscriptionOldImages({ ids });
}

/** 把这几条订阅留在旧库、没整理过的图移到它们现在收进的库。 */
export function subscriptionMoveOld(ids: string[]): Promise<MoveReport> {
  return commands.subscription.subscriptionMoveOld({ ids });
}

/** 撤销 {@link subscriptionMoveOld}。 */
export function subscriptionUndoMove(works: MovedWork[]): Promise<void> {
  return commands.subscription.subscriptionUndoMove({ works }).then(() => undefined);
}

/** 订阅页看过了：新图标为已看，入口与托盘上的数量清零。 */
export function subscriptionMarkSeen(): Promise<void> {
  return commands.subscription.subscriptionMarkSeen().then(() => undefined);
}

/** 打开 pixiv 登录窗口（已开着时把它提到前面）。`title` 是按界面语言给的窗口标题。 */
export function subscriptionLogin(title: string): Promise<void> {
  return commands.subscription.subscriptionLogin({ title }).then(() => undefined);
}

/** 关掉登录窗口，这次登录作废。 */
export function subscriptionCancelLogin(): Promise<SubscriptionStatus> {
  return commands.subscription.subscriptionCancelLogin();
}

export function subscriptionLogout(): Promise<SubscriptionStatus> {
  return commands.subscription.subscriptionLogout();
}

/** 订阅画师（#369）：从画师主页链接或 ID 找到画师。认不出、找不到时 reject（`artistUnrecognized`、`artistNotFound`）。 */
export function subscriptionFindArtist(input: string): Promise<Artist> {
  return commands.subscription.subscriptionFindArtist({ input });
}

/** 添加订阅（可以一次几条）；已订阅过的对象 reject（`alreadySubscribed`），一条都不加。 */
export function subscriptionAdd(subscriptions: NewSubscription[]): Promise<Subscription[]> {
  return commands.subscription.subscriptionAdd({ subscriptions });
}

/** 改一条订阅收不收漫画与成人作品；榜单还可以改名次（`top`，#370）。 */
export function subscriptionSetOptions(
  id: string,
  includeExplicit: boolean,
  includeManga: boolean,
  top: number | null = null,
): Promise<Subscription> {
  return commands.subscription.subscriptionSetOptions({ id, includeExplicit, includeManga, top });
}

/** 退订；已收进图库的图留着。给了 `expected` 时，它仍按读到的样子才删。 */
export function subscriptionRemove(id: string, expected?: ExpectedSubscription): Promise<void> {
  return commands.subscription.subscriptionRemove({ id, expected }).then(() => undefined);
}
