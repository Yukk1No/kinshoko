import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TaggingCompletion } from "../bindings/TaggingCompletion";
import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import { i18n } from "../i18n";
import { taggingDownload, taggingPause, taggingResume, taggingRetryFailed } from "../ipc";
import { describeCommandError, describeCommandErrors, errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { TAGGING_STATUS_KEY, taggingStatusMirror } from "../state/tagging";
import { useLeaving } from "../ui/useLeaving";
import { useToast } from "../ui/Toast";
import { type ColorProgress, useColorProgress } from "./useColorProgress";
import {
  etaText,
  taggingButtonView,
  taggingSettled,
  taggingTotalPending,
  useRingProgress,
  useTaggingProgress,
  useUnfinishedTagging,
  type TaggingAct,
  type RingView,
  type TaggingButtonView,
  type TaggingProgress,
} from "./useTaggingProgress";

/** 圆钮可以挂在哪一页：图片页、订阅页（含未登录）、还没有图库的空页。 */
export type TaggingSlot = "wall" | "subscriptions" | "empty";

/** 结果在后端结算后多久之内第一次收到才算新的；更早的当作已经有的，不补弹（托盘里重开窗口时）。 */
const FRESH_MS = 5_000;
/** 最近一次弹过的结果 id，只记这一个 UUID。 */
const SHOWN_KEY = "kinshoko.tagging.lastShown";

function readShown(): string | null {
  try {
    return localStorage.getItem(SHOWN_KEY);
  } catch {
    return null;
  }
}

function writeShown(id: string) {
  try {
    localStorage.setItem(SHOWN_KEY, id);
  } catch {
    // 忽略失败：本机存储不可用时只记在这个窗口里。
  }
}

/** 用 CPU 时，还要这么久以上才说一声；更短的等一会就有完成通知。 */
const LONG_WAIT_MS = 5 * 60_000;
/** 比一般的轻提示多留一会：要看清时间。 */
const WAIT_NOTICE_MS = 10_000;
/** 最近一次说过的是哪一轮、当时说要多久。 */
const WAIT_KEY = "kinshoko.tagging.lastWait";
type SaidWait = { wave: string; ms: number };

function readWait(): SaidWait | null {
  try {
    return JSON.parse(localStorage.getItem(WAIT_KEY) ?? "null") as SaidWait | null;
  } catch {
    return null;
  }
}

function writeWait(said: SaidWait) {
  try {
    localStorage.setItem(WAIT_KEY, JSON.stringify(said));
  } catch {
    // 忽略失败：本机存储不可用时只记在这个窗口里。
  }
}

type TaggingFeedback = {
  view: TaggingButtonView | null;
  /** 后台整理颜色的进度，和打标写在同一处；没有在整理时为 null。 */
  colors: ColorProgress | null;
  /** 要画师看一眼右下角的进度：每叫一次加一。 */
  nudged: number;
  nudge: () => void;
  /** 现在看得见、可以操作的那一页；圆钮与通知定位只归它。 */
  slot: TaggingSlot | null;
  /** 点击圆钮：执行 `view.act`。 */
  run: (act: TaggingAct) => void;
  openSettings: () => void;
  /** 回到图片页筛出没有完成的图；没有图库可查时为 null。 */
  showUnfinished: (() => void) | null;
  ignoreUnfinished: () => void;
};

const Context = createContext<TaggingFeedback | null>(null);

/** 圆钮读共享的视图；`slot` 不是现在那一页时 `active` 为假。没有 Provider（单独排版的夹具）时为 null。 */
export function useTaggingFeedback(slot?: TaggingSlot): (TaggingFeedback & { active: boolean }) | null {
  const value = use(Context);
  if (!value) return null;
  return { ...value, active: slot === undefined || value.slot === null || value.slot === slot };
}

/**
 * 圆钮现在要不要显示；没有 Provider 时都为假（不放额外的浮件）。`solo`：没有图库或没登录的空页上
 * 单独放一个——只在真有活动（打标或整理颜色）或要画师处理时，单纯加载模型、没有待办时不放。
 */
export function useTaggingButtonShown(): { shown: boolean; needsAction: boolean; solo: boolean } {
  const feedback = use(Context);
  const view = feedback?.view ?? null;
  const colors = feedback?.colors ?? null;
  // 收起时先把位置留着，等它缩完（TaggingActivity 的退场）再让出来。
  const shown = useLeaving(view !== null || colors !== null, "--t-island").mounted;
  const solo = useLeaving((view !== null && !view.loading) || colors !== null, "--t-island").mounted;
  return { shown, needsAction: view?.needsAction ?? false, solo };
}

const ACTIONS: Record<Exclude<TaggingAct, "settings">, () => Promise<void>> = {
  pause: taggingPause,
  resume: taggingResume,
  retry: taggingRetryFailed,
  download: taggingDownload,
};

/**
 * 主窗口唯一的后台整理反馈（#175）：自动标签，和按颜色找图用的颜色。读一份打标状态镜像，统一弹通知（一轮的结果按 `last.id` 只弹一次），
 * 记着外圈、预计用时与没有完成的图的忽略张数；各页的圆钮只读这里的视图、执行这里的动作，换页不清零。
 * `ready` 为假时（开机遮罩还没退场）结果先留着，遮罩退场后才弹，完整显示 5 秒。
 */
export function TaggingFeedbackProvider({
  children,
  ready = true,
  slot = null,
  safe,
  onOpenSettings,
  onShowUnfinished = null,
}: {
  children: ReactNode;
  ready?: boolean;
  slot?: TaggingSlot | null;
  /** 主窗口此刻的安全模式：整理颜色的进度按它读。不给时不读。 */
  safe?: boolean;
  onOpenSettings: () => void;
  onShowUnfinished?: (() => void) | null;
}) {
  // 状态文字按界面语言取：换语言时重绘。
  useTranslation();
  const toast = useToast();
  const mirror = useBackendMirror(taggingStatusMirror, TAGGING_STATUS_KEY);
  const report = useCallback(
    (e: unknown) => toast.error(i18n.t("tagging:notice.readFailed", { error: errorText(e) })),
    [toast],
  );
  useMirrorErrorReport(mirror.error, report);
  const status = mirror.value?.status ?? null;
  useTaggingNotices(status, ready);
  const ring = useRingProgress(status);
  const progress = useTaggingProgress(status);
  useWaitNotice(status, progress, ring, ready);
  const unfinished = useUnfinishedTagging(status?.state === "idle" && taggingSettled(status) ? status.failed : null);
  const view = status && taggingButtonView(status, ring, progress, unfinished.shown);
  const colors = useColorProgress(safe);
  const [nudged, setNudged] = useState(0);
  const nudge = useCallback(() => setNudged((n) => n + 1), []);
  const run = (act: TaggingAct) => {
    if (act === "settings") return onOpenSettings();
    void ACTIONS[act]().catch((e) =>
      toast.error(
        act === "download"
          ? i18n.t("tagging:notice.downloadFailed", { error: errorText(e) })
          : i18n.t("tagging:notice.actionFailed", { error: errorText(e) }),
      ),
    );
  };
  return (
    <Context
      value={{
        view,
        colors,
        nudged,
        nudge,
        slot,
        run,
        openSettings: onOpenSettings,
        showUnfinished: onShowUnfinished,
        ignoreUnfinished: unfinished.ignore,
      }}
    >
      {children}
    </Context>
  );
}

/** 打标状态变化时的右下角通知（#144、#175）：主窗口只此一处。 */
function useTaggingNotices(status: TaggingSnapshot | null, ready: boolean) {
  const toast = useToast();
  /** 本窗口内报过的“不可用”原因。 */
  const unavailable = useRef(new Set<string>());
  /** 最近报过的出错原因；重试会经过加载、打标或下载再失败，到真正打完或暂停才算过去。 */
  const failure = useRef<string | null>(null);
  /** 上一次看到的状态。 */
  const previous = useRef<TaggingSnapshot | null>(null);

  useEffect(() => {
    if (!status || previous.current === status) return;
    const before = previous.current;
    previous.current = status;
    // 下载中暂停或取消（#213）也不算下载完成。
    if (
      before?.state === "downloading" &&
      !["downloading", "failed", "needsDownload", "paused"].includes(status.state)
    ) {
      toast.show({ title: i18n.t("tagging:notice.downloaded"), tone: "success" });
    }
    // 后端出错后定时重试并反复广播：一直是同一个原因时只报一次。
    const failed = status.state === "failed" ? describeCommandError(status.reason) : null;
    if (failed !== null && failure.current !== failed) {
      failure.current = failed;
      toast.error(i18n.t("tagging:notice.failed", { reason: failed }), {
        description: i18n.t("tagging:notice.retrying"),
      });
    }
    if (status.state === "paused" || taggingSettled(status)) failure.current = null;
    const missing = status.state === "noDevice" ? describeCommandErrors(status.reasons) : null;
    if (missing !== null && !unavailable.current.has(missing)) {
      unavailable.current.add(missing);
      toast.show({ title: i18n.t("tagging:notice.unavailable", { reason: missing }), timeout: 0 });
    }
  }, [toast, status]);

  useCompletionNotice(status?.feedback?.last ?? null, ready);
}

/**
 * 没有用显卡时一张要几十秒，几十张就要等很久：数清这一轮有几张、估得出时间后说一次大概还要多久。
 * 之后又来了很多图、要等的时间比说过的翻倍时再说一次。用显卡时不说，圆钮悬停与设置里都有。
 */
function useWaitNotice(status: TaggingSnapshot | null, { eta, of }: TaggingProgress, ring: RingView, ready: boolean) {
  const toast = useToast();
  const said = useRef<SaidWait | null>(null);
  const wave = status?.feedback?.wave ?? null;
  // 估算晚一步才跟上状态：按旧的张数算出来的不说。
  const known = status?.state === "running" && status.device === "cpu" && of === status && wave !== null;
  const wait = known && !taggingTotalPending(wave, ring) ? eta : null;
  const id = wave?.id ?? null;
  const left = status?.state === "running" ? status.remaining : 0;
  useEffect(() => {
    if (!ready || id === null || wait === null || wait < LONG_WAIT_MS) return;
    const before = said.current ?? readWait();
    if (before?.wave === id && wait <= before.ms * 2) return;
    said.current = { wave: id, ms: wait };
    writeWait(said.current);
    toast.show({
      title: i18n.t("tagging:notice.wait", { time: etaText(wait) }),
      description: i18n.t("tagging:notice.waitNote", { count: left }),
      timeout: WAIT_NOTICE_MS,
    });
  }, [toast, ready, id, wait, left]);
}

/**
 * 一轮的结果只弹一次（#175）：按后端给的结果 id 去重，弹过的 id 记在这个窗口与本机存储里。
 * 第一次收到时就决定弹不弹：结算超过 5 秒的当作已有的结果不补弹；没有成功的（0 张）不弹。
 * 开机遮罩还在时先留着，退场后才弹，这时才记下弹过。
 */
function useCompletionNotice(last: TaggingCompletion | null, ready: boolean) {
  const toast = useToast();
  /** 已经决定过的结果 id（弹过、正等着弹或当作已有的）。 */
  const decided = useRef<string | null>(null);
  const waiting = useRef<TaggingCompletion | null>(null);
  useEffect(() => {
    if (last && last.id !== decided.current) {
      decided.current = last.id;
      const fresh = Date.now() - last.finishedAtMs <= FRESH_MS;
      waiting.current = fresh && last.count > 0 && readShown() !== last.id ? last : null;
    }
    const result = waiting.current;
    if (!ready || !result) return;
    waiting.current = null;
    writeShown(result.id);
    toast.show({
      title: i18n.t("tagging:notice.tagged", { count: result.count }),
      tone: result.partial ? "info" : "success",
      description: result.partial ? i18n.t("tagging:notice.partial") : undefined,
    });
  }, [last, ready, toast]);
}
