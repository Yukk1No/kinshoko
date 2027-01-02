import { useEffect, useRef, useState } from "react";
import type { FailedTagging } from "../bindings/FailedTagging";
import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import type { TaggingWave } from "../bindings/TaggingWave";
import { i18n } from "../i18n";
import { formatBytes, percentOf } from "../i18n/format";
import { useTaggingMemory } from "./useTaggingStatus";

/** 估算用的最近几张。 */
const SAMPLES = 8;
/** 打完这么多张之后才估算：开头几张含加载，不准。用 CPU 时一张要几十秒，差不了多少，打完一张就算。 */
const MIN_SAMPLES = { directMl: 3, cpu: 1 } as const;

/** 还剩几张与预计还要多久（毫秒）；`of` 是估算所按的那份状态，状态刚变、还没重算时不等于现在的状态。 */
export type TaggingProgress = { remaining: number | null; eta: number | null; of: TaggingSnapshot | null };

/** 用 CPU 时每张的用时（毫秒）：记在本机，下一轮一开始就能估算。换了模型不算数。 */
const SPEED_KEY = "kinshoko.tagging.cpuSpeed";

function readSpeed(model: string): number | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SPEED_KEY) ?? "null") as { model?: unknown; each?: unknown } | null;
    return saved?.model === model && typeof saved.each === "number" && saved.each > 0 ? saved.each : null;
  } catch {
    return null;
  }
}

