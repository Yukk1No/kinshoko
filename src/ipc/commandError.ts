// 命令失败的原因（#355）：后端交来错误代码＋参数（`CommandError`），这里按界面语言取文案。
// 判断错误种类一律按 `code`，不比较文字。
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { i18n } from "../i18n/instance";
import { fileErrorSummaries } from "../i18n/locales/zh-CN/errors/domain";
import { formatBytes } from "../i18n/format";
import type { CommandError } from "../bindings/CommandError";
import type { UnavailableReason } from "../bindings/UnavailableReason";
import type { HotkeyFailure } from "../bindings/HotkeyFailure";
import type { StoredReason } from "../bindings/StoredReason";

export type { CommandError };
type CommandErrorCode = CommandError["code"];

type Params = Record<string, string | number | CommandError>;
// 错误代码是运行时的值；每个代码都有文案由 commandError.test.ts 在类型检查时核对。
const t = (key: string, params?: Params): string =>
  (i18n.t as (key: string, options?: object) => string)(`errors:${key}`, params);

/** 参考图此刻取不到的原因。 */
function unavailableReasonText(reason: UnavailableReason): string {
  switch (reason.kind) {
    case "libraryUnavailable":
      return t("unavailable.libraryUnavailable", { cause: describeCommandError(reason.cause) });
    case "libraryMissing":
      return t("unavailable.libraryMissing", { root: reason.root });
    default:
      return t(`unavailable.${reason.kind}`);
  }
}
/** 系统没能注册快捷键的原因。 */
export function hotkeyFailureText(failure: HotkeyFailure): string {
  return failure.kind === "refused" ? t("hotkey.refused", { detail: failure.detail }) : t(`hotkey.${failure.kind}`);
}

/** 后端交来的值是不是 `CommandError`。 */
function isCommandError(value: unknown): value is CommandError {
  return typeof value === "object" && value !== null && typeof (value as { code?: unknown }).code === "string";
}

function originalFailureReason(cause: CommandError): string {
  switch (cause.code) {
    case "backupTargetDiskFull":
    case "backupTargetWriteFailed":
      return cause.code;
    case "backupOriginalUnreadable":
      return "backupOriginalUnreadableSummary";
    case "backupOriginalChanged":
      return "backupOriginalChangedSummary";
    default:
      return "backupOriginalUnknownSummary";
  }
}

function describeBackupProblems(problems: CommandError[]): string {
  const details: string[] = [];
  const counts = new Map<string, number>();
  for (const problem of problems) {
    if (problem.code === "backupOriginalProblem") {
      const reason = originalFailureReason(problem.cause);
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    } else {
      details.push(describeCommandError(problem));
    }
  }
  for (const [reason, count] of counts) {
    details.push(t("backupOriginalsNotBackedUp", { count, reason: t(reason) }));
  }
  return details.join(t("problemSeparator"));
}

function logFrontend(message: string): void {
  // 忽略失败：直接调用日志命令，避免写日志失败时又包装成同一种错误。
  void tauriInvoke("log_frontend", { level: "error", message }).catch(() => {});
}

// 同一条失败可能重复渲染。只把代码与诊断交给后端脱敏，不传整份数据。
const logged = new WeakSet<CommandError>();
function logDiagnostic(error: CommandError): void {
  if (logged.has(error)) return;
  logged.add(error);
  const detail = "detail" in error && typeof error.detail === "string" ? error.detail : null;
  logFrontend(detail ? `${error.code}: ${detail}` : error.code);
}

