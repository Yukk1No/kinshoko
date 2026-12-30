import { commands } from "../bindings/commands";
import { afterEach, expect, it } from "vitest";
import fixtures from "../../crates/kinshoko-core/tests/fixtures/command-errors.json";
import type { CommandError } from "../bindings/CommandError";
import { i18n } from "../i18n/instance";
import zh from "../i18n/locales/zh-CN/errors";
import { isCursorExpired, isUnknownImage, workspaceStatus } from "../ipc";
import {
  CommandFailure,
  commandErrorOf,
  commandFailure,
  libraryFormatIssue,
  describeCommandError,
  describeCommandErrors,
  errorCode,
  errorText,
  isErrorCode,
  storedReasonText,
} from "./commandError";
import { fakeBackend } from "../test/backend";

afterEach(async () => {
  await i18n.changeLanguage("zh-CN");
});

it("每个错误代码都有中文文案（按结构拼的几种除外）", () => {
  // 后端新增错误代码而这里没有文案时，类型检查报错。
  const texts: Record<
    Exclude<CommandError["code"], "message" | "captureSourceUnavailable" | "backupProblems">,
    string
  > = zh;
  expect(Object.values(texts).length).toBeGreaterThan(0);
});

it.each([
  ["definitionsNotSaved", "对应和名称选择已保留", "mappings and name choices"],
  ["mappingDefinitionsNotSaved", "标签对应已保存在程序里", "tag mapping is saved"],
  ["tagEditDefinitionsNotSaved", "标签整理已保存", "tag changes are saved"],
  ["sourceTagDefinitionsNotSaved", "这个来源的标签整理已保存", "source's tag changes are saved"],
  ["packageDefinitionsNotSaved", "内容已写入", "content was written"],
  ["processedDefinitionsNotSaved", "内容处理结果已保留", "processed content is kept"],
  ["savedDefinitionsNotSaved", "内容已保存", "content is saved"],
  ["importPublicationNotStarted", "导入已开始", "import has started"],
] as const)("%s 保留结果与原因，按两种语言的实际按钮顺序指引写回", async (code, zhResult, enResult) => {
  const error = { code, cause: { code: "message", message: "disk full" } } satisfies CommandError;
  const chinese = errorText(error);
  expect(chinese).toContain(zhResult);
  expect(chinese).toContain("disk full");
  expect(chinese).toContain("设置 › 标签 › 对应，点「检查标签对应」，再点「存进图库」。");
  await i18n.changeLanguage("en");
  const english = errorText(error);
  expect(english).toContain(enResult);
  expect(english).toContain("disk full");
  expect(english).toContain("Go to Settings › Tags › Mapping. Click Check tag mapping, then Save to library.");
  expect(english).not.toContain("unified tag catalog");
});

it("按界面语言说明 Eagle 原图为什么没导入", async () => {
  const error = { code: "eagleOriginalMissing" } satisfies CommandError;
  expect(describeCommandError(error)).toBe("找不到 Eagle 原图");
  await i18n.changeLanguage("en");
  expect(describeCommandError(error)).toBe("The original file for this Eagle item is missing");
});

