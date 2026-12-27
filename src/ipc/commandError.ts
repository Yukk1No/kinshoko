// 命令失败的原因（#355）：后端交来错误代码＋参数（`CommandError`），这里按界面语言取文案。
// 判断错误种类一律按 `code`，不比较文字。
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { i18n } from "../i18n/instance";
import { fileErrorSummaries } from "../i18n/locales/zh-CN/errors/domain";
import { formatBytes } from "../i18n/format";
import type { CommandError } from "../bindings/CommandError";
import type { UnavailableReason } from "../bindings/UnavailableReason";
import type { HotkeyFailure } from "../bindings/HotkeyFailure";
import type { SourceError } from "../bindings/SourceError";
import type { MemberUnavailable } from "../bindings/MemberUnavailable";
import type { ShortcutAction } from "../bindings/ShortcutAction";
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
      return t("unavailable.libraryUnavailable", { cause: formatCommandError(reason.cause) });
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

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string";
const numeric = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const flag = (value: unknown): value is boolean => typeof value === "boolean";
type Guard<T> = (value: unknown) => value is T;
const listOf =
  <T>(item: Guard<T>): Guard<T[]> =>
  (value): value is T[] =>
    Array.isArray(value) && value.every(item);

function hasCode(value: unknown): value is Record<string, unknown> & { code: string } {
  return record(value) && text(value.code);
}

function unavailable(value: unknown): value is UnavailableReason {
  if (!record(value)) return false;
  switch (value.kind) {
    case "libraryMissing":
      return text(value.root);
    case "libraryUnavailable":
      return isCommandError(value.cause);
    case "libraryNotRegistered":
    case "imageMissing":
    case "originalMissing":
    case "captureMissing":
      return true;
    default:
      return false;
  }
}

function memberUnavailable(value: unknown): value is MemberUnavailable {
  return record(value) && (value.member === null || text(value.member)) && unavailable(value.reason);
}

function hotkey(value: unknown): value is HotkeyFailure {
  return (
    record(value) &&
    (value.kind === "taken" || value.kind === "unknownKey" || (value.kind === "refused" && text(value.detail)))
  );
}

function shortcut(value: unknown): value is ShortcutAction {
  return value === "capture" || value === "pinClipboard" || value === "hideAllPins";
}

function source(value: unknown): value is SourceError {
  if (!hasCode(value)) return false;
  if (value.code === "status") return numeric(value.status);
  return [
    "rateLimited",
    "busy",
    "loginRequired",
    "loginExpired",
    "network",
    "unreadable",
    "unsupported",
    "store",
    "cancelled",
  ].includes(value.code);
}

// 只列有参数的码。生成的联合类型增改字段时，类型检查会指出缺少或不匹配的校验。
type ParameterChecks = {
  [E in CommandError as Exclude<keyof E, "code"> extends never ? never : E["code"]]: {
    [K in Exclude<keyof E, "code">]: Guard<E[K]>;
  };
};

