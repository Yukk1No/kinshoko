import type { SelectionSeed } from "../bindings/SelectionSeed";
import type { SelectionMutation } from "../bindings/SelectionMutation";
import type { SelectionSummary } from "../bindings/SelectionSummary";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { isErrorCode } from "../ipc/commandError";
import {
  workspaceSelectionFreeze,
  workspaceSelectionMutate,
  workspaceSelectionRelease,
  workspaceSelectionSummary,
} from "../ipc/workspace";

export type FrozenView = {
  summary: SelectionSummary;
  members: Set<string>;
  safe: boolean;
  query: WorkspaceQuery;
  originalRows: boolean;
};

const expired = (e: unknown) => isErrorCode(e, "cursorExpired") || isErrorCode(e, "lensChanged");

/** One owner per wall. Page reads, source edits and consuming reprojections run in order. */
export class FrozenSelection {
  private value: FrozenView | null = null;
  private epoch = 0;
  private queue = Promise.resolve();
  private listeners = new Set<() => void>();
  private working = 0;
  choice = 0;
  onError: (e: unknown) => void = () => {};
  snapshot = () => this.value;
  busy = () => this.working > 0;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private publish(value: FrozenView | null) {
    this.value = value;
    for (const fn of this.listeners) fn();
  }

  private release(handle: string, safe: boolean) {
    void workspaceSelectionRelease(handle, safe).catch((e) => {
      if (!expired(e)) this.onError(e);
    });
  }

  clear(safe = this.value?.safe ?? false) {
    ++this.epoch;
    ++this.choice;
    this.queue = Promise.resolve();
    this.working = 0;
    if (!this.value) return;
    this.release(this.value.summary.handle, safe);
    this.publish(null);
  }

  async freeze(
    query: WorkspaceQuery,
    safe: boolean,
    ids: () => string[],
    current: () => boolean,
    options: { expected?: number; seed?: SelectionSeed; beforePublish?: (members: Set<string>) => void } = {},
  ) {
    this.clear(safe);
    const epoch = this.epoch;
    this.working++;
    try {
      let summary = await workspaceSelectionFreeze(query, safe, options.seed ?? { kind: "all" });
      const visible = ids();
      let members = new Set(visible);
      if (
        epoch === this.epoch &&
        current() &&
        summary.count &&
        (options.seed || (options.expected !== undefined && summary.count !== options.expected))
      ) {
        try {
          const page = await workspaceSelectionSummary(summary.handle, safe, visible);
          summary = page.summary;
          members = new Set(visible.filter((_, i) => page.ids[i]));
        } catch (error) {
          this.release(summary.handle, safe);
          throw error;
        }
      }
      if (epoch !== this.epoch || !current() || !summary.count) {
        this.release(summary.handle, safe);
        return;
      }
      options.beforePublish?.(members);
      this.publish({ summary, safe, query, members, originalRows: true });
    } catch (e) {
      if (epoch === this.epoch && current() && !expired(e)) this.onError(e);
    } finally {
      if (epoch === this.epoch) this.working--;
    }
  }

  /** An action keeps its cursor valid across its own library-write notifications. */
  serialize(run: (value: FrozenView, current: () => boolean) => Promise<void>) {
    if (!this.value) return Promise.resolve();
    const epoch = this.epoch;
    const current = () => epoch === this.epoch;
    this.working++;
    this.queue = this.queue.then(async () => {
      if (!current() || !this.value) return;
      try {
        await run(this.value, current);
      } catch (e) {
        if (!current()) return;
        if (expired(e)) this.clear();
        else this.onError(e);
      } finally {
        if (current()) this.working--;
      }
    });
    return this.queue;
  }

  sync(ids: string[], safe: boolean, mutation?: SelectionMutation, append = false) {
    if (mutation && mutation.kind !== "reproject") ++this.choice;
    return this.serialize(async (before, current) => {
      const summary = mutation ? await workspaceSelectionMutate(before.summary.handle, mutation, safe) : before.summary;
      if (!current()) {
        if (summary.handle !== before.summary.handle) this.release(summary.handle, safe);
        return;
      }
      if (summary.handle !== before.summary.handle) this.value = { ...before, safe, summary };
      if (!summary.count) {
        this.clear(safe);
        return;
      }
      const page = await workspaceSelectionSummary(summary.handle, safe, ids);
      if (!current()) return;
      if (!page.summary.count) {
        this.clear(safe);
        return;
      }
      const members = append ? new Set(before.members) : new Set<string>();
      ids.forEach((id, i) => {
        if (page.ids[i]) members.add(id);
        else members.delete(id);
      });
      this.publish({
        ...before,
        safe,
        summary: page.summary,
        members,
        originalRows: before.originalRows && mutation?.kind !== "reproject",
      });
    });
  }
}
