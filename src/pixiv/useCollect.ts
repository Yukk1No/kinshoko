import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { CollectSelection } from "../bindings/CollectSelection";
import type { PixivWork } from "../bindings/PixivWork";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { errorText } from "../ipc";
import { subscriptionCollect } from "../ipc/pixivBrowse";
import { useMirrorErrorReport } from "../ipc/useBackendMirror";
import { destinationAvailable, useSaveDestination } from "../library/SaveDestination";
import { BookmarkMemory } from "../subscriptions/bookmarkMemory";
import { type ToastApi, type ToastOptions, useOptionalToast } from "../ui/Toast";
import { useCollectedPages } from "./useCollectedPages";
import { collectSession, type SaveIntent, type SaveStep, saveSteps } from "./collectIntent";
import { flyToLibrary } from "./flyToLibrary";
import type { Feedback } from "./useFeedback";
import {
  type BatchMode,
  type BatchOutcome,
  batchSteps,
  heartAction,
  pageCollected,
  type WorkReceipt,
  workState,
} from "./workState";

export type { CollectedPages, CollectLookup } from "./useCollectedPages";

/**
 * 收图的方式。`pages` 为空时收全部页；`missing` 时只补收还没收的页（账本知道缺哪几页时）；`choose` 时先选保存目标；
 * `again` 时已收的页也再收一次；`bookmark` 时同时在 pixiv 收藏（#461 第 5 步：“收藏”是一个动作）。`from` 是点下去的
 * 那张卡（或详情面板、全图），收好后从它飞一张缩略图到图标轨上的图库图标（#448）。
 */
export type CollectOptions = {
  pages?: number[] | null;
  missing?: boolean;
  choose?: boolean;
  again?: boolean;
  /** true 同时收图；only 只在 pixiv 收藏，不选保存目标。 */
  bookmark?: true | "only";
  from?: Element | null;
};

/** 多选的批量处理：`choose` 时先选保存目标（“收到别处…”）。 */
export type CollectManyOptions = { choose?: boolean; pagesByWork?: ReadonlyMap<string, number[]> };

/** 按作品确认收藏，按源页码确认收图。旧账本不能证明某一页已收。 */
export function workActions(work: PixivWork, receipt: WorkReceipt | undefined, feedback: Feedback | null) {
  const state = workState(work, receipt, feedback?.bookmarked(work) ?? work.bookmarked);
  return {
    state,
    heart: () => heartAction(state, !!feedback, feedback?.removedBookmark(work.id)),
    bookmarking: feedback?.bookmarkPending(work.id) ?? false,
    collectable: !state.animation,
    again: state.allCollected || state.unverified,
  };
}

export function selectedPages(work: PixivWork, pages: number[], receipt: WorkReceipt | undefined) {
  let done = 0;
  for (const page of pages) {
    const source = work.pages[page]?.sourcePage;
    if (source !== undefined && pageCollected(receipt, source)) done++;
  }
  return { done, allCollected: done === pages.length, single: pages.length === 1 };
}

export function batchActions(
  works: PixivWork[],
  pagesByWork: CollectManyOptions["pagesByWork"],
  collect?: Collecting["collectMany"],
) {
  return {
    onFavorite: () => collect?.(works, "favorite", { pagesByWork }),
    onCollect: () => collect?.(works, "collect", { pagesByWork }),
    onCollectElsewhere: () => collect?.(works, "collect", { pagesByWork, choose: true }),
  };
}

type WriteFailure = { kind: "failed"; reason: string; message?: string };
type WriteResult = { kind: "done" } | WriteFailure;
type Interrupted = { kind: "interrupted"; reason: string };

/** null 表示这边本来就不用写。确认后没能开始的收图要单独说明。 */
type SaveResult = { bookmark: WriteResult | null; collect: WriteResult | Interrupted | null };

type BatchReport = Omit<BatchOutcome, "failed"> & {
  failed: SaveStep[];
  problems: (WriteFailure | Interrupted)[];
};

