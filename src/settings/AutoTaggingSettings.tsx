import { useEffect, useRef, useState, type ReactNode } from "react";
import { Cpu, Package, Sparkles, Tags } from "kubai-icons-react/line";
import type { Device } from "../bindings/Device";
import type { HardwareOption } from "../bindings/HardwareOption";
import type { ModelChoice } from "../bindings/ModelChoice";
import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import type { TaggingStatus } from "../bindings/TaggingStatus";
import { SettingsGroup, SettingsRow } from "../ui/SettingsList";
import { RetryNotice } from "../ui/RetryNotice";
import { WarnIcon } from "../ui/WarnIcon";
import {
  importModelPackage,
  pickModelPackage,
  taggingCancelDownload,
  taggingDownload,
  taggingPause,
  taggingResume,
  taggingRetryFailed,
  taggingSetDevice,
} from "../ipc";
import { useTaggingFeedback } from "../tagging/TaggingFeedbackProvider";
import { taggingTotalPending } from "../tagging/useTaggingProgress";
import { forgetTaggingDevice, useTaggingMemory, useTaggingStatus } from "../tagging/useTaggingStatus";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { TAGGING_STATUS_KEY, taggingStatusMirror } from "../state/tagging";
import { TAGGING_MODELS_KEY, taggingModelsMirror } from "../state/settings";
import { describeCommandError, describeCommandErrors, errorText } from "../ipc/commandError";
import { Select } from "../ui/Select";
import { i18n } from "../i18n/instance";
import { formatBytes, percentOf } from "../i18n/format";
import { useTranslation } from "react-i18next";
import { useToast } from "../ui/Toast";

const t = i18n.getFixedT(null, "tagging", "settings");
const deviceName = (device: Device) => i18n.t(`tagging:device.${device}`);

/** 一个硬件档：名称 · 显存或内存需求 · 是否已下载。不写精度（FP16/FP32 随档位定，画师不用管）。 */
function describe(option: HardwareOption): string {
  const need =
    option.device === "directMl"
      ? t("vram", { size: formatBytes(option.vramNeed) })
      : option.ramNeed > 0
        ? t("ram", { size: formatBytes(option.ramNeed) })
        : "";
  return t("option", {
    device: deviceName(option.device),
    need,
    state: option.downloaded ? t("downloaded") : t("needsDownload", { size: formatBytes(option.size) }),
  });
}

/** 选“自动”时，说明实际在用的档。 */
function automatic(status: TaggingStatus | null, device: ReturnType<typeof useTaggingMemory>["device"]): string {
  if (device) {
    return device.device === "directMl"
      ? device.gpu
        ? t("autoGpuNamed", { gpu: device.gpu })
        : t("autoGpu")
      : t("autoCpu");
  }
  if (status?.state === "needsDownload" && status.fallback !== null) return t("autoFallback");
  return t("autoDefault");
}

/**
 * 设置 › 自动标签（#143）：打标状态（暂停、继续、下载），Tagger 模型（只读），硬件加速（自动／显卡／CPU），
 * 没有网络时导入模型包。状态是所有资料库合计（#414），与图片墙右下角的图标同一套处理。
 * 换硬件档后已经打过标的图不重打。
 */
