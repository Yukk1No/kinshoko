import { commands } from "./bindings/commands";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { UpdateChannel } from "./bindings/UpdateChannel";
import type { UpdateProgress } from "./bindings/UpdateProgress";
import type { UpdateStatus } from "./bindings/UpdateStatus";
import { CircleCheck, Download, Flask, Info, RotateCw } from "kubai-icons-react/line";
import { SegmentedControl } from "./ui/SegmentedControl";
import { NOTICE_ORDER, useToast, type ToastOptions } from "./ui/Toast";
import { SettingsGroup, SettingsRow, StatusPill } from "./ui/SettingsList";
import { installUpdate } from "./ipc";
import { CommandFailure, describeCommandError, errorText, isErrorCode } from "./ipc/commandError";
import { useBackendMirror } from "./ipc/useBackendMirror";
import {
  onUpdateChannelChanged,
  UPDATE_PROGRESS_KEY,
  UPDATE_STATUS_KEY,
  updateProgressMirror,
  updateStatusMirror,
} from "./state/update";
import { i18n } from "./i18n";
import { formatBytes } from "./i18n/format";
import { logFailure } from "./runLog";

function acceptUpdateStatus(status: UpdateStatus) {
  updateStatusMirror.accept(UPDATE_STATUS_KEY, status);
}

function useUpdateStatus() {
  return useBackendMirror(updateStatusMirror, UPDATE_STATUS_KEY);
}

function useUpdateProgress(enabled: boolean) {
  return useBackendMirror(updateProgressMirror, UPDATE_PROGRESS_KEY, enabled).value?.current ?? null;
}

/**
 * 安装界面上写着的版本。后端此刻能装的已不是它时会拒绝：手里的状态已经作废，先撤掉再重读。
 * 重读失败或一直不返回时也不能留着旧状态，否则通知和设置页还会让画师安装这个版本。
 * 拒绝的回复可能比之后的检查结果更晚到：手里已换成较新的状态时不动它。
 */
async function installShown(version: string) {
  const current = () => updateStatusMirror.snapshot(UPDATE_STATUS_KEY).value;
  const shown = current();
  try {
    await installUpdate(version);
  } catch (reason) {
    if (isErrorCode(reason, "updateNotPending") && current() === shown && offers(shown, version)) {
      acceptUpdateStatus({ state: "unchecked" });
      updateStatusMirror.invalidate(UPDATE_STATUS_KEY);
    }
    throw reason;
  }
}

type InstallFailure = {
  version: string;
  reason: unknown;
  /** 后端拒绝：能装的已不是这个版本。不能重试；拒绝时状态已撤掉，之后又有能装的版本就过期。 */
  outdated: boolean;
};

const installFailure = (version: string, reason: unknown): InstallFailure => ({
  version,
  reason,
  outdated: isErrorCode(reason, "updateNotPending"),
});

const offers = (status: UpdateStatus | null, version: string | null) =>
  status?.state === "available" && status.version === version;

/** 下载进度的文字，例如“正在下载 3.2 MB／12 MB”。 */
function progressText(p: UpdateProgress | null): string {
  if (p === null) return i18n.t("update:progress.starting");
  return p.total === null
    ? i18n.t("update:progress.downloaded", { downloaded: formatBytes(p.downloaded) })
    : i18n.t("update:progress.downloadedOfTotal", {
        downloaded: formatBytes(p.downloaded),
        total: formatBytes(p.total),
      });
}

const installingNotice = (version: string, progress: UpdateProgress | null) => () => ({
  title: i18n.t("update:notice.installing", { version }),
  description: progressText(progress),
  // 服务器没说有多大时只写已下载多少，不画走不到头的条。
  progress:
    progress?.total === null
      ? undefined
      : {
          label: i18n.t("update:notice.installing", { version }),
          value: progress?.downloaded ?? 0,
          max: progress?.total ?? 1,
        },
  timeout: 0,
});

