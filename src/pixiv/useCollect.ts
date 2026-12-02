import { useCallback, useEffect, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { Received } from "../bindings/Received";
import type { PixivWork } from "../bindings/PixivWork";
import type { SaveDestination } from "../bindings/SaveDestination";
import { errorText } from "../ipc";
import { subscriptionCollect, subscriptionCollected } from "../ipc/pixivBrowse";
import { destinationAvailable, useSaveDestination } from "../library/SaveDestination";
import { useOptionalToast } from "../ui/Toast";
import { flyToLibrary } from "./flyToLibrary";
import type { Feedback } from "./useFeedback";
import { type BatchMode, type BatchOutcome, batchSteps, workState } from "./workState";

/** 作品 id → 已收进（任一个）资料库的页。 */
export type CollectedPages = ReadonlyMap<string, ReadonlySet<number>>;

/**
 * 已收标记读到哪了（#955）。没在 `resolved` 也没在 `unreadable` 里的作品还没读完，不知道收没收；
 * `resolved` 里的作品读过了，`collected` 里没有它就是一页也没收；`unreadable` 里的读失败了，界面按“未收”显示，不卡住。
 */
export type CollectLookup = { resolved: ReadonlySet<string>; unreadable: ReadonlySet<string> };

/** 作品 id → 收进的资料库的名字（悬停在“已收”上时显示）；读不到名字的库不在里面。 */
export type CollectedLibraries = ReadonlyMap<string, readonly string[]>;

/**
 * 收图的方式。`pages` 为空时收全部页；`choose` 时先选保存目标；`again` 时已收的页也再收一次；
 * `bookmark` 时同时在 pixiv 收藏（#461 第 5 步：“收藏”是一个动作）。`from` 是点下去的那张卡（或详情面板、
 * 全图），收好后从它飞一张缩略图到图标轨上的图库图标（#448）。
 */
export type CollectOptions = {
  pages?: number[] | null;
  choose?: boolean;
  again?: boolean;
  bookmark?: boolean;
  from?: Element | null;
};

const NO_WORKS: PixivWork[] = [];

/** 等画师选保存目标的那一次：单件作品的收图（`batch` 为空），或几件作品的批量处理。 */
type Asking = { works: PixivWork[]; options: CollectOptions; batch: BatchMode | null };

function libraryNames(map: CollectedLibraries, ids: string[], rows: Received[]): CollectedLibraries {
  const next = new Map(map);
  for (const id of ids) next.delete(id);
  for (const row of rows) {
    const names = [...new Set(row.libraries.flatMap((library) => (library.name ? [library.name] : [])))];
    if (names.length) next.set(row.workId, names);
  }
  return next;
}

function merge(map: CollectedPages, ids: string[], rows: Received[]): Map<string, Set<number>> {
  const next = new Map(map as Map<string, Set<number>>);
  for (const id of ids) next.delete(id);
  for (const row of rows) {
    const pages = next.get(row.workId) ?? new Set<number>();
    for (const library of row.libraries) for (const page of library.pages) pages.add(page);
    next.set(row.workId, pages);
  }
  return next;
}

/**
 * 应用内浏览的收图（#461 第 3 步）：墙上作品的“已收”标记，以及把作品收进资料库。保存目标用这个入口
 * 上次亲手选的；第一次使用、记住的目标不在了或画师要换地方时先让画师选（`asking`）。
 */
export function useCollect(works: PixivWork[] = NO_WORKS, feedback: Feedback | null = null) {
  const { t } = useTranslation("subscriptions");
  const save = useSaveDestination();
  const [collected, setCollected] = useState<CollectedPages>(new Map());
  const [libraries, setLibraries] = useState<CollectedLibraries>(new Map());
  const [lookup, setLookup] = useState<CollectLookup>({ resolved: new Set(), unreadable: new Set() });
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<Asking | null>(null);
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
  const asked = useRef(new Set<string>());
  const writing = useRef(new Set<string>());
  const refreshSeq = useRef(new Map<string, number>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback((works: PixivWork[]) => {
    const requests = [
      ...new Map(works.map((work) => [work.id, { workId: work.id, pageCount: work.pageCount }])).values(),
    ];
    const ids = requests.map(({ workId }) => workId);
    const tokens = new Map<string, number>();
    for (const id of ids) {
      asked.current.add(id);
      const next = (refreshSeq.current.get(id) ?? 0) + 1;
      refreshSeq.current.set(id, next);
      tokens.set(id, next);
    }
    return subscriptionCollected(requests).then(
      (rows) => {
        if (!alive.current) return;
        const freshIds = ids.filter((id) => refreshSeq.current.get(id) === tokens.get(id));
        if (!freshIds.length) return;
        const freshSet = new Set(freshIds);
        const freshRows = rows.filter((r) => freshSet.has(r.workId));
        setCollected((map) => merge(map, freshIds, freshRows));
        setLibraries((map) => libraryNames(map, freshIds, freshRows));
        setLookup((was) => {
          const resolved = new Set(was.resolved);
          const unreadable = new Set(was.unreadable);
          for (const id of freshIds) {
            resolved.add(id);
            unreadable.delete(id);
          }
          return { resolved, unreadable };
        });
      },
      () => {
        // 读不到标记时下次再问；不挡浏览。这次没读成的按“未收”显示（读过的保留上次读到的）。
        const stale = ids.filter((id) => refreshSeq.current.get(id) === tokens.get(id));
        for (const id of stale) asked.current.delete(id);
        if (!alive.current) return;
        setLookup((was) => {
          const fresh = stale.filter((id) => !was.resolved.has(id) && !was.unreadable.has(id));
          return fresh.length ? { ...was, unreadable: new Set([...was.unreadable, ...fresh]) } : was;
        });
      },
    );
  }, []);

  /** 读这些作品的“已收”标记；问过的不再问。几面墙共用一份时，各自把自己的作品交进来。 */
  const track = useCallback(
    (list: PixivWork[]) => {
      const fresh = list.filter((w) => !asked.current.has(w.id));
      if (fresh.length) void refresh(fresh);
    },
    [refresh],
  );

  useEffect(() => track(works), [works, track]);

  const run = useCallback(
    async (work: PixivWork, destination: SaveDestination, options: CollectOptions) => {
      if (writing.current.has(work.id)) return;
      writing.current.add(work.id);
      setBusy((s) => new Set(s).add(work.id));
      try {
        // 选定了保存目标才写 pixiv 收藏：在对话框里取消时两样都不做。写失败另有说明，图照收。
        if (options.bookmark && feedback && !feedback.bookmarked(work)) await feedback.setBookmark(work, true);
        // 换了地方收（choose）时已收的页也再收一次：同一个资料库里字节相同的图只合并来源，并放进新选的文件夹。
        const again = (options.again ?? false) || (options.choose ?? false);
        const report = await subscriptionCollect(
          work,
          destination,
          options.pages
            ? { kind: "pages", pages: options.pages.flatMap((index) => work.pages[index]?.sourcePage ?? []), again }
            : { kind: "all", again },
        );
        if (report.skipped) toastRef.current?.show({ title: t("browse.animationSkipped"), tone: "info" });
        else if (report.failed) toastRef.current?.error(t("browse.collectPartly", { count: report.failed }));
        if (!report.skipped && report.collected > 0) flyToLibrary(options.from);
      } catch (error) {
        toastRef.current?.error(t("browse.collectFailed", { error: errorText(error) }));
      } finally {
        writing.current.delete(work.id);
        if (alive.current) {
          setBusy((s) => {
            const next = new Set(s);
            next.delete(work.id);
            return next;
          });
        }
        if (alive.current) await refresh([work]);
      }
    },
    [refresh, t, feedback],
  );

  const mark = useCallback((id: string, on: boolean) => {
    setBusy((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  /**
   * 几件作品一件接一件地处理（#733）：不并发冲击 pixiv，没做成的不重试。“收藏”先写 pixiv 收藏、再收图；pixiv 收藏没写成时
   * 图照收，这件仍算没做成。单件写入都静默，做完只发一条轻提示汇总，说明做成、跳过与没做成的是哪几件。
   * 画师中途离开订阅页时队列照做完，全局轻提示仍在，免得已经接下的作品悄悄没做。
   */
  const runBatch = useCallback(
    async (works: PixivWork[], destination: SaveDestination, mode: BatchMode, again = false) => {
      if (batchingRef.current) return;
      batchingRef.current = true;
      setBatching(true);
      const outcome: BatchOutcome = { mode, done: 0, skipped: 0, failed: [] };
      const reasons = new Map<string, string>();
      try {
        for (const work of works) {
          const fb = feedbackRef.current;
          const state = workState(work, collectedRef.current.get(work.id), fb?.bookmarked(work) ?? work.bookmarked);
          const steps = batchSteps(mode, state, again);
          const bookmark = steps.bookmark && !!fb;
          if ((!bookmark && !steps.collect) || writing.current.has(work.id)) {
            outcome.skipped += 1;
            continue;
          }
          writing.current.add(work.id);
          mark(work.id, true);
          let ok = true;
          let reason: string | null = null;
          try {
            if (bookmark) {
              const written = await fb.setBookmark(work, true, {
                quiet: true,
                onError: (error) => {
                  reason = errorText(error);
                },
              });
              if (!written) {
                ok = false;
                reason ??= t("browse.batchWriteBusy");
              }
            }
            if (steps.collect) {
              const report = await subscriptionCollect(work, destination, { kind: "all", again });
              if (report.failed > 0) {
                ok = false;
                reason ??= t("browse.collectPartly", { count: report.failed });
              }
            }
          } catch (error) {
            ok = false;
            reason ??= errorText(error);
          } finally {
            writing.current.delete(work.id);
            if (alive.current) {
              mark(work.id, false);
              await refresh([work]);
            }
          }
          if (ok) outcome.done += 1;
          else {
            outcome.failed.push(work);
            reasons.set(work.id, reason ?? t("browse.batchWriteBusy"));
          }
        }
      } finally {
        batchingRef.current = false;
        if (alive.current) setBatching(false);
      }
      const summary = batchText(t, outcome, reasons);
      if (summary.failed) toastRef.current?.error(summary.title, { description: summary.description });
      else toastRef.current?.show({ title: summary.title, tone: outcome.done ? "success" : "info" });
    },
    [mark, refresh, t],
  );

  const remembered = save.memory.pixivDestination;
  const usable = !!remembered && save.ready && destinationAvailable(remembered, save.providers);

  const collect = useCallback(
    (work: PixivWork, options: CollectOptions = {}) => {
      if (!options.choose && usable && remembered) void run(work, remembered, options);
      else setAsking({ works: [work], options, batch: null });
    },
    [run, remembered, usable],
  );

  /**
   * 多选的“收藏”“收进图库”或“收到别处…”（`choose`）。保存目标在写任何东西之前定下；在对话框里取消时什么也不做。
   * 换了地方收时同单件：已收的作品也再收一次。
   */
  const collectMany = useCallback(
    (works: PixivWork[], mode: BatchMode, options: { choose?: boolean } = {}) => {
      if (!works.length || batchingRef.current) return;
      if (!options.choose && usable && remembered) void runBatch(works, remembered, mode);
      else setAsking({ works, options: { choose: options.choose }, batch: mode });
    },
    [runBatch, remembered, usable],
  );

  /** 画师在保存目标对话框里选定了：记住它，再收。批量处理在后台一件件做，对话框先关。 */
  const confirm = useCallback(
    (destination: SaveDestination) => {
      if (!asking) return Promise.resolve();
      save.rememberPixiv(destination);
      if (asking.batch) {
        void runBatch(asking.works, destination, asking.batch, asking.options.choose ?? false);
        return Promise.resolve();
      }
      return run(asking.works[0], destination, asking.options);
    },
    [asking, run, runBatch, save],
  );

  return {
    track,
    collected,
    libraries,
    lookup,
    busy,
    collect,
    collectMany,
    batching,
    asking,
    confirm,
    cancel: () => setAsking(null),
    remembered: save.memory.pixivDestination,
  };
}

type BatchSummary = { title: string; description?: string; failed: boolean };

/** 批量处理的结果说明：有没做成的时标题先写失败与原因，标题下再列出哪几件和做成的数量。 */
function batchText(
  t: TFunction<"subscriptions">,
  outcome: BatchOutcome,
  reasons: ReadonlyMap<string, string>,
): BatchSummary {
  const favorite = outcome.mode === "favorite";
  const parts: string[] = [];
  if (outcome.done)
    parts.push(t(favorite ? "browse.batchFavorited" : "browse.batchCollected", { count: outcome.done }));
  if (outcome.skipped) parts.push(t("browse.batchSkipped", { count: outcome.skipped }));
  if (!outcome.failed.length) return { title: parts.join(t("browse.partJoin")), failed: false };

  const titles = outcome.failed.map((work) => t("browse.quoted", { title: work.title })).join(t("browse.listJoin"));
  const reason = [...new Set(outcome.failed.map((work) => reasons.get(work.id) ?? t("browse.batchWriteBusy")))].join(
    t("browse.listJoin"),
  );
  return {
    title: t(favorite ? "browse.batchFavoriteFailed" : "browse.batchCollectFailed", {
      count: outcome.failed.length,
      reason,
    }),
    description: [titles, ...parts].filter(Boolean).join(t("browse.partJoin")),
    failed: true,
  };
}

/** 订阅页上几面墙共用的收图状态：一面墙里收了，别的墙上的同一个作品也立刻标成已收。 */
export type Collecting = ReturnType<typeof useCollect>;
