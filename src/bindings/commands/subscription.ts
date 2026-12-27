// Generated from the Rust IPC contract. Do not edit.
import { bind, type Command } from "./client";
import type { Artist } from "../Artist";
import type { ArtistDetail } from "../ArtistDetail";
import type { ArtistDirectorySnapshot } from "../ArtistDirectorySnapshot";
import type { ArtistSubscriptionsReceipt } from "../ArtistSubscriptionsReceipt";
import type { ArtistsPage } from "../ArtistsPage";
import type { CollectSelection } from "../CollectSelection";
import type { DesiredArtist } from "../DesiredArtist";
import type { DirectoryIntent } from "../DirectoryIntent";
import type { DirectorySync } from "../DirectorySync";
import type { ExpectedSubscription } from "../ExpectedSubscription";
import type { Feed } from "../Feed";
import type { HandReport } from "../HandReport";
import type { MoveReport } from "../MoveReport";
import type { MovedWork } from "../MovedWork";
import type { NewSubscription } from "../NewSubscription";
import type { NoArgs } from "./client";
import type { OldImages } from "../OldImages";
import type { PixivWork } from "../PixivWork";
import type { Received } from "../Received";
import type { Resolution } from "../Resolution";
import type { ResolveTarget } from "../ResolveTarget";
import type { SaveDestination } from "../SaveDestination";
import type { Subscription } from "../Subscription";
import type { SubscriptionLibraryWrite } from "../SubscriptionLibraryWrite";
import type { SubscriptionPreview } from "../SubscriptionPreview";
import type { SubscriptionStatus } from "../SubscriptionStatus";
import type { WorkPages } from "../WorkPages";
import type { WorksPage } from "../WorksPage";

export type SubscriptionCommands = {
  artist_directory_read: Command<"app", { safeMode: boolean }, ArtistDirectorySnapshot>;
  artist_directory_sync: Command<"app", { intent: DirectoryIntent }, DirectorySync>;
  artist_subscriptions_set: Command<"app", { desired: Array<DesiredArtist>; safeMode: boolean }, ArtistSubscriptionsReceipt>;
  set_subscriptions_enabled: Command<"app", { on: boolean }, SubscriptionStatus>;
  subscription_add: Command<"app", { subscriptions: Array<NewSubscription> }, Array<Subscription>>;
  subscription_artist_profile: Command<"app", { userId: string }, ArtistDetail>;
  subscription_browse: Command<"app", { feed: Feed; next?: string | null; ownerUserId?: string | null; safeMode?: boolean | null; cacheOnly?: boolean | null }, WorksPage>;
  subscription_cancel_login: Command<"app", NoArgs, SubscriptionStatus>;
  subscription_check_now: Command<"app", NoArgs, null>;
  subscription_collect: Command<"app", { work: PixivWork; selection: CollectSelection; destination: SaveDestination; ownerUserId?: string | null }, HandReport>;
  subscription_collected: Command<"app", { works: Array<WorkPages> }, Array<Received>>;
  subscription_find_artist: Command<"app", { input: string }, Artist>;
  subscription_login: Command<"app", { title: string }, null>;
  subscription_logout: Command<"app", NoArgs, SubscriptionStatus>;
  subscription_mark_seen: Command<"app", NoArgs, null>;
  subscription_move_old: Command<"app", { ids: Array<string> }, MoveReport>;
  subscription_old_images: Command<"app", { ids: Array<string> }, Array<OldImages>>;
  subscription_previews: Command<"app", { safeMode: boolean }, Array<SubscriptionPreview>>;
  subscription_remove: Command<"app", { id: string; expected?: ExpectedSubscription | null }, null>;
  subscription_resolve_collected_reference: Command<"app", { target: ResolveTarget; safeMode: boolean }, Resolution>;
  subscription_resolve_image_artist: Command<"app", { libraryId: string; imageId: string; expectedWorkId: string; ownerUserId: string; safeMode: boolean }, Artist | null>;
  subscription_search_artists: Command<"app", { word: string; next?: string | null }, ArtistsPage>;
  subscription_set_bookmark: Command<"app", { illustId: string; on: boolean; private: boolean; ownerUserId?: string | null }, null>;
  subscription_set_follow: Command<"app", { userId: string; on: boolean; private: boolean; ownerUserId?: string | null }, null>;
  subscription_set_libraries: Command<"app", { changes: Array<SubscriptionLibraryWrite> }, Array<Subscription>>;
  subscription_set_library: Command<"app", { ids: Array<string>; libraryId: string }, Array<Subscription>>;
  subscription_set_options: Command<"app", { id: string; includeExplicit: boolean; includeManga: boolean; top?: number | null }, Subscription>;
  subscription_status: Command<"app", NoArgs, SubscriptionStatus>;
  subscription_undo_move: Command<"app", { works: Array<MovedWork> }, null>;
  subscription_work: Command<"app", { illustId: string }, PixivWork | null>;
  subscriptions: Command<"app", NoArgs, Array<Subscription>>;
};

const call = bind<SubscriptionCommands>("app");
export const subscription = {
  artistDirectoryRead: call("artist_directory_read"),
  artistDirectorySync: call("artist_directory_sync"),
  artistSubscriptionsSet: call("artist_subscriptions_set"),
  setSubscriptionsEnabled: call("set_subscriptions_enabled"),
  subscriptionAdd: call("subscription_add"),
  subscriptionArtistProfile: call("subscription_artist_profile"),
  subscriptionBrowse: call("subscription_browse"),
  subscriptionCancelLogin: call("subscription_cancel_login"),
  subscriptionCheckNow: call("subscription_check_now"),
  subscriptionCollect: call("subscription_collect"),
  subscriptionCollected: call("subscription_collected"),
  subscriptionFindArtist: call("subscription_find_artist"),
  subscriptionLogin: call("subscription_login"),
  subscriptionLogout: call("subscription_logout"),
  subscriptionMarkSeen: call("subscription_mark_seen"),
  subscriptionMoveOld: call("subscription_move_old"),
  subscriptionOldImages: call("subscription_old_images"),
  subscriptionPreviews: call("subscription_previews"),
  subscriptionRemove: call("subscription_remove"),
  subscriptionResolveCollectedReference: call("subscription_resolve_collected_reference"),
  subscriptionResolveImageArtist: call("subscription_resolve_image_artist"),
  subscriptionSearchArtists: call("subscription_search_artists"),
  subscriptionSetBookmark: call("subscription_set_bookmark"),
  subscriptionSetFollow: call("subscription_set_follow"),
  subscriptionSetLibraries: call("subscription_set_libraries"),
  subscriptionSetLibrary: call("subscription_set_library"),
  subscriptionSetOptions: call("subscription_set_options"),
  subscriptionStatus: call("subscription_status"),
  subscriptionUndoMove: call("subscription_undo_move"),
  subscriptionWork: call("subscription_work"),
  subscriptions: call("subscriptions"),
};