export function AutoTaggingSettings({
  hasLibrary,
  onShowUnfinished,
}: {
  hasLibrary: boolean;
  /** 关掉设置回到图片墙，筛出没有完成自动标签的图（#475）。 */
  onShowUnfinished?: () => void;
}) {
  // 随界面语言重新渲染（文案经 `t` 取，不在组件里订阅）。
  useTranslation("tagging");
  const status = useTaggingStatus();
  const memory = useTaggingMemory();
  const models = useBackendMirror(taggingModelsMirror, TAGGING_MODELS_KEY);
  const choice = models.value;
  const phase = status?.state ?? null;
  const seenPhase = useRef(phase);
  // 状态阶段变化才重读模型清单；第一份还没回时先等它完成，模型区不用收起又展开。
  useEffect(() => {
    if (seenPhase.current === phase || models.refreshing) return;
    seenPhase.current = phase;
    taggingModelsMirror.invalidate(TAGGING_MODELS_KEY);
  }, [phase, models.refreshing]);
  const toast = useToast();
  const [readError, setReadError] = useState<string | null>(null);
  useMirrorErrorReport(models.error, (reason) => setReadError(errorText(reason)));
  const [busy, setBusy] = useState<"device" | "picking" | "importing" | null>(null);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [packageError, setPackageError] = useState<string | null>(null);

  // 两种写入都会返回整份模型设置，不能并发覆盖。各行只清除自己的错误。
  async function run(target: "device" | "package", change: () => Promise<ModelChoice | null>) {
    if (busy) return;
    setBusy(target === "device" ? "device" : "picking");
    const setError = target === "device" ? setDeviceError : setPackageError;
    setError(null);
    try {
      const next = await change();
      if (!next) return;
      taggingModelsMirror.accept(TAGGING_MODELS_KEY, next);
      if (target === "package") toast.show({ title: t("packageImported"), tone: "success" });
      // 只清除换档前的设备。新会话的状态可能比保存回执先到。
      else if (taggingStatusMirror.snapshot(TAGGING_STATUS_KEY).value?.memory.device === memory.device)
        forgetTaggingDevice();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(null);
    }
  }

  async function importPackage() {
    const path = await pickModelPackage();
    if (!path) return null;
    setBusy("importing");
    return importModelPackage(path);
  }

  const failure = (message: string | null) =>
    message && (
      <p className="k-error-text is-boxed" role="alert">
        {message}
      </p>
    );
  const selected = choice?.options.find((o) => o.device === choice.selected);
  return (
    <>
      <SettingsGroup label={t("group")}>
        <TaggingStatusRow hasLibrary={hasLibrary} status={status} onShowUnfinished={onShowUnfinished} />
      </SettingsGroup>
      {(choice || models.error !== null) && (
        <SettingsGroup label={t("modelGroup")}>
          <SettingsRow
            label={t("model")}
            icon={<Tags size={16} strokeWidth={1.75} trigger="none" />}
            title={t("model")}
            hint={t("modelHint")}
            below={
              models.error !== null &&
              readError && (
                <RetryNotice
                  variant="inline"
                  reason={t("modelReadFailed", { error: readError })}
                  label={t("retry")}
                  busy={models.refreshing || busy !== null}
                  onRetry={() => taggingModelsMirror.invalidate(TAGGING_MODELS_KEY)}
                />
              )
            }
          >
            {choice && <span className="k-set-muted">{choice.model}</span>}
          </SettingsRow>
          <SettingsRow
            label={t("hardware")}
            icon={<Cpu size={16} strokeWidth={1.75} trigger="none" />}
            title={t("hardware")}
            meta={choice ? (selected ? describe(selected) : automatic(status, memory.device)) : undefined}
            below={failure(deviceError)}
          >
            {choice && (
              <Select
                disabled={busy !== null}
                label={t("hardware")}
                value={choice.selected ?? "auto"}
                onChange={(value) => {
                  void run("device", () => taggingSetDevice(value === "auto" ? null : (value as Device)));
                }}
                options={[
                  { value: "auto", label: t("auto") },
                  ...choice.options.map((o) => ({ value: o.device, label: describe(o) })),
                ]}
                fit
              />
            )}
          </SettingsRow>
          <SettingsRow
            label={t("package")}
            icon={<Package size={16} strokeWidth={1.75} trigger="none" />}
            title={t("package")}
            hint={t("packageHint")}
            meta={busy === "importing" ? t("importing") : undefined}
            below={failure(packageError)}
          >
            <button
              type="button"
              className="k-btn is-sm"
              disabled={busy !== null}
              onClick={() => void run("package", importPackage)}
            >
              <span className="k-label">{t("importPackage")}</span>
            </button>
          </SettingsRow>
        </SettingsGroup>
      )}
    </>
  );
}