it("中文说明保留有用的参数和已翻译的原因", () => {
  expect(describeCommandError({ code: "cursorExpired" })).toBe("浏览结果已变化，请从头重新浏览");
  expect(describeCommandError({ code: "ambiguousTag", name: "猫" })).toBe("有多个标签叫“猫”，请从候选中选择");
  expect(
    describeCommandError({
      code: "libraryUnavailable",
      root: "E:\\私人收藏",
      reason: { code: "system", detail: "拒绝访问" },
    }),
  ).toBe(
    "图库暂时无法连接：E:\\私人收藏。请确认移动盘已接上；图库换了位置的话，请重新打开新位置。原因：出了点问题，详情在运行日志里",
  );
  expect(describeCommandError({ code: "organizeTimedOut", libraries: ["甲库", "乙库"] })).toBe(
    "「甲库」、「乙库」的导入迟迟没有完成，这次整理没有执行，请稍后再试",
  );
  expect(
    describeCommandError({
      code: "groupMembersUnavailable",
      members: [
        { member: "a.png", reason: { kind: "originalMissing" } },
        { member: null, reason: { kind: "libraryNotRegistered" } },
      ],
    }),
  ).toBe("有成员无法读取原图，无法导出参考组包：成员 a.png：原图文件缺失；本设备没有打开这个图库");
  expect(describeCommandError({ code: "shortcutUsedBy", action: "pinClipboard" })).toBe("这个快捷键已用于“钉住剪贴板”");
  expect(describeCommandError({ code: "captureSourceUnavailable", reason: { kind: "imageMissing" } })).toBe(
    "参考图已从图库中删除",
  );
  expect(describeCommandError({ code: "message", message: "原样显示" })).toBe("原样显示");
  expect(describeCommandError({ code: "system", detail: "Access is denied." })).toBe(zh.generic);
  expect(describeCommandError({ code: "backupTargetMissing", path: "F:\备份" })).toBe("备份位置不在：F:\备份");
});

it("备份与往返检查的原因按结构拼出；旧版本写下的原因照原样显示", () => {
  expect(
    describeCommandError({
      code: "backupProblems",
      problems: [
        { code: "backupGroupNewLibrary", name: "人体" },
        { code: "backupOriginalProblem", name: "主库", file: "a.png", cause: { code: "backupOriginalChanged" } },
      ],
    }),
  ).toBe("参考组“人体”引用了新的图库，请重新估算备份范围后重试；1 张原图未备份：原图内容与记录不符");
  expect(
    describeCommandError({ code: "checkTableMismatch", table: "tag", snapshot: 3, restored: 2, sameContent: true }),
  ).toBe("核对后发现数量不同，但内容一致");
  expect(
    describeCommandError({ code: "checkTableMismatch", table: "tag", snapshot: 3, restored: 2, sameContent: false }),
  ).toBe("核对后发现内容不一致");
  expect(storedReasonText("备份位置不在：E盘")).toBe("备份位置不在：E盘");
  expect(storedReasonText({ code: "backupLibraryNotRegistered" })).toBe("本设备没有打开这个图库");
  expect(
    storedReasonText({
      code: "backupProblems",
      problems: [{ code: "backupLibraryUnreadable", name: "主库", cause: { code: "notALibrary", path: "D:\\主库" } }],
    }),
  ).toBe("无法读取图库“主库”：这里没有 Kinshoko 图库：D:\\主库");
});

it("按原因合计未备份的原图，不显示文件名或系统错误", async () => {
  const original = (file: string, cause: CommandError): CommandError => ({
    code: "backupOriginalProblem",
    name: "主库",
    file,
    cause,
  });
  const diskFull: CommandError = { code: "backupTargetDiskFull" };
  const reason: CommandError = {
    code: "backupProblems",
    problems: [
      original("hash-1", diskFull),
      original("hash-2", { code: "backupOriginalUnreadable", detail: "os error 2" }),
      original("hash-3", diskFull),
    ],
  };
  expect(storedReasonText(reason)).toBe("2 张原图未备份：备份磁盘空间不足；1 张原图未备份：无法读取原图");
  await i18n.changeLanguage("en");
  expect(storedReasonText(reason)).toBe(
    "2 originals not backed up: Not enough space on the backup drive; 1 original not backed up: Couldn't read the original",
  );
});

it("未知码与系统原文在直接、包装和嵌套错误中都不显示", () => {
  const unknown = { code: "fromTheFuture", detail: "secret" } as unknown as CommandError;
  expect(errorText(unknown)).toBe(zh.generic);
  expect(errorText(new CommandFailure(unknown))).toBe(zh.generic);
  expect(errorText({ code: "unknown", raw: "secret" })).toBe(zh.generic);
  expect(errorText({ code: "system", detail: "unexpected EOF 私人文件.zip" })).toBe(zh.generic);
  expect(errorText({ code: "sharePackageImportStopped", file: "objects/abc", cause: unknown })).toBe(
    `有一张图无法导入。${zh.generic}`,
  );
});