/** 按界面语言写出的说明。未知代码与底层诊断只显示通用说明。 */
export function describeCommandError(error: CommandError): string {
  if (isErrorCode(error, "libraryUnavailable") && libraryFormatIssue(error)) {
    return describeCommandError(error.reason);
  }
  const summaries = fileErrorSummaries[i18n.language === "en" ? "en" : "zh-CN"];
  switch (error.code) {
    case "message":
      return error.message;
    case "system":
      // 旧记录也用 system 保存中文原因。带英文诊断、路径或结构化数据的原文不显示。
      if (
        typeof error.detail === "string" &&
        /^\p{Script=Han}[\p{Script=Han}\p{Terminal_Punctuation}\d ]*$/u.test(error.detail)
      ) {
        return error.detail;
      }
      logDiagnostic(error);
      return t("generic");
    case "sharePackageImportStopped":
      return t("sharePackageImportStopped", { file: summaries.image, cause: describeCommandError(error.cause) });
    case "manifestUnreadable":
    case "manifestDamaged":
    case "snapshotGroupUnreadable":
    case "backupIo":
    case "restoreJournalDamaged":
    case "database":
    case "imageDecode":
    case "undecodable":
      logDiagnostic(error);
      return t(error.code, { ...error, detail: t("generic") });
    case "fileDamaged":
      logDiagnostic(error);
      return summaries.damaged;
    case "fileWriteFailed":
      logDiagnostic(error);
      return summaries.writeFailed;
    case "organizeTimedOut":
      return t("organizeTimedOut", {
        libraries: error.libraries.map((name) => t("libraryName", { name })).join(t("librarySeparator")),
      });
    case "groupMembersUnavailable":
      return t("groupMembersUnavailable", {
        members: error.members
          .map((m) =>
            m.member === null
              ? unavailableReasonText(m.reason)
              : t("memberUnavailable", { member: m.member, reason: unavailableReasonText(m.reason) }),
          )
          .join(t("memberSeparator")),
      });
    case "shortcutUsedBy":
      return t("shortcutUsedBy", { action: t(`shortcutAction.${error.action}`) });
    case "captureSourceUnavailable":
      return unavailableReasonText(error.reason);
    case "settingsRollbackIncomplete":
      return t(error.journalKept ? "settingsRollbackJournalKept" : "settingsRollbackIncomplete", {
        cause: describeCommandError(error.cause),
        rollback: describeCommandError(error.rollback),
      });
    case "subscriptionSource":
      return error.reason.code === "status"
        ? i18n.t("subscriptions:reason.status", { status: error.reason.status })
        : i18n.t(`subscriptions:reason.${error.reason.code}`);
    case "shortcutUnavailable":
      return t("shortcutUnavailable", { reason: hotkeyFailureText(error.reason) });
    case "backupProblems":
      return describeBackupProblems(error.problems);
    case "fileNoSpace":
      return t("fileNoSpace", { missing: formatBytes(error.missing) });
    case "checkTableMismatch":
      return error.sameContent ? summaries.countMismatch : summaries.contentMismatch;
    default: {
      const { code, ...params } = error as { code: string } & Params;
      if (code === "unknown" || !i18n.exists(`errors:${code}`)) {
        logDiagnostic(error);
        return t("generic");
      }
      // 由别的错误引起时（`cause`），先写出原因再拼进说明。
      const filled = Object.fromEntries(
        Object.entries(params).map(([name, value]) => [
          name,
          isCommandError(value) ? describeCommandError(value) : value,
        ]),
      );
      return t(code, filled);
    }
  }
}

/**
 * 命令失败时抛出的错误：`code` 供判断，`message` 是按界面语言写好的说明。
 * 界面显示错误一律走 {@link errorText}。
 */
export class CommandFailure extends Error {
  readonly code: CommandErrorCode;
  readonly error: CommandError;

  constructor(error: CommandError) {
    super(describeCommandError(error));
    this.name = "CommandFailure";
    this.code = error.code;
    this.error = error;
  }

  override toString(): string {
    return this.message;
  }
}

/** 命令被拒绝时的原因：后端的 `CommandError` 换成 {@link CommandFailure}，其他原样交回。 */
export function commandFailure(reason: unknown): unknown {
  return isCommandError(reason) ? new CommandFailure(reason) : reason;
}

/** 错误代码；不是命令失败（或没有代码）时为 `undefined`。 */
export function errorCode(error: unknown): string | undefined {
  if (error instanceof CommandFailure) return error.code;
  return isCommandError(error) ? error.code : undefined;
}

/** 失败是不是这种错误。已是 `CommandError` 时按代码收窄，命令抛出的包装错误仍按未知值判断。 */
export function isErrorCode<C extends CommandErrorCode>(
  error: CommandError,
  code: C,
): error is Extract<CommandError, { code: C }>;
export function isErrorCode(error: unknown, code: CommandErrorCode): boolean;
export function isErrorCode(error: unknown, code: CommandErrorCode): boolean {
  return errorCode(error) === code;
}

/** Some paths return the format error directly, others add the registered path. */
export function libraryFormatIssue(error: unknown): "upgrade" | "update" | null {
  const failure = error instanceof CommandFailure ? error.error : error;
  if (!isCommandError(failure)) return null;
  const reason = isErrorCode(failure, "libraryUnavailable") ? failure.reason : failure;
  if (isErrorCode(reason, "outdatedLibrary")) return "upgrade";
  if (isErrorCode(reason, "newerLibrary")) return "update";
  return null;
}

/** 几个原因连成一句，例如自动标签跳过各个模型的原因。 */
export function describeCommandErrors(errors: CommandError[]): string {
  return errors.map(describeCommandError).join(t("reasonSeparator"));
}

/** 写进文件的原因：新记录是错误代码，旧版本写下的中文句子照原样显示。 */
export function storedReasonText(reason: StoredReason): string {
  return typeof reason === "string" ? reason : describeCommandError(reason);
}

/** 非命令失败的错误（插件调用、前端异常）在日志里的原文。 */
function rawText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/**
 * 界面上显示错误的唯一出口（#483）：命令失败按代码取文案；其他错误只显示通用说明，
 * 原文写进运行日志。界面代码不直接 `String(e)`，由 src/ipc/errorTextUsage.test.ts 把关。
 */
export function errorText(error: unknown): string {
  if (error instanceof CommandFailure) return error.message;
  if (isCommandError(error)) return describeCommandError(error);
  logFrontend(`Unexpected error: ${rawText(error)}`);
  return t("generic");
}