/** 安装：下载期间显示进度；成功时 Kinshoko 退出，由安装程序装好后重新启动。 */
function useInstall() {
  /** 安装时记版本号，失败后记原因；通知关闭、重试或收起时清掉旧失败。 */
  const [attempt, setAttempt] = useState<string | InstallFailure | null>(null);
  const installingVersion = typeof attempt === "string" ? attempt : null;
  const failure = typeof attempt === "string" ? null : attempt;
  const progress = useUpdateProgress(installingVersion !== null);
  const reset = useCallback(() => setAttempt(null), []);
  const install = useCallback(async (version: string, current: () => boolean = () => true) => {
    setAttempt(version);
    // 成功时 Kinshoko 退出，由安装程序装好后重新启动；只有失败会回到这里。
    try {
      await installShown(version);
    } catch (reason) {
      if (current()) setAttempt(installFailure(version, reason));
    }
  }, []);
  return { installingVersion, progress, failure, install, reset };
}

/**
 * 设置 › 更新：当前版本与状态、更新通道、检查更新、有新版本时安装。
 * 手动更新构建说明安装包步骤；自动更新构建缺少条件时说明原因，这两种情况不显示更新通道。
 * 换通道（#204）由设置页保存；保存成功后按新通道重新检查。
 */
export function UpdateSection({
  version = null,
  channel,
  onChannel,
}: {
  version?: string | null;
  channel?: UpdateChannel;
  /** 保存更新通道；返回是否成功（失败原因由设置页显示）。 */
  onChannel?: (channel: UpdateChannel) => Promise<boolean>;
}) {
  const { t } = useTranslation("update");
  const { value: status } = useUpdateStatus();
  const [checking, setChecking] = useState(false);
  const [steps, setSteps] = useState(false);
  const { installingVersion, progress, failure, install } = useInstall();
  const installing = installingVersion !== null;
  const expired = failure?.outdated && status?.state === "available";
  const error =
    failure === null || expired
      ? null
      : failure.outdated || offers(status, failure.version)
        ? errorText(failure.reason)
        : `${failure.version} ${errorText(failure.reason)}`;

  if (status === null) return null;

  const check = async () => {
    setChecking(true);
    try {
      acceptUpdateStatus(await commands.updater.checkUpdate());
    } catch (reason) {
      acceptUpdateStatus({
        state: "failed",
        message: reason instanceof CommandFailure ? reason.error : { code: "system", detail: errorText(reason) },
      });
    } finally {
      setChecking(false);
    }
  };

  const changeChannel = async (next: UpdateChannel) => {
    if (!onChannel || !(await onChannel(next))) return;
    // 保存成功就说明后端已作废旧通道的结果。不等后端通知：通知没收到时，旧的安装按钮也要立即撤掉。
    acceptUpdateStatus({ state: "unchecked" });
    await check();
  };

  const pill =
    status.state === "upToDate" ? (
      <StatusPill tone="ok" icon={<CircleCheck size={12} strokeWidth={2} trigger="none" aria-hidden="true" />}>
        {t("upToDate")}
      </StatusPill>
    ) : status.state === "available" ? (
      <StatusPill tone="accent">{t("available")}</StatusPill>
    ) : status.state === "failed" ? (
      <StatusPill tone="warn">{t("checkFailed")}</StatusPill>
    ) : null;
  return (
    <SettingsGroup label={t("group")}>
      <SettingsRow
        icon={<Info size={16} strokeWidth={1.75} trigger="none" />}
        title={t("currentVersion")}
        meta={version ?? "Kinshoko"}
      >
        {pill}
      </SettingsRow>
      {status.state === "manual" ? (
        <SettingsRow
          icon={<Download size={16} strokeWidth={1.75} trigger="none" />}
          title={t("manual.title")}
          hint={t("manual.hint")}
          below={
            steps && (
              <div className="k-description is-spaced">
                <p>{describeCommandError(status.message)}</p>
                <p>{t("manual.steps")}</p>
              </div>
            )
          }
        >
          <button type="button" className="k-btn is-sm" aria-expanded={steps} onClick={() => setSteps(!steps)}>
            <span className="k-label">{steps ? t("manual.hideSteps") : t("manual.showSteps")}</span>
          </button>
        </SettingsRow>
      ) : status.state === "disabled" ? (
        <SettingsRow
          icon={<Download size={16} strokeWidth={1.75} trigger="none" />}
          title={t("automatic.title")}
          meta={t("automatic.disabled")}
          below={<p className="k-description is-spaced">{describeCommandError(status.message)}</p>}
        />
      ) : (
        <>
          {channel !== undefined && onChannel && (
            <SettingsRow
              icon={<Flask size={16} strokeWidth={1.75} trigger="none" />}
              title={t("channel.title")}
              hint={channel === "beta" ? t("channel.betaHint") : t("channel.stableHint")}
            >
              <SegmentedControl<UpdateChannel>
                label={t("channel.title")}
                value={channel}
                onChange={(next) => void changeChannel(next)}
                options={[
                  { value: "stable", label: t("channel.stable") },
                  { value: "beta", label: t("channel.beta") },
                ]}
              />
            </SettingsRow>
          )}
          {installingVersion !== null && !offers(status, installingVersion) && (
            <SettingsRow
              icon={<Download size={16} strokeWidth={1.75} trigger="none" />}
              title={t("notice.installing", { version: installingVersion })}
              meta={progressText(progress)}
            />
          )}
          {status.state === "available" && (
            <SettingsRow
              icon={<Download size={16} strokeWidth={1.75} trigger="none" />}
              title={t("install.title", { version: status.version })}
              meta={installingVersion === status.version ? progressText(progress) : undefined}
              below={status.notes && <p className="k-description is-spaced update-notes">{status.notes}</p>}
            >
              {!installing && (
                <button type="button" className="k-btn is-sm is-primary" onClick={() => void install(status.version)}>
                  <span className="k-label">{t("install.action")}</span>
                </button>
              )}
            </SettingsRow>
          )}
          <SettingsRow
            icon={<RotateCw size={16} strokeWidth={1.75} trigger="none" />}
            title={t("check.title")}
            below={
              (status.state === "failed" || error !== null) && (
                <>
                  {status.state === "failed" && (
                    <p className="k-error-text is-boxed" role="alert">
                      {describeCommandError(status.message)}
                    </p>
                  )}
                  {error !== null && (
                    <p className="k-error-text is-boxed" role="alert">
                      {error}
                    </p>
                  )}
                </>
              )
            }
          >
            <button
              type="button"
              className="k-btn is-sm"
              disabled={checking || installing}
              onClick={() => void check()}
            >
              <span className="k-label">{t("check.action")}</span>
            </button>
          </SettingsRow>
        </>
      )}
    </SettingsGroup>
  );
}