it("被隐藏的原因只记一次日志，嵌套或包装后仍能排查", async () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const cause = { code: "system", detail: "Access is denied." } satisfies CommandError;
  const failure = new CommandFailure({ code: "autostartFailed", cause });
  expect(errorText(failure)).not.toContain(cause.detail);
  expect(errorText(cause)).toBe(zh.generic);
  expect(errorText({ code: "fromTheFuture", detail: "unknown failure", name: "private" })).toBe(zh.generic);
  expect(errorText({ code: "fileDamaged", detail: "bad ZIP header" })).not.toContain("ZIP");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fake.calls("log_frontend").map((call) => call.args.message)).toEqual([
    "system: Access is denied.",
    "fromTheFuture: unknown failure",
    "fileDamaged: bad ZIP header",
  ]);
});

it("隐藏文件内部信息，保留可以采取的操作", () => {
  expect(errorText({ code: "smartFolderQueryVersion", version: 9 })).toBe("请更新 Kinshoko 后再打开这个智能文件夹");
  expect(errorText({ code: "fileWriteFailed", detail: "bad central directory" })).toBe("无法写入文件，请换个位置重试");
  expect(errorText({ code: "fileDamaged", detail: "bad ZIP header" })).toBe("文件已损坏，请重新获取文件");
  expect(errorText({ code: "manifestUnreadable", detail: "EOF" })).toBe("无法读取这份记录");
  expect(
    errorText({ code: "sharePackageImportStopped", file: "objects/abc", cause: { code: "fileNeedsUpdate" } }),
  ).toBe("有一张图无法导入。无法打开：请更新 Kinshoko");
});

it("英文界面按代码取英文文案", async () => {
  await i18n.changeLanguage("en");
  expect(
    errorText({
      code: "sharePackageImportStopped",
      file: "objects/abc",
      cause: { code: "fileDamaged", detail: "EOF" },
    }),
  ).toBe("One image couldn't be imported: The file is damaged. Get another copy and try again.");
  expect(describeCommandError({ code: "unknownImage" })).toBe("This reference image isn't in the library");
  expect(describeCommandError({ code: "io", detail: "disk full" })).toBe("Couldn't read or write a file");
  expect(
    describeCommandError({ code: "autostartFailed", cause: { code: "system", detail: "Access is denied." } }),
  ).toBe("Couldn't change starting with Windows: Something went wrong. Details are in the run log.");
  expect(describeCommandErrors([{ code: "taggingNoGpu" }, { code: "taggingRamShort", need: "5.4 GB" }])).toBe(
    "There's no dedicated graphics card; There isn't enough free memory (needs about 5.4 GB)",
  );
  expect(describeCommandError({ code: "checkOriginalCount", snapshot: 3, restored: 2 })).toBe(
    "The number of originals doesn't match: 3 in the snapshot, 2 after restoring",
  );
});

it("命令失败时抛出带代码的错误，显示为说明文字", async () => {
  fakeBackend.typed({ app_info: () => Promise.reject({ code: "unknownImage" }) });
  const failure = await commands.app.appInfo().then(
    () => null,
    (e: unknown) => e,
  );
  expect(failure).toBeInstanceOf(CommandFailure);
  expect(errorCode(failure)).toBe("unknownImage");
  expect(isUnknownImage(failure)).toBe(true);
  expect(isCursorExpired(failure)).toBe(false);
  expect(String(failure)).toBe("图库中没有这张参考图");
  expect(errorText(failure)).toBe("图库中没有这张参考图");
});

