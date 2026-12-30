import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { ArtistHead } from "../pixiv/ArtistsView";
import type { Place } from "../pixiv/PixivHome";
import type { Section } from "./Rail";

export type SubscriptionDestination = { section: "subscriptions"; place: Place; artist: ArtistHead | null };
export type Destination =
  | SubscriptionDestination
  | { section: Exclude<Section, "subscriptions">; scope: WorkspaceScope };

function same(a: Destination | undefined, b: Destination) {
  if (!a || a.section !== b.section) return false;
  if (a.section === "subscriptions" && b.section === "subscriptions")
    return a.place === b.place && a.artist?.userId === b.artist?.userId;
  return "scope" in a && "scope" in b && JSON.stringify(a.scope) === JSON.stringify(b.scope);
}

export class NavigationHistory {
  private entries: Destination[] = [];
  private index = -1;
  constructor(private readonly limit = 100) {}
  get current() {
    return this.entries[this.index];
  }
  record(next: Destination) {
    if (same(this.current, next)) return;
    this.entries.splice(this.index + 1, Infinity, next);
    if (this.entries.length > this.limit) this.entries.shift();
    this.index = this.entries.length - 1;
  }
  move(step: -1 | 1, available: (target: Destination) => boolean | "pending") {
    for (let i = this.index + step; i >= 0 && i < this.entries.length; i += step) {
      const target = this.entries[i];
      if (same(this.current, target)) continue;
      const result = available(target);
      if (result === "pending") return;
      if (result) {
        this.index = i;
        return target;
      }
    }
  }
}