/** 打标状态一行：状态文字与对应的操作（暂停、继续、下载、取消下载、查看与重试没有完成的图）；下载时行下方显示进度条。 */
function TaggingStatusRow({
  hasLibrary,
  status,
  onShowUnfinished,
}: {
  hasLibrary: boolean;
  status: TaggingSnapshot | null;
  onShowUnfinished?: () => void;
}) {
  const toast = useToast();
  const { remaining } = useTaggingMemory();
  const view = useTaggingFeedback()?.view;
  const ring = view?.ring;
  const withEta = (text: string) => (view?.eta ? t("withEta", { text, eta: view.eta }) : text);
  const row = (desc: ReactNode, action?: ReactNode, below?: ReactNode) => (
    <SettingsRow
      label={t("status")}
      className="is-tagging-status"
      icon={<Sparkles size={16} strokeWidth={1.75} trigger="none" />}
      title={t("status")}
      meta={desc}
      below={below}
    >
      {action}
    </SettingsRow>
  );
  // 打标属于本设备，打开的图库读不到时其他图库也照常打：状态与操作照常显示，只有空闲时写还没有图库。
  if (!status) return row(hasLibrary ? t("loading") : t("noLibrary"));
  const wave = status.feedback?.wave ?? null;
  const pending = wave && taggingTotalPending(wave, ring);
  if (!hasLibrary && status.state === "idle" && !wave) return row(t("noLibrary"));
  const act = (f: () => Promise<void>) => () =>
    void f().catch((e) => toast.error(i18n.t("tagging:notice.actionFailed", { error: errorText(e) })));
  const button = (name: string, f: () => Promise<void>, primary = false, warn = false) => (
    <button
      type="button"
      className={`k-btn is-sm${primary ? "" : " is-quiet"}${warn ? " is-warn" : ""}`}
      onClick={act(f)}
    >
      <span className="k-label">{name}</span>
    </button>
  );
  const pause = button(t("pause"), taggingPause);
  // 这一轮中间暂时没有图要打（#175）：等新图或核对全部图库，还没结束，不写已全部完成；可以暂停。
  if (status.state === "idle" && wave)
    return row(t(wave.inputOpen ? "waiting" : "checking", { count: wave.tagged }), pause);

  switch (status.state) {
    // 加载模型可能要几分钟，子进程已在占用显存：加载与校验阶段同样可以暂停（#77 UI-C）。
    case "starting":
    case "preparing":
      return row(t("loadingModel"), pause);
    // 有这一轮时（#175）与圆钮一样写这一轮已完成几张；还在收图、总量未知时不写剩余。
    case "running":
      return row(
        pending
          ? t("working", { count: wave.tagged, device: deviceName(status.device) })
          : withEta(
              t("running", {
                count: wave?.tagged ?? status.tagged,
                remaining: status.remaining,
                device: deviceName(status.device),
              }),
            ),
        pause,
      );
    case "paused":
      return row(
        pending
          ? t("pausedTagged", { count: wave.tagged })
          : remaining === null
            ? t("paused")
            : withEta(t("pausedRemaining", { count: remaining })),
        button(t("resume"), taggingResume),
      );
    // 有全屏程序（游戏）或演示模式时自动让出显卡（#212），不是卡住或出错。系统的通知状态报告不了
    // Windows 设置里的“请勿打扰”开关，所以不提它。
    case "yieldedToFullScreen":
      return row(t("yielded"), pause);
    // 有资料库暂时打不开、数不出未打标的张数（#414），或有图没有完成（#475）时，不报已全部打完。
    case "idle": {
      const unfinished = status.failed.unreadable + status.failed.crashed;
      const parts = [
        status.unknown > 0 && t("unknown", { count: status.unknown }),
        unfinished > 0 && t("unfinished", { count: unfinished }),
      ].filter(Boolean);
      if (parts.length === 0) return row(t("idle"));
      return row(
        unfinished > 0 ? (
          <span className="k-list-desc is-warn">
            <WarnIcon size={13} />
            {parts.join(t("separator"))}
          </span>
        ) : (
          parts.join(t("separator"))
        ),
        unfinished > 0 && (
          <>
            {onShowUnfinished && (
              <button type="button" className="k-btn is-sm is-quiet" onClick={onShowUnfinished}>
                <span className="k-label">{t("show")}</span>
              </button>
            )}
            {button(t("retry"), taggingRetryFailed, false, true)}
          </>
        ),
      );
    }
    case "needsDownload": {
      const need =
        status.fallback === null
          ? t("needsModel", { size: formatBytes(status.size) })
          : t("fallback", { reason: describeCommandErrors(status.fallback), size: formatBytes(status.size) });
      const label =
        status.downloaded > 0
          ? t("resumeDownload", { percent: percentOf(status.downloaded, status.size) })
          : t("download");
      return row(need, button(label, taggingDownload, true));
    }
    case "downloading": {
      const done = percentOf(status.downloaded, status.total);
      // 暂停与取消都保留已下的部分，之后从断点续传（#213）。
      return row(
        t("downloading", { percent: done, done: formatBytes(status.downloaded), total: formatBytes(status.total) }),
        <>
          {pause}
          {button(t("cancelDownload"), taggingCancelDownload)}
        </>,
        <progress className="k-task-progress" max={100} value={done} aria-label={t("progress")} aria-valuenow={done} />,
      );
    }
    case "noDevice":
      return row(t("unavailable", { reason: describeCommandErrors(status.reasons) }));
    case "failed":
      return row(t("failed", { reason: describeCommandError(status.reason) }));
  }
}
