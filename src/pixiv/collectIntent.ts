import type { TFunction } from "i18next";
import type { PixivWork } from "../bindings/PixivWork";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import type { CollectedPages, CollectManyOptions, CollectOptions } from "./useCollect";
import type { Feedback } from "./useFeedback";
import { type BatchMode, batchSteps, workState } from "./workState";

/** 先定每件作品允许做什么。后面可以跳过别人已做完的，不从重读的账本里追加站外写入。 */
export type SaveStep = {
  work: PixivWork;
  bookmark: "public" | "private" | null;
  collect: boolean;
  pages?: number[];
};

export type SaveIntent = {
  steps: SaveStep[];
  options: CollectOptions;
  batch: BatchMode | null;
  session: string;
};

export function collectSession(status: SubscriptionStatus | null, safe: boolean): string | null {
  if (status && (!status.enabled || status.login.state !== "loggedIn")) return null;
  const account = status?.login.state === "loggedIn" ? status.login.account.userId : null;
  return JSON.stringify([account, safe]);
}

export function saveSteps(
  works: PixivWork[],
  batch: BatchMode | null,
  options: CollectOptions & CollectManyOptions,
  collected: CollectedPages,
  feedback: Feedback | null,
): SaveStep[] {
  return works.map((work): SaveStep => {
    const state = workState(work, collected.get(work.id), feedback?.bookmarked(work) ?? work.bookmarked);
    const want = batch
      ? batchSteps(batch, state, options.choose)
      : {
          bookmark: options.bookmark && !state.bookmarked,
          collect: options.bookmark !== "only" && !state.animation && (!options.bookmark || !state.allCollected),
        };
    return {
      work,
      bookmark: want.bookmark && feedback ? (work.explicit ? "private" : "public") : null,
      collect: want.collect,
      pages: options.pagesByWork?.get(work.id),
    };
  });
}

/** 确认范围和提交按钮都读实际要做的那几步。动图、已收藏、已收齐分别扣掉。 */
export function describeIntent(t: TFunction<"subscriptions">, { steps, batch }: Pick<SaveIntent, "steps" | "batch">) {
  const local = steps.filter((s) => s.collect).length;
  const publicCount = steps.filter((s) => s.bookmark === "public").length;
  const privateCount = steps.filter((s) => s.bookmark === "private").length;
  const title = steps.length === 1 ? steps[0].work.title : t("browse.worksCount", { count: steps.length });
  const parts: string[] = [];
  if (publicCount) parts.push(t("browse.publicCount", { count: publicCount }));
  if (privateCount) parts.push(t("browse.privateCount", { count: privateCount }));
  if (local) parts.push(t("browse.localCount", { count: local }));
  let label: string = t("browse.collect");
  if (publicCount && privateCount) label = t(local ? "browse.favoriteAndCollect" : "browse.bookmark");
  else if (publicCount) label = t(local ? "browse.publicAndCollect" : "browse.publicBookmark");
  else if (privateCount) label = t(local ? "browse.privateAndCollect" : "browse.privateBookmark");
  let facts: string = t("browse.onlyLocal");
  if (publicCount || privateCount) {
    facts = batch ? parts.join(t("browse.partJoin")) : t(local ? "browse.bookmarkAndSaveHint" : "browse.onlyBookmark");
  }
  return { title, facts, label, local };
}

/** 对象头里叠的缩略图：前几件作品的首页，和墙上是同一张图。安全模式开着时不拿 R-18 的。 */
export function intentThumbs({ steps }: Pick<SaveIntent, "steps">, safe: boolean): string[] {
  const shown = steps.filter(({ work }) => !(safe && work.explicit));
  return shown.flatMap(({ work }) => pixivImageSrc(work.pages[0]?.preview ?? "") ?? []).slice(0, 3);
}