/** 单件和批量只重试失败的一边。中断原因已经包含收藏结果。 */
function writeOutcome(step: SaveStep, { bookmark, collect }: SaveResult) {
  const bookmarkError = bookmark?.kind === "failed" ? bookmark : null;
  const collectError = collect?.kind === "failed" ? collect : null;
  const problems =
    collect?.kind === "interrupted" ? [collect] : [bookmarkError, collectError].filter((e) => e !== null);
  const retry = { ...step, bookmark: bookmarkError ? step.bookmark : null, collect: !!collectError };
  return { problems, retry, partial: bookmark?.kind === "done" || collect?.kind === "done" };
}

function selection(work: PixivWork, options: CollectOptions, again: boolean): CollectSelection {
  if (options.pages) {
    return { kind: "pages", pages: options.pages.flatMap((index) => work.pages[index]?.sourcePage ?? []), again };
  }
  if (options.missing && !again) return { kind: "missing" };
  return { kind: "all", again };
}

/**
 * 应用内浏览的收图（#461 第 3 步）：墙上作品的“已收”标记，以及把作品收进资料库。已收标记是后端账本
 * （`collectedLedger`）的镜像：各面墙把读回来的每一页作品交进来（`track`），这里合成一份给墙、详情面板、菜单与
 * 查看器共用。收图的回执只有数量，不当账本：写完只让含这件作品的页重读，重读落定才放下“正在收”。
 * 保存目标用这个入口上次亲手选的；第一次使用、记住的目标不在了或画师要换地方时先让画师选（`asking`）。
 */