function writeSpeed(model: string, each: number) {
  try {
    localStorage.setItem(SPEED_KEY, JSON.stringify({ model, each }));
  } catch {
    // 忽略失败：本机存储不可用时，下一轮等打完一张再估算。
  }
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** 这一轮里暂时没有图要打（#175）：等新图进来，或者静下来之后核对一遍全部图库。 */
export function taggingGap(status: TaggingSnapshot): "waiting" | "checking" | null {
  const wave = status.feedback?.wave;
  if (status.state !== "idle" || !wave) return null;
  return wave.inputOpen ? "waiting" : "checking";
}

/** 真正打完：空闲且没有还在进行的轮次。只有这时才知道没有完成的图有几张。 */
export const taggingSettled = (status: TaggingSnapshot | null) => status?.state === "idle" && !status.feedback?.wave;

/**
 * 剩余张数来自共享打标记忆。按最近几张的用时估算还要多久（#475）：打完几张之前没有估算，用 CPU 时先按上一次的速度。
 * 暂停、全屏让出、加载模型与轮次中间的空档（#175）都只断开计时，那段时间不算进用时；暂停时留着估算。
 * 换了一轮、打完或停住时清掉估算。
 */
export function useTaggingProgress(status: TaggingSnapshot | null): TaggingProgress {
  const { remaining } = useTaggingMemory();
  const samples = useRef<number[]>([]);
  const last = useRef<{ done: number; tagged: number; at: number } | null>(null);
  const wave = useRef<string | null>(null);
  const [{ eta, of }, setEstimate] = useState<Omit<TaggingProgress, "remaining">>({ eta: null, of: null });
  useEffect(() => {
    if (!status) return;
    const id = status.feedback?.wave?.id ?? null;
    if (id !== null && id !== wave.current) {
      samples.current = [];
      last.current = null;
    }
    if (id !== null) wave.current = id;
    // 最后一张打完后直接进入空闲，没有下一条“打标中”：在这里记下它的用时，只有一张图的一轮也能记得速度。
    if (status.state === "idle" && status.device === "cpu" && last.current && status.tagged > last.current.tagged)
      writeSpeed(status.model, mean([...samples.current, performance.now() - last.current.at]));
    if (["paused", "yieldedToFullScreen", "starting", "preparing"].includes(status.state) || taggingGap(status)) {
      last.current = null;
      if (taggingGap(status)) setEstimate({ eta: null, of: status });
      return;
    }
    if (status.state !== "running") {
      samples.current = [];
      last.current = null;
      wave.current = null;
      setEstimate({ eta: null, of: status });
      return;
    }
    const now = performance.now();
    const before = last.current;
    if (before && status.done > before.done) {
      const each = (now - before.at) / (status.done - before.done);
      samples.current = [...samples.current, each].slice(-SAMPLES);
      if (status.device === "cpu") writeSpeed(status.model, mean(samples.current));
    }
    // 张数没变的推送（如收完图）只是带来新的轮次信息：这一张还在打，起点不动。
    if (before?.done !== status.done) last.current = { done: status.done, tagged: status.tagged, at: now };
    const known = samples.current;
    const each =
      known.length >= MIN_SAMPLES[status.device]
        ? mean(known)
        : status.device === "cpu"
          ? readSpeed(status.model)
          : null;
    setEstimate({ eta: each === null ? null : each * status.remaining, of: status });
  }, [status]);
  return { remaining, eta, of };
}

/** 外圈：弧（0 到 1，没有为 null）；`pending` 时现在的比例未知：已画的弧留着、慢慢明暗，没有弧时整圈明暗。 */
export type RingView = { arc: number | null; pending: boolean };

/** 收图、收完重数或已核准的比例回退时，设置与圆钮都只报本轮完成数。 */
export function taggingTotalPending(wave: TaggingWave, ring?: RingView): boolean {
  return wave.inputOpen || wave.progress === null || ring?.pending === true;
}

/**
 * 外圈记得的：这一轮（按轮次 id）画到哪、那段弧是不是按收完图的总数画的（`final`，只有它不许后退），
 * 和最近一次显示的弧（暂停时停在那里）。
 */
export type RingMemory = { wave: string | null; arc: number | null; final: boolean; held: number | null };
export const emptyRing: RingMemory = { wave: null, arc: null, final: false, held: null };

/**
 * 外圈下一步画什么（#372、#175）。下载看字节；打标优先用后端这一轮的比例。
 * 还在收图时按目前已知的总数画，新图进来弧跟着变短，不停在“2 张打完 1 张”的一半上；收完重新数过后只前进
 * 不后退：分母又变大时留着已画的弧、改成不定态，比例追上了再往前走。
 * 中间的空档与核对时不画满。暂停与全屏让出时停在原处；真正打完时清掉。
 */
export function ringStep(before: RingMemory, status: TaggingSnapshot): { memory: RingMemory; ring: RingView } {
  const wave = status.feedback?.wave ?? null;
  // 收图一开始，之前的总数就不再是最终的；暂停、出错时收的图也算，所以先于各状态处理。
  const memory = wave?.inputOpen ? { ...before, final: false } : before;
  const same = wave !== null && memory.wave === wave.id;
  const kept = same ? memory.arc : null;
  const locked = same && memory.final;
  const hold = (arc: number | null, pending: boolean, final = locked) => ({
    memory: { wave: wave?.id ?? memory.wave, arc: wave ? arc : memory.arc, final, held: arc },
    ring: { arc, pending },
  });
  switch (status.state) {
    case "downloading": {
      const arc = status.total > 0 ? status.downloaded / status.total : 0;
      return { memory: { ...memory, held: arc }, ring: { arc, pending: false } };
    }
    case "running": {
      if (!wave) return hold(status.done / Math.max(1, status.done + status.remaining), false);
      const live = wave.progress;
      if (live === null || (locked && kept !== null && live < kept)) return hold(kept, true);
      return hold(live, false, !wave.inputOpen);
    }
    case "idle":
      return wave ? hold(kept, true) : { memory: emptyRing, ring: { arc: null, pending: false } };
    case "paused":
    case "yieldedToFullScreen":
      return { memory, ring: { arc: memory.held, pending: false } };
    case "starting":
    case "preparing":
      // 同一轮中途有新图、重新加载模型时（轮次不变）留着已画的弧；没有轮次时是开机加载，从空环起。
      return wave ? hold(kept, true) : { memory: { ...memory, held: null }, ring: { arc: null, pending: true } };
    default:
      return { memory: { ...memory, held: null }, ring: { arc: null, pending: false } };
  }
}

/** 外圈的状态放在主窗口唯一的打标反馈里（TaggingFeedbackProvider），换页不清零。 */
export function useRingProgress(status: TaggingSnapshot | null): RingView {
  const [state, setState] = useState<{ status: TaggingSnapshot | null; memory: RingMemory; ring: RingView }>({
    status: null,
    memory: emptyRing,
    ring: { arc: null, pending: false },
  });
  if (status !== state.status) {
    const next = status ? ringStep(state.memory, status) : { memory: state.memory, ring: state.ring };
    setState({ status, ...next });
    return next.ring;
  }
  return state.ring;
}

const IGNORED_KEY = "kinshoko.tagging.ignoredUnfinished";

function readIgnored(): number {
  try {
    const value = Number(localStorage.getItem(IGNORED_KEY));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

function writeIgnored(count: number) {
  try {
    localStorage.setItem(IGNORED_KEY, String(count));
  } catch {
    // 忽略失败：本机存储不可用时只是记不住，下次启动再显示。
  }
}

/**
 * 没有完成的图要不要在右下角常驻（#475）：画师“忽略”时记下当时的张数（存在本机），之后张数超过它才再显示。
 * 重试打上了、张数变少时跟着调低，之后新出现的又能显示。`failed` 只在真正打完时（`taggingSettled`）知道，其余时候为 null。
 */
export function useUnfinishedTagging(failed: FailedTagging | null) {
  const [ignored, setIgnored] = useState(readIgnored);
  const total = failed ? failed.unreadable + failed.crashed : null;
  useEffect(() => {
    if (total !== null && total < ignored) {
      setIgnored(total);
      writeIgnored(total);
    }
  }, [total, ignored]);
  return {
    shown: total !== null && total > ignored,
    ignore: () => {
      if (total === null) return;
      setIgnored(total);
      writeIgnored(total);
    },
  };
}

/** 点击圆钮做什么（#475、#175）：打标中暂停、空档与停住的状态打开设置、暂停时继续、有图没有完成时重试、需要下载时下载。 */
export type TaggingAct = "pause" | "resume" | "retry" | "download" | "settings";

/** 圆钮该怎么画：无障碍名称与悬停标签的两段、点击的动作、外圈、图标。 */
export type TaggingButtonView = {
  status: TaggingSnapshot;
  /** 悬停标签的两段：第二段颜色浅一些，可以没有。 */
  label: [string, string | null];
  /** 两段连成的一句，写进无障碍名称。 */
  text: string;
  /** 大概还要多久；没有估算、或剩多少张还没数清时为 null。 */
  eta: string | null;
  act: TaggingAct;
  /** 悬停时图标变成动作的样子；停住的状态点开设置，不变形。 */
  morph: boolean;
  activity: "busy" | "paused" | "stopped" | "unfinished";
  ring: RingView;
  /** 要画师处理（需要下载、出错、不可用、有图没有完成）：多选收起时不能缩成小圆点。 */
  needsAction: boolean;
  /** 只是在加载、校验模型，还没有这一轮：空页上不单独放圆钮。 */
  loading: boolean;
  /** 有图没有完成，右键可以查看与忽略。 */
  unfinished: boolean;
};

/** 预计用时的说法：不到一分钟、几分钟或几小时。 */
export function etaText(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes <= 1) return i18n.t("tagging:activity.etaUnderMinute");
  if (minutes < 60) return i18n.t("tagging:activity.etaMinutes", { count: minutes });
  return i18n.t("tagging:activity.etaHours", { count: Math.round(minutes / 60) });
}

/** 打标中与暂停时大概还要多久；还在收图或比例未知时不写。 */
function knownEta({ state, feedback }: TaggingSnapshot, { eta }: TaggingProgress, ring: RingView): string | null {
  if (eta === null || (state !== "running" && state !== "paused")) return null;
  return feedback?.wave && taggingTotalPending(feedback.wave, ring) ? null : etaText(eta);
}

/** 没有完成的图分哪几类：“2 张无法读取，1 张出错”，没有的一类不写。 */
function failureKinds(failed: FailedTagging): string {
  return [
    failed.unreadable > 0 && i18n.t("tagging:activity.unreadable", { count: failed.unreadable }),
    failed.crashed > 0 && i18n.t("tagging:activity.crashed", { count: failed.crashed }),
  ]
    .filter(Boolean)
    .join(i18n.t("tagging:activity.separator"));
}

/** 悬停标签；不显示圆钮的状态为 null。还在收图或比例未知时不写剩余与用时，只写这一轮已完成几张。 */
function activityLabel(
  status: TaggingSnapshot,
  progress: TaggingProgress,
  ring: RingView,
  unfinished: boolean,
): [string, string | null] | null {
  const wave = status.feedback?.wave ?? null;
  const done = wave && i18n.t("tagging:activity.tagged", { count: wave.tagged });
  const gap = taggingGap(status);
  if (gap && done) return [i18n.t(`tagging:activity.${gap}`), done];
  const eta = knownEta(status, progress, ring);
  switch (status.state) {
    case "downloading":
      return [i18n.t("tagging:activity.downloading", { percent: percentOf(status.downloaded, status.total) }), null];
    case "starting":
      return [i18n.t("tagging:activity.starting"), null];
    case "preparing":
      return [i18n.t("tagging:activity.preparing"), null];
    case "running":
      if (wave && taggingTotalPending(wave, ring)) return [i18n.t("tagging:activity.working"), done];
      return [i18n.t("tagging:activity.remaining", { count: status.remaining }), eta];
    case "paused":
      if (wave && taggingTotalPending(wave, ring)) return [i18n.t("tagging:activity.paused"), done];
      return progress.remaining === null
        ? [i18n.t("tagging:activity.paused"), null]
        : [i18n.t("tagging:activity.pausedRemaining", { count: progress.remaining }), eta];
    case "yieldedToFullScreen":
      return [i18n.t("tagging:activity.yieldedToFullScreen"), null];
    // 停住、要画师处理的状态也留一个静止的图标：关掉通知后仍有地方找回（右键进设置 › 自动标签）。
    // 需要下载（#609）：不弹通知，图标本身就是下载按钮，悬停写大小，点一下开始或继续下载。
    case "needsDownload":
      return [
        i18n.t("tagging:activity.needsDownload", { size: formatBytes(status.size) }),
        status.downloaded > 0
          ? i18n.t("tagging:activity.clickResume", { percent: percentOf(status.downloaded, status.size) })
          : i18n.t("tagging:activity.clickDownload"),
      ];
    case "failed":
      return [i18n.t("tagging:activity.failed"), null];
    case "noDevice":
      return [i18n.t("tagging:activity.noDevice"), null];
    // 有图没有完成（#475）：常驻到画师忽略。
    case "idle":
      return unfinished
        ? [
            i18n.t("tagging:activity.unfinished", { count: status.failed.unreadable + status.failed.crashed }),
            failureKinds(status.failed),
          ]
        : null;
  }
}

function actOf(status: TaggingSnapshot): TaggingAct {
  if (taggingGap(status)) return "settings";
  switch (status.state) {
    case "downloading":
    case "starting":
    case "preparing":
    case "running":
    case "yieldedToFullScreen":
      return "pause";
    case "paused":
      return "resume";
    case "idle":
      return "retry";
    case "needsDownload":
      return "download";
    default:
      return "settings";
  }
}

/** 圆钮的样子（#144、#372、#475、#175）；不显示圆钮时为 null。 */
export function taggingButtonView(
  status: TaggingSnapshot,
  ring: RingView,
  progress: TaggingProgress,
  unfinished: boolean,
): TaggingButtonView | null {
  const label = activityLabel(status, progress, ring, unfinished);
  if (!label) return null;
  const text = label[1] ? i18n.t("tagging:activity.parts", { first: label[0], second: label[1] }) : label[0];
  const act = actOf(status);
  const stopped = ["needsDownload", "failed", "noDevice"].includes(status.state);
  const settled = status.state === "idle" && !taggingGap(status);
  return {
    status,
    label,
    text,
    eta: knownEta(status, progress, ring),
    act,
    morph: act !== "settings" || taggingGap(status) !== null,
    activity: settled
      ? "unfinished"
      : stopped
        ? "stopped"
        : status.state === "paused" || status.state === "yieldedToFullScreen"
          ? "paused"
          : "busy",
    ring,
    needsAction: stopped || settled,
    loading: (status.state === "starting" || status.state === "preparing") && !status.feedback?.wave,
    unfinished: settled && unfinished,
  };
}

/** 和整理颜色并排写时的一小句：前面已经写着“自动标签”，这里只写到哪了。 */
export function taggingBrief({ status, ring }: TaggingButtonView): string {
  const wave = status.feedback?.wave ?? null;
  const gap = taggingGap(status);
  if (gap) return i18n.t(`tagging:brief.${gap}`);
  switch (status.state) {
    case "running":
      return wave && taggingTotalPending(wave, ring)
        ? i18n.t("tagging:activity.tagged", { count: wave.tagged })
        : i18n.t("tagging:brief.left", { count: status.remaining });
    case "downloading":
      return i18n.t("tagging:brief.downloading", { percent: percentOf(status.downloaded, status.total) });
    case "starting":
    case "preparing":
      return i18n.t("tagging:brief.loading");
    case "paused":
    case "yieldedToFullScreen":
      return i18n.t("tagging:activity.paused");
    case "needsDownload":
      return i18n.t("tagging:brief.needsDownload");
    case "failed":
      return i18n.t("tagging:brief.failed");
    case "noDevice":
      return i18n.t("tagging:brief.noDevice");
    case "idle":
      return i18n.t("tagging:activity.unfinished", { count: status.failed.unreadable + status.failed.crashed });
  }
}