const detail = { detail: text };
const cause = { cause: isCommandError };
const checks: Record<string, Record<string, Guard<unknown>>> = {
  message: { message: text },
  system: detail,
  tagDefinitionsNotSaved: cause,
  notEmpty: { path: text },
  notALibrary: { path: text },
  smartFolderQueryVersion: { version: numeric },
  ambiguousTag: { name: text },
  duplicateTagName: { name: text },
  externalTaken: { name: text },
  packageImage: cause,
  referenceGroupsUnchecked: cause,
  io: detail,
  database: detail,
  migration: detail,
  imageDecode: detail,
  undecodable: detail,
  originalMissing: { path: text },
  clipboardImage: cause,
  registry: detail,
  identityChanged: { root: text },
  libraryUnavailable: { root: text, reason: isCommandError },
  organizeTimedOut: { libraries: listOf(text) },
  catalogIo: detail,
  catalogStorage: detail,
  catalogData: detail,
  catalogInvalidDefinition: cause,
  groupIo: detail,
  groupUnsupportedVersion: { version: numeric },
  groupInvalid: cause,
  groupMembersUnavailable: { members: listOf(memberUnavailable) },
  packageDamaged: cause,
  backupTargetUnavailable: { path: text },
  snapshotIncomplete: cause,
  backupIo: detail,
  manifestUnreadable: detail,
  manifestDamaged: detail,
  backupFromNewerVersion: { version: numeric },
  snapshotLibraryMismatch: { name: text },
  snapshotDefinitionsConflict: cause,
  snapshotGroupUnreadable: { name: text, detail: text },
  snapshotGroupMismatch: { name: text },
  snapshotCapturesMismatch: { name: text },
  restoreRollbackIncomplete: { cause: isCommandError, rollback: isCommandError },
  restoreJournalDamaged: detail,
  restorePendingRollback: cause,
  restoredOriginalMismatch: { file: text },
  backupProblems: { problems: listOf(isCommandError) },
  backupGroupProblem: { name: text, cause: isCommandError },
  backupGroupNewLibrary: { name: text },
  backupLibraryUnreadable: { name: text, cause: isCommandError },
  backupLibraryDefinitions: { name: text, cause: isCommandError },
  backupOriginalProblem: { name: text, file: text, cause: isCommandError },
  backupOriginalUnreadable: detail,
  fileDamaged: detail,
  fileNoSpace: { missing: numeric },
  fileWriteFailed: detail,
  restoreGroupNeedsLibrary: { group: text, library: text },
  restoreLibraryNameTaken: { name: text },
  checkLibraryProblem: { name: text, cause: isCommandError },
  checkLibraryUnreadable: { name: text, cause: isCommandError },
  checkGroupMismatch: { name: text },
  checkMemberMismatch: { name: text, member: text },
  checkMemberSizeMismatch: { name: text, member: text },
  checkMemberUnreadable: { name: text, member: text, cause: isCommandError },
  checkCaptureMismatch: { name: text, member: text },
  checkOriginalMissing: { file: text },
  checkOriginalMismatch: { file: text },
  checkOriginalUnreadable: { file: text, detail: text },
  checkOriginalCount: { snapshot: numeric, restored: numeric },
  checkTableMismatch: { table: text, snapshot: numeric, restored: numeric, sameContent: flag },
  settingsIo: detail,
  settingsBackupUnreadable: detail,
  settingsBackupInvalid: detail,
  settingsRestorePending: cause,
  settingsRollbackIncomplete: { cause: isCommandError, rollback: isCommandError, journalKept: flag },
  shortcutUsedBy: { action: shortcut },
  shortcutUnavailable: { reason: hotkey },
  uiScaleUnsupported: { percent: numeric },
  uiScaleIo: detail,
  subscriptionSource: { reason: source },
  subscriptionStore: detail,
  subscriptionStoreUpgrade: detail,
  captureSourceUnavailable: { reason: unavailable },
  capturePixels: detail,
  collectFailed: cause,
  captureIo: detail,
  captureSave: detail,
  unknownInterfaceLanguage: { lang: text },
  interfaceLanguageIo: detail,
  autostartFailed: cause,
  clearRunLogFailed: detail,
  diagnosticsSaveFailed: cause,
  openExplorerFailed: detail,
  openInFileManager: { path: text },
  definitionsNotSaved: cause,
  mappingDefinitionsNotSaved: cause,
  tagEditDefinitionsNotSaved: cause,
  sourceTagDefinitionsNotSaved: cause,
  packageDefinitionsNotSaved: cause,
  processedDefinitionsNotSaved: cause,
  savedDefinitionsNotSaved: cause,
  importPublicationNotStarted: cause,
  safeModeScopeIncomplete: cause,
  libraryNamesNotRefreshed: cause,
  libraryListNotRefreshed: cause,
  backupTargetMissing: { path: text },
  copyPrepareFailed: detail,
  clipboardOpenFailed: detail,
  clipboardWriteFailed: detail,
  clipboardPartlyWritten: detail,
  groupMemberDuplicate: { member: text },
  groupMemberScale: { member: text },
  groupMemberRotation: { member: text },
  groupMemberCaptureFile: { member: text },
  groupMemberPin: { member: text, cause: isCommandError },
  captureFileInvalid: { file: text },
  groupCaptureUnreadable: { file: text, detail: text },
  groupUnreadable: { name: text, cause: isCommandError },
  packageOriginalMismatch: { path: text },
  packageCaptureDuplicate: { file: text },
  packageMemberNoImage: { member: text },
  packageCaptureMissing: { file: text },
  packageCaptureMismatch: { file: text },
  packageImageMissing: { file: text },
  packageImageMismatch: { file: text },
  packageImportStopped: { done: numeric, total: numeric, number: numeric, cause: isCommandError },
  sharePackageDamaged: detail,
  sharePackageOriginalChanged: { path: text },
  sharePackageImportStopped: { file: text, cause: isCommandError },
  importWriteFailed: cause,
  importTargetUnavailable: cause,
  importUndecodable: detail,
  deletionMemoryUnreadable: detail,
  eagleMetadataInvalid: detail,
  eagleItemFieldInvalid: { field: text },
  eagleItemUnknownFolder: { folder: text },
  taggingVramShort: { gpu: text, need: text },
  taggingRamShort: { need: text },
  taggingQueueUnreadable: cause,
  taggingOriginalUnreadable: cause,
  taggingStartFailed: cause,
  taggingWriteFailed: cause,
  taggingBadImage: detail,
  taggingCrashed: detail,
  taggingDeviceLost: detail,
  modelDirFailed: detail,
  modelUnreadable: detail,
  modelChecksumFailed: { model: text },
  modelTagsChecksumFailed: { model: text },
  modelIncomplete: { model: text },
  modelRewriteFailed: { model: text, detail: text },
  modelRewriteMismatch: { model: text },
  modelPackageUnopenable: detail,
  modelPackageNotZip: detail,
  modelPackageUnreadable: detail,
  modelPackageNoTags: { file: text },
  modelPackageTagsInvalid: { file: text },
  modelPackageUnsupported: { file: text },
  modelPackageUnpackFailed: detail,
  modelPackageDamaged: { file: text },
  modelPackageTagsMismatch: { file: text, model: text },
  modelInstallFailed: detail,
  modelImportIncomplete: { model: text },
  downloadRefused: { status: numeric },
  downloadFailed: detail,
  downloadInterrupted: detail,
  downloadIncomplete: { done: numeric, total: numeric },
  unknownFidelitySample: { what: text },
} satisfies ParameterChecks;