export function useCollect(feedback: Feedback | null = null, status: SubscriptionStatus | null = null, safe = false) {
  const session = collectSession(status, safe);
  const memory = useContext(BookmarkMemory);
  const shared = memory?.writeSession;
  const visibility = memory?.visibility;
  const scope = useMemo(
    () => ({ session, shared, onInvalidate: shared?.onInvalidate ?? new Set<() => void>() }),
    [session, shared],
  );
  // 有跨页会话时由 ArtistJump 通知，离开订阅页本身不影响重试。
  useLayoutEffect(() => {
    if (scope.shared) return;
    return () => {
      for (const notify of scope.onInvalidate) notify();
      scope.onInvalidate.clear();
    };
  }, [scope]);
  const active = useRef(scope);
  active.current = scope;
  const current = useCallback(() => active.current === scope && (scope.shared?.current() ?? true), [scope]);
  const { t } = useTranslation("subscriptions");
  const save = useSaveDestination();
  const { track, collected, lookup, refresh, error } = useCollectedPages();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [intent, setAsking] = useState<(SaveIntent & { scope: typeof scope }) | null>(null);
  const asking = intent?.scope === scope ? intent : null;
  const pending = useRef(asking);
  pending.current = asking;
  useEffect(() => {
    setAsking((pending) => (pending?.scope === scope ? pending : null));
  }, [scope]);
  /** 一次批量处理正在做：做完之前不再开始第二次，免得两条队列同时写 pixiv。 */
  const [batching, setBatching] = useState(false);
  const batchingRef = useRef(false);
  /** 批量处理循环里读最新的已收标记与 pixiv 收藏：每做完一件都会变。 */
  const collectedRef = useRef(collected);
  collectedRef.current = collected;
  const feedbackRef = useRef(feedback);
  feedbackRef.current = feedback;
  // 订阅页卸载后批量处理的说明交给全局轻提示（ToastProvider 在订阅页之外）。
  const toast = useOptionalToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const writing = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // 读不到已收标记时说一次：一直读不成（重试又失败）也只说这一次，全都读成了才复位。墙照常显示，读不到的按“未收”。
  const failure = useRef<unknown>(null);
  if (error === null) failure.current = null;
  else failure.current ??= error;
  const reportRead = useCallback(
    (error: unknown) => toastRef.current?.error(t("browse.collectedReadFailed", { error: errorText(error) })),
    [t],
  );
  useMirrorErrorReport(failure.current, reportRead);

  const mark = useCallback((id: string, on: boolean) => {
    setBusy((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  /** 执行一件已确认的作品。整件没开始才返回 null；已发出的收藏和收图分别记结果。 */
  const execute = useCallback(
    async (step: SaveStep, target: SaveDestination | null, options: CollectOptions): Promise<SaveResult | null> => {
      const { work, collect } = step;
      if (!session || !current() || writing.current.has(work.id)) return null;
      const fb = feedbackRef.current;
      // 离页时可能正显示尚未落定的收藏。卸载后收不到失败回滚，不能拿这份临时状态跳过重试。
      const optimistic = !mounted.current && fb?.bookmarkPending(work.id);
      const bookmark = step.bookmark && fb && (optimistic || !fb.bookmarked(work)) ? step.bookmark : null;
      if (!bookmark && !collect) return null;
      writing.current.add(work.id);
      if (mounted.current) mark(work.id, true);
      const result: SaveResult = { bookmark: null, collect: null };
      try {
        if (bookmark && fb) {
          let reason: string | null = null;
          const written = await fb.setBookmark(work, true, {
            private: bookmark === "private",
            quiet: true,
            onError: (error) => {
              reason = errorText(error);
            },
          });
          if (written) result.bookmark = { kind: "done" };
          else if (reason) {
            result.bookmark = { kind: "failed", reason, message: t("browse.bookmarkFailed", { error: reason }) };
          } else result.bookmark = { kind: "failed", reason: t("browse.batchWriteBusy") };
        }
        if (!collect) return result;
        if (!target || !current()) {
          const saved = result.bookmark;
          const first = saved?.kind === "done" ? t("browse.bookmarkedState") : (saved?.message ?? saved?.reason);
          const reason = [first, t("browse.collectNotStarted")].filter(Boolean).join(t("browse.partJoin"));
          result.collect = { kind: "interrupted", reason };
          return result;
        }
        const again = !!(options.again || options.choose);
        try {
          const report = await subscriptionCollect(work, target, selection(work, options, again), shared?.ownerUserId);
          if (report.skipped) result.collect = { kind: "failed", reason: t("browse.animationSkipped") };
          else if (report.failed) {
            result.collect = { kind: "failed", reason: t("browse.collectPartly", { count: report.failed }) };
          } else if (!report.collected && report.already > 0 && !result.bookmark) {
            // 选的页都已在图库里：没有新收，批量汇总算跳过。
            return null;
          } else result.collect = { kind: "done" };
          if (options.from && !report.skipped && report.collected > 0) flyToLibrary(options.from);
        } catch (error) {
          const reason = errorText(error);
          result.collect = { kind: "failed", reason, message: t("browse.collectFailed", { error: reason }) };
        }
        return result;
      } finally {
        writing.current.delete(work.id);
        // 回执只有数量，不能当账本：让含这件作品的页重读，落定了才放下“正在收”。
        if (collect) await refresh([work.id]);
        if (mounted.current) mark(work.id, false);
      }
    },
    [mark, refresh, session, t, current, shared],
  );

  const run = useCallback(
    async (step: SaveStep, destination: SaveDestination | null, options: CollectOptions) => {
      const result = await execute(step, destination, options);
      if (!result || !session) return;
      const { problems, retry, partial } = writeOutcome(step, result);
      if (!problems.length) return;
      if (result.collect?.kind === "interrupted") {
        toastRef.current?.error(result.collect.reason);
        return;
      }
      const reasons = problems.map((e) => ("message" in e && e.message) || e.reason).join(t("browse.partJoin"));
      if (partial) {
        const bookmarkError = retry.bookmark;
        toastRef.current?.error(t(bookmarkError ? "browse.localSucceeded" : "browse.bookmarkSucceeded"), {
          description: reasons,
          action: {
            label: t(bookmarkError ? "browse.retryBookmark" : "browse.retryCollect"),
            onClick: () => {
              if (!mounted.current || !current()) return;
              // 保留原来的页范围，不强制再收。旧版账本不知道缺哪几页，不能改用 missing。
              const retryOptions = { pages: options.pages, missing: options.missing };
              setAsking({ steps: [retry], batch: null, session, scope, options: retryOptions });
            },
          },
        });
      } else toastRef.current?.error(reasons);
    },
    [execute, session, t, current, scope],
  );

  /** 串行执行已确认的步骤。重试沿用这次确认的可见性和去向，只能从计划里减去已做完的步骤。 */
  const runBatch = useCallback(
    async function runBatch(
      plan: SaveStep[],
      destination: SaveDestination | null,
      mode: BatchMode,
      again = false,
      retry = false,
    ) {
      if (batchingRef.current || !current()) return;
      batchingRef.current = true;
      if (mounted.current) setBatching(true);
      const outcome: BatchReport = { mode, done: 0, skipped: 0, failed: [], problems: [] };
      const { failed, problems } = outcome;
      const progress = batchProgress(toastRef.current, t, plan.length, outcome);
      try {
        for (const item of plan) {
          const { work } = item;
          // 收藏状态由 execute 在写入前检查。收到别处时，别的图库已收齐也不能跳过。
          const state = workState(work, collectedRef.current.get(work.id));
          const collectHere = item.collect && batchSteps(mode, state, again).collect;
          // 离页后别的入口可能已收藏，不能拿旧计划覆盖新收藏的公开性。
          const known = retry && visibility?.current.has(work.id);
          const step = { work, bookmark: known ? null : item.bookmark, collect: collectHere };
          const result = await execute(step, destination, { again, pages: item.pages });
          if (!result) {
            outcome.skipped += 1;
            continue;
          }
          const outcomeOfWork = writeOutcome(item, result);
          if (!outcomeOfWork.problems.length) outcome.done += 1;
          else {
            problems.push(...outcomeOfWork.problems);
            failed.push(outcomeOfWork.retry);
          }
        }
      } finally {
        progress.stop();
        batchingRef.current = false;
        if (mounted.current) setBatching(false);
      }
      const valid = current();
      const { title, description, tone, retryMode } = batchText(t, outcome, valid);
      progress.finish(
        {
          title,
          description,
          tone,
          action: retryMode
            ? {
                label: t("browse.retryFailed"),
                keepOpen: true,
                onClick: () => {
                  if (batchingRef.current || !progress.close()) return;
                  void runBatch(failed, destination, retryMode, again, true);
                },
              }
            : undefined,
        },
        valid && failed.length ? scope.onInvalidate : undefined,
      );
    },
    [execute, t, current, visibility, scope],
  );

  const remembered = save.memory.pixivDestination;
  const usable = !!remembered && save.ready && destinationAvailable(remembered, save.providers);

  const collect = useCallback(
    (work: PixivWork, options: CollectOptions = {}) => {
      if (!session) return;
      const steps = saveSteps([work], null, options, collectedRef.current, feedbackRef.current);
      const step = steps[0];
      if (!step.collect && !step.bookmark) return;
      if (!step.bookmark && !options.choose && usable && remembered) void run(step, remembered, options);
      else setAsking({ steps, options, batch: null, session, scope });
    },
    [run, remembered, session, usable, scope],
  );

  const collectMany = useCallback(
    (works: PixivWork[], mode: BatchMode, options: CollectManyOptions = {}) => {
      if (!session || !works.length || batchingRef.current) return;
      const steps = saveSteps(works, mode, options, collectedRef.current, feedbackRef.current);
      const local = steps.some((s) => s.collect);
      if (steps.some((s) => s.bookmark) || (local && (options.choose || !usable))) {
        setAsking({ steps, options, batch: mode, session, scope });
      } else void runBatch(steps, remembered, mode);
    },
    [runBatch, remembered, session, usable, scope],
  );

  /** 取消和确认都立即作废这次请求，不能等到下一次渲染才挡住迟到的回调。 */
  const dismiss = useCallback(() => {
    if (!mounted.current || !asking || asking !== pending.current || !current()) return false;
    pending.current = null;
    setAsking(null);
    return true;
  }, [asking, current]);

  /** 位置记忆只决定本地去向。每次在 pixiv 新增收藏都要确认，确认前不做任何写入。 */
  const confirm = useCallback(
    (destination: SaveDestination | null) => {
      if (!asking || !dismiss()) return Promise.resolve();
      if (
        destination &&
        (destination.libraryId !== remembered?.libraryId || destination.folderId !== remembered.folderId)
      )
        save.rememberPixiv(destination);
      if (asking.batch) {
        void runBatch(asking.steps, destination, asking.batch, asking.options.choose);
        return Promise.resolve();
      }
      return run(asking.steps[0], destination, asking.options);
    },
    [asking, dismiss, remembered, run, runBatch, save],
  );

  return {
    track,
    collected,
    lookup,
    busy,
    collect,
    collectMany,
    batching,
    /** 单件与按页收图现在不能点：登录过期或订阅关着，点了也不会开始（`collect`）。 */
    collectDisabled: !session,
    /** 几件一起收现在不能点：上一次还没做完，或登录过期、订阅关着，点了也不会开始（`collectMany`）。 */
    batchDisabled: batching || !session,
    asking,
    confirm,
    cancel: dismiss,
    remembered: save.memory.pixivDestination,
  };
}

/** 计时器跟着批次走，离开订阅页也继续。手动关掉进度后不再打扰，最后仍给出汇总。 */
function batchProgress(toast: ToastApi | null, t: TFunction<"subscriptions">, total: number, outcome: BatchReport) {
  let id: string | null = null;
  let listeners: Set<() => void> | undefined;
  function redact() {
    if (id !== null) toast?.update(id, batchText(t, outcome, false));
  }
  function onClose() {
    window.clearTimeout(timer);
    listeners?.delete(redact);
    id = null;
  }
  let shown = -1;
  let timer = window.setTimeout(tick, 600);
  function tick() {
    if (!toast) return;
    const failed = outcome.failed.length;
    const processed = outcome.done + outcome.skipped + failed;
    if (processed !== shown) {
      const title = t("browse.batchProgress", { processed, total, failed });
      if (id === null) {
        id = toast.show({
          title,
          timeout: 0,
          onClose,
        });
      } else toast.update(id, { title, timeout: 0 });
      shown = processed;
    }
    timer = window.setTimeout(tick, 250);
  }
  return {
    stop: () => window.clearTimeout(timer),
    finish(options: ToastOptions, onInvalidate?: Set<() => void>) {
      if (!toast) return;
      if (id === null) id = toast.show({ ...options, onClose });
      else toast.update(id, options);
      listeners = onInvalidate;
      listeners?.add(redact);
    },
    close() {
      if (id === null) return false;
      toast?.close(id);
      id = null;
      return true;
    },
  };
}

type BatchSummary = Pick<ToastOptions, "title" | "description" | "tone"> & { retryMode?: BatchMode };

/** 批量处理的结果说明：有没做成的时标题先写失败与原因，标题下再列出哪几件和做成的数量。 */
function batchText(t: TFunction<"subscriptions">, outcome: BatchReport, current: boolean): BatchSummary {
  const { failed, problems } = outcome;
  const favorite = outcome.mode === "favorite";
  const parts: string[] = [];
  if (outcome.done)
    parts.push(t(favorite ? "browse.batchFavorited" : "browse.batchCollected", { count: outcome.done }));
  if (outcome.skipped) parts.push(t("browse.batchSkipped", { count: outcome.skipped }));
  if (!failed.length) return { title: parts.join(t("browse.partJoin")), tone: outcome.done ? "success" : "info" };

  const interrupted = problems.some((problem) => problem.kind === "interrupted");
  // 最后一件发出后也可能切换安全模式。跨代只报数量和原因，不列作品标题。
  const titles = failed
    .filter(({ work }) => current && (!interrupted || !work.explicit))
    .map(({ work }) => t("browse.quoted", { title: work.title }))
    .join(t("browse.listJoin"));
  const reason = [...new Set(problems.map((problem) => problem.reason))].join(t("browse.listJoin"));
  const bookmarks = failed.some((step) => step.bookmark);
  const mixed = bookmarks && failed.some((step) => step.collect);
  const failure = bookmarks ? "browse.batchFavoriteFailed" : "browse.batchCollectFailed";
  return {
    title: t(interrupted || mixed ? "browse.batchIncomplete" : failure, { count: failed.length, reason }),
    description: [titles, ...parts].filter(Boolean).join(t("browse.partJoin")),
    tone: "error",
    retryMode: current && !interrupted ? (bookmarks ? "favorite" : "collect") : undefined,
  };
}

/** 订阅页上几面墙共用的收图状态：一面墙里收了，别的墙上的同一个作品也立刻标成已收。 */
export type Collecting = ReturnType<typeof useCollect>;