/**
 * 主窗口右下角的更新通知。每次运行第一次显示主窗口时检查一次；有新版本时通知，
 * 画师可以安装或关掉（本次运行不再通知）。安装时通知里显示下载进度；失败时说明原因，留到画师关掉，
 * 后端仍能装这个版本时可以重试。换了更新通道，或能装的已不是通知里的版本，就收起。
 */
export function UpdateNotice() {
  const toast = useToast();
  const { value: status, error: statusError } = useUpdateStatus();
  const { installingVersion, progress, failure, install: start, reset } = useInstall();
  /** 正在显示的更新通知；画师关掉或换通道收起后为 null。 */
  const shown = useRef<string | null>(null);
  /** 通知现在的内容，按当前界面语言生成；换语言时重新生成（#354）。 */
  const content = useRef<(() => Omit<ToastOptions, "onClose">) | null>(null);
  /** 本次运行已经通知过的版本；关掉后不再为同一个版本打扰。 */
  const announced = useRef<string | null>(null);
  const automaticCheck = useRef(false);
  /** 换通道时手里的状态：旧通道查到的，重读回来之前（或读不回来时）不能拿它通知。 */
  const expired = useRef<UpdateStatus | null>(null);

  const present = useCallback(
    (id: string, next: () => Omit<ToastOptions, "onClose">) => {
      if (shown.current !== id) return;
      content.current = next;
      toast.update(id, next());
    },
    [toast],
  );
  const close = useCallback(() => {
    const id = shown.current;
    shown.current = null;
    content.current = null;
    if (id !== null) toast.close(id);
  }, [toast]);

  const install = useCallback(
    (id: string, version: string) => {
      present(id, installingNotice(version, null));
      void start(version, () => shown.current === id);
    },
    [present, start],
  );

  // 自动检查不是画师点的，失败不打扰；设置 › 更新里点检查会显示原因。记一条供排查。
  useEffect(() => {
    if (statusError) logFailure("automatic update check", statusError);
  }, [statusError]);

  // 第一次读到“还没检查过”时自动检查一次；检查完成后的完整状态写回共享镜像。
  useEffect(() => {
    if (automaticCheck.current || status?.state !== "unchecked") return;
    automaticCheck.current = true;
    commands.updater.checkUpdate().then(acceptUpdateStatus, (e) => logFailure("automatic update check", e));
  }, [status]);

  const withdraw = useCallback(() => {
    reset();
    close();
  }, [close, reset]);
  // 换了通道，旧通道查到的版本就作废：收到通知立即收起，不等重读。
  useEffect(
    () =>
      onUpdateChannelChanged(() => {
        expired.current = updateStatusMirror.snapshot(UPDATE_STATUS_KEY).value;
        withdraw();
      }),
    [withdraw],
  );
  // 后端只在状态是 `available` 时有可安装的版本，点安装装的就是它。所以没在安装时，最新状态不再是通知里的版本
  // 就收起，新版本由下面另行通知。换通道的通知没收到时也靠这里；监听恢复后读回同一版本，通知留着。
  // 不看是否还在重读：一次一直不返回的读取，不能让作废的内容留着。
  // 安装失败的原因要留到画师关掉（#99），关掉后才通知新版本。后端因版本不符拒绝的，有了能装的版本就换成它。
  useEffect(() => {
    if (status === null || installingVersion !== null || shown.current === null) return;
    const stale =
      failure === null ? !offers(status, announced.current) : failure.outdated && status.state === "available";
    if (!stale) return;
    withdraw();
    // 不是画师关掉的：以后又查到这个版本，照常通知。
    announced.current = null;
  }, [status, installingVersion, failure, withdraw]);

  // 说明安装失败的原因；后端仍能装这个版本时才可以重试。
  const retryable = failure !== null && !failure.outdated && offers(status, failure.version);
  useEffect(() => {
    const id = shown.current;
    if (failure === null || id === null) return;
    present(id, () => ({
      title: i18n.t("update:notice.failed"),
      description: errorText(failure.reason),
      tone: "error",
      action: retryable
        ? {
            label: i18n.t("update:notice.retry"),
            onClick: () => install(id, failure.version),
            keepOpen: true,
          }
        : undefined,
    }));
  }, [failure, retryable, present, install]);

  // 进度事件经共享镜像到达；每一次都是这一刻的完整进度，直接就地更新通知。
  useEffect(() => {
    if (installingVersion === null || shown.current === null) return;
    present(shown.current, installingNotice(installingVersion, progress));
  }, [installingVersion, progress, present]);

  useEffect(() => {
    // 失败原因还在说明时不通知；画师关掉它后 `failure` 变回 null，这里再看一次有没有新版本。
    if (failure !== null || status?.state !== "available" || status === expired.current) return;
    if (shown.current !== null || announced.current === status.version) return;
    announced.current = status.version;
    const { version } = status;
    const available = () => ({
      title: i18n.t("update:notice.available", { version }),
      timeout: 0,
      action: { label: i18n.t("update:install.action"), onClick: () => install(id, version), keepOpen: true },
    });
    const id: string = toast.show({
      ...available(),
      queue: NOTICE_ORDER.update,
      onClose: () => {
        if (shown.current === id) {
          shown.current = null;
          content.current = null;
          reset();
        }
      },
    });
    shown.current = id;
    content.current = available;
  }, [status, failure, toast, install, reset]);

  useEffect(() => {
    const relabel = () => {
      if (shown.current !== null && content.current) toast.update(shown.current, content.current());
    };
    i18n.on("languageChanged", relabel);
    return () => {
      i18n.off("languageChanged", relabel);
    };
  }, [toast]);

  useEffect(() => close, [close]);

  return null;
}