function isCommandError(value: unknown): value is CommandError {
  if (!hasCode(value)) return false;
  // 新版本的未知码保留在原因链中，显示时只把这一层换成通用说明。
  if (!Object.hasOwn(checks, value.code)) return true;
  return Object.entries(checks[value.code]).every(([key, valid]) => valid(value[key]));
}

function checkedError(error: unknown): CommandError | undefined {
  const value = error instanceof CommandFailure ? error.error : error;
  if (isCommandError(value)) return value;
  if (hasCode(value)) logDiagnostic(value);
  return undefined;
}

/** 从拒绝值或包装错误中取得已校验的这一种错误。 */
export function commandErrorOf<C extends CommandErrorCode>(
  error: unknown,
  code: C,
): Extract<CommandError, { code: C }> | undefined {
  const value = checkedError(error);
  return value && isErrorCode(value, code) ? value : undefined;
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
      details.push(formatCommandError(problem));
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
const logged = new WeakSet<object>();
function logDiagnostic(error: { code: string }): void {
  if (logged.has(error)) return;
  logged.add(error);
  const detail = "detail" in error && typeof error.detail === "string" ? error.detail : null;
  logFrontend(detail ? `${error.code}: ${detail}` : error.code);
}

/** 按界面语言写出的说明。未知代码与底层诊断只显示通用说明。 */
export function describeCommandError(error: CommandError): string {
  const value = checkedError(error);
  return value ? formatCommandError(value) : t("generic");
}

function formatCommandError(error: CommandError): string {
  if (error.code === "libraryUnavailable" && libraryFormatIssue(error)) {
    return formatCommandError(error.reason);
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
      return t("sharePackageImportStopped", { file: summaries.image, cause: formatCommandError(error.cause) });
    case "manifestUnreadable":
    case "manifestDamaged":
    case "snapshotGroupUnreadable":
    case "backupIo":
    case "restoreJournalDamaged":
    case "database":
    case "imageDecode":
    case "undecodable":
      logDiagnostic(error);
      return t(error.code, { detail: t("generic"), ...("name" in error ? { name: error.name } : {}) });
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
        cause: formatCommandError(error.cause),
        rollback: formatCommandError(error.rollback),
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
      if (code === "unknown" || !/^\w+$/.test(code) || !i18n.exists(`errors:${code}`)) {
        logDiagnostic(error);
        return t("generic");
      }
      // 由别的错误引起时（`cause`），先写出原因再拼进说明。
      const filled = Object.fromEntries(
        Object.keys(Object.hasOwn(checks, code) ? checks[code] : {}).map((name) => {
          const value = params[name];
          return [name, typeof value === "object" ? formatCommandError(value) : value];
        }),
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
  if (reason instanceof CommandFailure) return reason;
  const error = checkedError(reason);
  return error ? new CommandFailure(error) : reason;
}

/** 错误代码；不是命令失败（或没有代码）时为 `undefined`。 */
export function errorCode(error: unknown): string | undefined {
  return checkedError(error)?.code;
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
  const reason = commandErrorOf(error, "libraryUnavailable")?.reason ?? error;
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
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return typeof error === "object" && error !== null ? Object.prototype.toString.call(error) : String(error);
}

/**
 * 界面上显示错误的唯一出口（#483）：命令失败按代码取文案；其他错误只显示通用说明，
 * 原文写进运行日志。界面代码不直接 `String(e)`，由 src/ipc/errorTextUsage.test.ts 把关。
 */
export function errorText(error: unknown): string {
  if (error instanceof CommandFailure) return error.message;
  const failure = checkedError(error);
  if (failure) return formatCommandError(failure);
  if (hasCode(error)) return t("generic");
  logFrontend(`Unexpected error: ${rawText(error)}`);
  return t("generic");
}
