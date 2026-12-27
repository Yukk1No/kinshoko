import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { CollectSelection } from "../bindings/CollectSelection";
import type { PixivWork } from "../bindings/PixivWork";
import type { SaveDestination } from "../bindings/SaveDestination";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { errorText } from "../ipc";
import type { MirrorSnapshot } from "../ipc/backendMirror";
import { subscriptionCollect } from "../ipc/pixivBrowse";
import { useBackendMirrors, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { destinationAvailable, useSaveDestination } from "../library/SaveDestination";
import { BookmarkMemory } from "../subscriptions/bookmarkMemory";
import { useOptionalToast } from "../ui/Toast";
import {
  batchHas,
  batchKey,
  batchWorks,
  collectedLedger,
  type Ledger,
  ledgerSettled,
  reading,
} from "./collectedLedger";
import { collectSession, type SaveIntent, type SaveStep, saveSteps } from "./collectIntent";
import { flyToLibrary } from "./flyToLibrary";
import type { Feedback } from "./useFeedback";
import { type BatchMode, type BatchOutcome, batchSteps, type WorkReceipt, workReceipt, workState } from "./workState";

/** 作品 id → 账本里的这件作品（只有收进过图库的作品才在里面）。 */
export type CollectedPages = ReadonlyMap<string, WorkReceipt>;

/**
 * 已收标记读到哪了（#955）。没在 `resolved` 也没在 `unreadable` 里的作品还没读完（含正在重读），不知道收没收；
 * `resolved` 里的作品读过了，`collected` 里没有它就是一页也没收；`unreadable` 里的读失败了，界面按“未收”显示，不卡住。
 */
export type CollectLookup = { resolved: ReadonlySet<string>; unreadable: ReadonlySet<string> };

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
export type CollectManyOptions = { choose?: boolean };

type WriteFailure = { kind: "failed"; reason: string; message?: string };
type WriteResult = { kind: "done" } | WriteFailure;
type Interrupted = { kind: "interrupted"; reason: string };

/** null 表示这边本来就不用写。确认后没能开始的收图要单独说明。 */
type SaveResult = { bookmark: WriteResult | null; collect: WriteResult | Interrupted | null };

function selection(work: PixivWork, options: CollectOptions, again: boolean): CollectSelection {
  if (options.pages) {
    return { kind: "pages", pages: options.pages.flatMap((index) => work.pages[index]?.sourcePage ?? []), again };
  }
  if (options.missing && !again) return { kind: "missing" };
  return { kind: "all", again };
}

/** 各页的读取合成一份：显示用已接受的结果（重读中的旧结果照用），筛选只认读好了的。 */
function project(keys: readonly string[], snapshots: readonly MirrorSnapshot<Ledger>[]) {
  const collected = new Map<string, WorkReceipt>();
  const resolved = new Set<string>();
  const failed = new Set<string>();
  let error: unknown = null;
  keys.forEach((key, i) => {
    const snapshot = snapshots[i];
    if (!snapshot) return;
    if (snapshot.value) {
      for (const [id, row] of snapshot.value) {
        const receipt = workReceipt(row);
        if (receipt) collected.set(id, receipt);
      }
    }
    // 还没读成过、最近一次失败了：重试的这段时间也算同一次失败，读成了才算过去。
    if (snapshot.value === null && snapshot.error !== null) error ??= snapshot.error;
    const state = reading(snapshot);
    if (state.kind === "pending") return;
    const into = state.kind === "ready" ? resolved : failed;
    for (const work of batchWorks(key)) into.add(work.workId);
  });
  const unreadable = new Set([...failed].filter((id) => !resolved.has(id)));
  const lookup: CollectLookup = { resolved, unreadable };
  return { collected: collected as CollectedPages, lookup, error };
}

/**
 * 应用内浏览的收图（#461 第 3 步）：墙上作品的“已收”标记，以及把作品收进资料库。已收标记是后端账本
 * （`collectedLedger`）的镜像：各面墙把读回来的每一页作品交进来（`track`），这里合成一份给墙、详情面板、菜单与
 * 查看器共用。收图的回执只有数量，不当账本：写完只让含这件作品的页重读，重读落定才放下“正在收”。
 * 保存目标用这个入口上次亲手选的；第一次使用、记住的目标不在了或画师要换地方时先让画师选（`asking`）。
 */
export function useCollect(feedback: Feedback | null = null, status: SubscriptionStatus | null = null, safe = false) {
  const session = collectSession(status, safe);
  const shared = useContext(BookmarkMemory)?.writeSession;
  const scope = useMemo(() => ({ session, shared }), [session, shared]);
  const active = useRef(scope);
  active.current = scope;
  const current = useCallback(() => active.current === scope && (scope.shared?.current() ?? true), [scope]);
  const { t } = useTranslation("subscriptions");
  const save = useSaveDestination();
  /** 各面墙交进来的页（键 → 交了几次）：同一页在两面墙上只读一份。 */
  const held = useRef(new Map<string, number>());
  const [keys, setKeys] = useState<readonly string[]>([]);
  const snapshots = useBackendMirrors(collectedLedger, keys);
  const ledger = useMemo(() => project(keys, snapshots), [keys, snapshots]);
  const { collected, lookup } = ledger;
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
  if (ledger.error === null) failure.current = null;
  else failure.current ??= ledger.error;
  const reportRead = useCallback(
    (error: unknown) => toastRef.current?.error(t("browse.collectedReadFailed", { error: errorText(error) })),
    [t],
  );
  useMirrorErrorReport(failure.current, reportRead);

  /**
   * 一面墙把读回来的作品按页交进来，返回交还的函数（放在 effect 里：墙换页、卸载时交还）。
   * 每一页是账本的一个键：往下滚读到新的一页只多读这一页，已读的页不重读。
   */
  const track = useCallback((batches: readonly (readonly PixivWork[])[]) => {
    const mine = [...new Set(batches.filter((works) => works.length).map(batchKey))];
    let added = false;
    for (const key of mine) {
      const count = held.current.get(key) ?? 0;
      held.current.set(key, count + 1);
      if (!count) added = true;
    }
    if (added) {
      setKeys([...held.current.keys()]);
      // 墙读到新的一页时，之前没读成的页再试一次（不另设定时重试）。
      for (const key of held.current.keys()) {
        const snapshot = collectedLedger.snapshot(key);
        if (!mine.includes(key) && snapshot.value === null && snapshot.error !== null && !snapshot.refreshing)
          collectedLedger.invalidate(key);
      }
    }
    return () => {
      let removed = false;
      for (const key of mine) {
        const count = held.current.get(key) ?? 0;
        if (count <= 1) {
          held.current.delete(key);
          removed = true;
        } else held.current.set(key, count - 1);
      }
      if (removed && mounted.current) setKeys([...held.current.keys()]);
    };
  }, []);

  /** 写完这几件作品：含它们的页重读；返回的 Promise 在重读落定时完成。卸载后不再读。 */
  const refresh = useCallback((ids: string[]) => {
    if (!mounted.current) return Promise.resolve();
    const set = new Set(ids);
    const affected = [...held.current.keys()].filter((key) => batchHas(key, set));
    for (const key of affected) collectedLedger.invalidate(key);
    return ledgerSettled(affected);
  }, []);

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
      const bookmark = step.bookmark && fb && !fb.bookmarked(work) ? step.bookmark : null;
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
      const { bookmark, collect } = result;
      if (collect?.kind === "interrupted") {
        toastRef.current?.error(collect.reason);
        return;
      }
      const bookmarkError = bookmark?.kind === "failed" && (bookmark.message ?? bookmark.reason);
      const collectError = collect?.kind === "failed" && (collect.message ?? collect.reason);
      if (!bookmarkError && !collectError) return;
      const reasons = [bookmarkError, collectError].filter(Boolean).join(t("browse.partJoin"));
      if (bookmark?.kind === "done" || collect?.kind === "done") {
        toastRef.current?.error(t(bookmarkError ? "browse.localSucceeded" : "browse.bookmarkSucceeded"), {
          description: reasons,
          action: {
            label: t(bookmarkError ? "browse.retryBookmark" : "browse.retryCollect"),
            onClick: () => {
              if (!mounted.current || !current()) return;
              const retry = { ...step, bookmark: bookmarkError ? step.bookmark : null, collect: !!collectError };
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

  /**
   * 几件作品一件接一件地处理（#733）：不并发冲击 pixiv，没做成的不重试。“收藏”先写 pixiv 收藏、再收图；pixiv 收藏没写成时
   * 图照收，这件仍算没做成。单件写入都静默，做完只发一条轻提示汇总，说明做成、跳过与没做成的是哪几件。
   * 画师中途离开订阅页时队列照做完，全局轻提示仍在，免得已经接下的作品悄悄没做。
   */
  const runBatch = useCallback(
    async (plan: SaveStep[], destination: SaveDestination | null, mode: BatchMode, again = false) => {
      if (batchingRef.current) return;
      batchingRef.current = true;
      setBatching(true);
      const outcome: BatchOutcome = { mode, done: 0, skipped: 0, failed: [] };
      const problems: (WriteFailure | Interrupted)[] = [];
      try {
        for (const item of plan) {
          const { work } = item;
          const fb = feedbackRef.current;
          const state = workState(work, collectedRef.current.get(work.id), fb?.bookmarked(work) ?? work.bookmarked);
          const needed = batchSteps(mode, state, again);
          const step = {
            work,
            bookmark: needed.bookmark ? item.bookmark : null,
            collect: item.collect && needed.collect,
          };
          const result = await execute(step, destination, { again });
          if (!result) {
            outcome.skipped += 1;
            continue;
          }
          const { bookmark, collect } = result;
          if (collect?.kind === "interrupted") problems.push(collect);
          else if (bookmark?.kind === "failed") problems.push(bookmark);
          else if (collect?.kind === "failed") problems.push(collect);
          else {
            outcome.done += 1;
            continue;
          }
          outcome.failed.push(work);
        }
      } finally {
        batchingRef.current = false;
        if (mounted.current) setBatching(false);
      }
      const summary = batchText(t, outcome, problems, current());
      if (summary.failed) toastRef.current?.error(summary.title, { description: summary.description });
      else toastRef.current?.show({ title: summary.title, tone: outcome.done ? "success" : "info" });
    },
    [execute, t, current],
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

type BatchSummary = { title: string; description?: string; failed: boolean };

/** 批量处理的结果说明：有没做成的时标题先写失败与原因，标题下再列出哪几件和做成的数量。 */
function batchText(
  t: TFunction<"subscriptions">,
  outcome: BatchOutcome,
  problems: readonly (WriteFailure | Interrupted)[],
  current: boolean,
): BatchSummary {
  const favorite = outcome.mode === "favorite";
  const parts: string[] = [];
  if (outcome.done)
    parts.push(t(favorite ? "browse.batchFavorited" : "browse.batchCollected", { count: outcome.done }));
  if (outcome.skipped) parts.push(t("browse.batchSkipped", { count: outcome.skipped }));
  if (!outcome.failed.length) return { title: parts.join(t("browse.partJoin")), failed: false };

  const interrupted = problems.some((problem) => problem.kind === "interrupted");
  // 最后一件发出后也可能切换安全模式。跨代只报数量和原因，不列作品标题。
  const titles = outcome.failed
    .filter((work) => current && (!interrupted || !work.explicit))
    .map((work) => t("browse.quoted", { title: work.title }))
    .join(t("browse.listJoin"));
  const reason = [...new Set(problems.map((problem) => problem.reason))].join(t("browse.listJoin"));
  const failure = favorite ? "browse.batchFavoriteFailed" : "browse.batchCollectFailed";
  return {
    title: t(interrupted ? "browse.batchIncomplete" : failure, { count: outcome.failed.length, reason }),
    description: [titles, ...parts].filter(Boolean).join(t("browse.partJoin")),
    failed: true,
  };
}

/** 订阅页上几面墙共用的收图状态：一面墙里收了，别的墙上的同一个作品也立刻标成已收。 */
export type Collecting = ReturnType<typeof useCollect>;