it("工作区接收原有的视角失效、游标过期和资料库不可用代码", async () => {
  const { cursorExpired, lensChanged, libraryUnavailable } = fixtures;
  fakeBackend.typed({ workspace_status: ({ safeMode }) => Promise.reject(safeMode ? cursorExpired : lensChanged) });
  const stale: unknown = await workspaceStatus(false).catch((error: unknown) => error);
  const expired: unknown = await workspaceStatus(true).catch((error: unknown) => error);
  expect(isErrorCode(stale, "lensChanged")).toBe(true);
  expect(isCursorExpired(stale)).toBe(false);
  expect(isCursorExpired(expired)).toBe(true);
  expect(isErrorCode(expired, "lensChanged")).toBe(false);
  expect(errorText(stale)).toBe("安全模式刚切换过，请重新查找");
  expect(errorText(expired)).toBe("浏览结果已变化，请从头重新浏览");
  await i18n.changeLanguage("en");
  expect(errorText(await workspaceStatus(false).catch((error: unknown) => error))).toBe(
    "Safe mode was just switched. Search again",
  );
  expect(errorText(await workspaceStatus(true).catch((error: unknown) => error))).toBe(
    "The results have changed. Browse again from the start",
  );

  fakeBackend.typed({
    workspace_status: {
      revision: "offline",
      libraries: [
        {
          library: { id: "offline", name: "Offline", root: libraryUnavailable.root },
          unavailable: {
            code: "libraryUnavailable",
            root: libraryUnavailable.root,
            reason: { code: "notALibrary", path: libraryUnavailable.root },
          },
        },
      ],
    },
  });
  const [{ unavailable }] = (await workspaceStatus(true)).libraries;
  expect(unavailable).toEqual(libraryUnavailable);
  expect(isErrorCode(unavailable, "libraryUnavailable")).toBe(true);
  expect(unavailable?.code === "libraryUnavailable" && isErrorCode(unavailable.reason, "notALibrary")).toBe(true);
});

it("不是命令错误的失败原样交回", async () => {
  fakeBackend.typed({ app_info: () => Promise.reject("插件不在") });
  await expect(commands.app.appInfo()).rejects.toBe("插件不在");
  expect(errorText({ code: "cursorExpired" })).toBe("浏览结果已变化，请从头重新浏览");
  expect(errorCode("浏览结果已变化，请从头重新浏览")).toBeUndefined();
});

it("插件失败与前端异常只显示通用说明，原文写进运行日志", async () => {
  const logged: string[] = [];
  fakeBackend.typed({
    log_frontend: (args) => {
      logged.push(args.message);
      return null;
    },
  });
  expect(errorText(new TypeError("Cannot read properties of undefined"))).toBe("出了点问题，详情在运行日志里");
  expect(errorText("dialog plugin: permission denied")).toBe("出了点问题，详情在运行日志里");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(logged).toEqual([
    "Unexpected error: TypeError: Cannot read properties of undefined",
    "Unexpected error: dialog plugin: permission denied",
  ]);
  await i18n.changeLanguage("en");
  expect(errorText(new Error("x"))).toBe("Something went wrong. Details are in the run log.");
});

it("畸形错误只记日志，裸值和包装都显示通用说明", async () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const malformed = [
    { code: "organizeTimedOut" },
    { code: "organizeTimedOut", libraries: ["secret", null] },
    { code: "groupMembersUnavailable", members: [null] },
    { code: "groupMembersUnavailable", members: [{ member: "secret", reason: { kind: "libraryUnavailable" } }] },
    { code: "captureSourceUnavailable", reason: { kind: "libraryMissing", root: 1 } },
    { code: "subscriptionSource", reason: null },
    { code: "subscriptionSource", reason: { code: "status", status: "secret" } },
    { code: "subscriptionSource", reason: { code: "secret" } },
    { code: "shortcutUnavailable", reason: { kind: "refused" } },
    { code: "backupProblems", problems: [{ code: "backupOriginalProblem", name: "secret", file: "a" }] },
    { code: "settingsRollbackIncomplete", cause: { code: "unknownImage" }, rollback: null, journalKept: false },
    { code: "libraryUnavailable", root: "secret", reason: { code: "organizeTimedOut" } },
    { code: "sharePackageImportStopped", file: "secret", cause: "secret" },
    { code: "message", message: { detail: "secret" } },
    { code: "fileNoSpace", missing: "secret" },
    { code: "ambiguousTag", name: { detail: "secret" } },
  ];
  for (const error of malformed) {
    expect(errorText(error)).toBe(zh.generic);
    expect(errorText(commandFailure(error))).toBe(zh.generic);
    expect(errorCode(error)).toBeUndefined();
    expect(errorText(new CommandFailure(error as unknown as CommandError))).toBe(zh.generic);
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fake.calls("log_frontend")).toHaveLength(malformed.length);
});

it("按码取出裸值和包装中的参数，库格式判断复用同一校验", () => {
  const failure = { code: "subscriptionSource", reason: { code: "status", status: 503 } } satisfies CommandError;
  for (const error of [failure, commandFailure(failure)]) {
    const source = commandErrorOf(error, "subscriptionSource");
    expect(source?.reason).toEqual(failure.reason);
    expect(commandErrorOf(error, "libraryUnavailable")).toBeUndefined();
  }
  expect(commandErrorOf({ code: "subscriptionSource" }, "subscriptionSource")).toBeUndefined();
  expect(libraryFormatIssue({ code: "libraryUnavailable", reason: { code: "outdatedLibrary" } })).toBeNull();
  expect(
    libraryFormatIssue(commandFailure({ code: "libraryUnavailable", root: "L", reason: { code: "outdatedLibrary" } })),
  ).toBe("upgrade");
  expect(libraryFormatIssue(commandFailure({ code: "newerLibrary" }))).toBe("update");
});

it("区分空名称、无法用作文件夹的图库名称和目标盘的单文件上限", async () => {
  expect(errorText({ code: "invalidLibraryName" })).toBe("图库名称不能为空");
  expect(errorText({ code: "invalidFolderName" })).toBe("文件夹名称不能为空");
  expect(errorText({ code: "invalidLibraryFileName" })).toContain("文件夹名");
  expect(errorText({ code: "fileSizeLimit", limit: 2097152 })).toContain("2 MB");
  expect(errorText({ code: "fileTooLargeForDrive" })).not.toContain("4 GB");
  await i18n.changeLanguage("en");
  expect(errorText({ code: "fileSizeLimit", limit: 2097152 })).toContain("2 MB");
  expect(errorText({ code: "invalidLibraryFileName" })).toContain("folder name");
});

it.each(["zh-CN", "en"])("诊断信息不出现在 %s 的错误说明里", async (lang) => {
  await i18n.changeLanguage(lang);
  const detail = "SQLITE_BUSY private.zip";
  for (const code of [
    "io",
    "registry",
    "settingsBackupInvalid",
    "manifestDamaged",
    "groupIo",
    "backupOriginalUnreadable",
    "sharePackageDamaged",
    "catalogData",
    "downloadFailed",
  ]) {
    expect(errorText({ code: "autostartFailed", cause: { code, detail } })).not.toContain(detail);
  }
  expect(errorText({ code: "shortcutUnavailable", reason: { kind: "refused", detail } })).not.toContain(detail);
});

it("核对差异只把表名与行数写入诊断日志", async () => {
  const fake = fakeBackend.typed({ log_frontend: null });
  const issue = { code: "checkTableMismatch", table: "tag_fact", snapshot: 123, restored: 122, sameContent: true };
  expect(errorText(issue)).toBe("核对后发现数量不同，但内容一致");
  expect(errorText({ ...issue, sameContent: false })).toBe("核对后发现内容不一致");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fake.calls("log_frontend").map((call) => call.args.message)).toEqual([
    expect.stringMatching(/tag_fact.*123.*122.*true/),
    expect.stringMatching(/tag_fact.*123.*122.*false/),
  ]);
});

it("分享导出超过内容上限时不说文件损坏或磁盘空间不足", async () => {
  expect(errorText({ code: "shareContentTooLarge" })).toBe("图库信息过多，无法导出为一个图库文件");
  await i18n.changeLanguage("en");
  expect(errorText({ code: "shareContentTooLarge" })).toContain("too much information");
});
