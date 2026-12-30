# P11 跨端 IPC 契约审计

2026-12-31（北京时间），基线为 `origin/main` 的 `01da9151737eabee545053787324377416210b96`。共 13 项，高危 1 项、中危 6 项、低危 6 项。优先修复分享包发布后的取消回执，其次隔离跨任务取消、保留失败原因，最后清理冗余入口。

## 核对范围与判据

- 核对 `src-tauri/src/command_registry.rs` 及 278 个命令的定义、注册组、参数、返回值与生成客户端（app 89、library 133、desktop 56）。61 个无参，216 个命令合计 458 个具名参数（35 个命令共含 46 个 `Option` 参数），1 个用原始请求体。按 Rust → IPC 的类型映射，参数名、外层可选标记和签名类型逐项匹配。256 个签名返回 `Result<…, CommandError>`，其余 22 个单独检查。向临时目录重新生成 358 个类型文件与 24 个命令文件，逐文件比对无差异。生成结果一致仍需检查 Serde 实际载荷。
- 由 `index.html`、`capture.html`、`desktop-menu.html` 的入口追踪动态导入。在内存中用 Rolldown 消除未引用导出，将生成客户端作为外部模块，按 `scripts/check-command-names.mjs:38-57` 的映射反查保留的调用。268 个命令有可达的强类型调用。另有日志直调 2 个、初始化脚本 1 个、E2E 2 个、基准 2 个，余下 3 个见第 10 项。这里的可达性只说明静态引用。
- 对照 28 处 `emit` / `emit_to`、26 个不同事件名、目标窗口、序列化字段、监听器与主题。20 个事件名有前端监听，另 6 个见第 11 项。两端的 23 个基础主题一致，未发现事件名拼错。另核对了 3 条 Channel、二进制请求和浏览页的二进制响应。
- 高危指已写入持久数据但界面误判结果。中危指能打断其他操作、丢失错误类别或把失败当有效状态。低危指当前有兜底、仅影响类型精度或造成维护负担。涉及异步顺序的结论给出可复核时序，不推断发生频率。

用临时目录、真实 SQLite 数据库和合成 PNG 调用 `kinshoko-core`。第 1、12 项直接抽取壳的 `stage_import`、登记闭包和 `coalesce`，以 `ErrorKind` 代替只序列化该字段的壳错误包装（`src-tauri/src/command_error.rs:26-32`）。第 2 项验证了授权代次，第 5 项验证了缺失订阅的错误码，第 9 项检查了默认设置和词表的 JSON。窗口调度按源码追踪，未构建 Tauri 或 GTK，未运行 Windows 窗口。

行号按上述提交从 1 起算。路径前缀 `C/` = `crates/kinshoko-core/src/`，`S/` = `src-tauri/src/`，`I/` = `src/ipc/`，`B/` = `src/bindings/`。

## 取消与提交边界

### 1 · 高危 · 分享包已落盘，迟到的取消仍会让导入静默结束

1. `C/library/share_package/import.rs:135-144` 执行暂存导入。`S/library/share_package.rs:386-415,436-456` 核对暂存目录身份，检查一次取消后将目录改名到目标位置，再复核发布后的身份。按 `S/library/share_package.rs:418` 的约定，发布后登记失败也保留资料库。`C/device_libraries/registration.rs:73-105` 分开检查和登记，只有后者写登记表。
2. 在目录发布后、登记闭包执行前发送同一 `operationId` 的取消。`S/library/verbs.rs:180-192` 将登记排入另一个阻塞任务，`C/session.rs:279-292` 依次执行登记和回执闭包，此时操作仍在表中。`S/library/share_package.rs:46-62,430-435,457-475,497-504` 中，取消命令设置标志，登记闭包返回 `Ok(None)` 并跳过登记。回执闭包经 `S/library/share_package.rs:225-227` 和 `C/error_projection/convert.rs:191-195,229-232` 返回 `fileExportCancelled`。
3. `B/commands/sharePackage.ts:9-11`、`I/sharePackage.ts:39-50` 没有已发布状态。`src/library/useShareTransfer.tsx:45-76` 过滤此码，`src/library/ShareImportDialog.tsx:49-57,74` 也没收到成功回执。新资料库留在磁盘，同目录重试在 `S/library/share_package.rs:372-375` 被 `NotEmpty` 拒绝。

用同一份单图分享包分别导入三个新目录。用 `Library::inspect` 核对身份，用 `DeviceLibraries::libraries` 核对登记。

| 设置取消标志的时点 | 结果 | 目标目录 | 新 ID 已登记 |
| --- | --- | --- | --- |
| 解包后，第 394 行检查前 | `fileExportCancelled` | 不存在 | 否 |
| 第 456 行返回后，第 460 行检查前 | `fileExportCancelled` | 检查所得 ID 与发布时一致，同名重试 `NotEmpty` | 否 |
| 不取消 | 返回 `RegisteredLibrary` | 检查所得 ID 与发布时一致 | 是 |

- [ ] 把目录发布定为不可取消边界。发布前检查取消，发布成功后完成登记，登记失败时明确返回已保存的位置和未登记的原因。禁止按路径盲删已发布资料库。
- [ ] 在 `stage_import` 返回与第 460 行检查之间设置测试屏障。发布前取消应无目标目录，发布后取消应得到已登记结果或可恢复的登记失败，不能静默退出。

### 2 · 中危 · 关闭旧导入预览会撤销下一次打开的授权

`src/library/SealedImportPreview.tsx:39-41,53-60,83-89,129-132` 初始化会话为 `null`，卸载立即发关闭请求，晚到的打开回包还会按 ID 再关一次。`I/workspace.ts:308-316`、`B/commands/imports.ts:18,25` 允许空 ID。`S/library/import_preview.rs:18-25,29-39` 在打开时先取授权，关闭却排到阻塞线程执行。

复核顺序为 A 打开未返回 → A 卸载并排队关闭空 ID → B 取得新授权 → A 的关闭执行。`C/session/permit.rs:86-92,165-183`、`C/session.rs:403-405,422-424` 对 `None` 无条件推进预览代次，`C/workspace/import_preview.rs:114-120` 还会取走任意当前会话。即使 B 尚未建立会话，它的授权也已失效。

**按 ID 关闭也会影响尚未打开的 B。** `C/session/import_preview.rs:19-48,51-54`、`C/workspace/import_preview.rs:144-153,194-208` 在 B 真正打开时才替换 A。在此之前，若 A 已有会话，关闭 A 的 ID 会命中 `revoked == true`，同样推进代次。复用 `crates/kinshoko-core/tests/import_pipeline.rs:295-326,417-466` 建立 A，调用 `begin_import_preview` 取得 B，关闭不匹配 ID 时 `is_grant_current(&b)` 仍为真，紧接着关闭 A 的真实 ID 就变为假。

- [ ] 打开与关闭共用请求 ID，将已安装会话绑定到打开时的代次。清理 A 只撤销 A，只有仍属当前代次时才能推进代次。组件未取得会话时按请求 ID 取消，保留迟到回包的定向清理。分别测试两种顺序，断言 B 仍能读取。窗口关闭和安全模式变化仍须全局撤销并阻止下一块发送。

### 3 · 中危 · 备份文件导出和恢复的取消请求无法标识所属任务

`C/backup/target/package.rs:142-150,213-221`、`C/backup/target/restoring.rs:197-207,240-254` 调用取消检查。`S/backup.rs:51-56,183-193,634-640` 的两个标志跨任务复用。`S/backup/package.rs:63-72,118,132-139` 与 `S/backup/restoring.rs:31-41,54-65,90-99` 在开始时清零，取消命令只把标志设为真。`S/backup/operation.rs:166-179,245-252` 的互斥只限制并发运行。

`B/commands/backup.ts:21-23,28-30`、`I/shell.ts:182-194` 的取消都无参数。`C/backup/plan.rs:90-93`、`C/backup/target/package/view.rs:16-21` → `S/window_events.rs:66` → `B/BackupStatus.ts:23-27`、`B/PackageProgress.ts:6`、`I/shell.ts:231-233` 的两种进度仅含字节数。`src/backup/RestoreProgress.tsx:15-27` 按进度提供取消。

同类任务按「A 结束 → B 开始并清零 → 收到 A 的迟到取消」执行，B 的下一次检查会读到真。恢复越过最后检查后，取消命令仍报成功，原恢复可以正常提交。`I/shell.ts:191` 注释承诺的回滚此时无法兑现。`src/settings/BackupFileSettings.tsx:50-60,122-125` 在收到首次进度前就允许取消。若取消先于 `S/backup/package.rs:68` 的清零操作到达，该请求会被覆盖。

- [ ] 为导出、恢复各自的活动任务分配 ID，随 `backup-status` 发送。取消按 ID 匹配活动任务，区分已请求、已提交和已过期。只用原命令终态确认回滚。测试跨任务迟到取消、提交后取消和首帧前取消。

## 错误投影

### 4 · 中危 · 同是 Channel 发送失败，预览报标签错误，移动资料库报用户取消

| 命令 | Core → 壳 | 前端结果 |
| --- | --- | --- |
| `read_import_preview` | `C/session/import_preview.rs:56-67,85-99` 把发送错误限定成 `CatalogError`。`S/library/import_preview.rs:54-64` 将发送异常包装成 `CatalogError::Io`，经 `C/error_projection/convert.rs:50-55,152-162` 得到 `catalogIo`。 | `B/commands/imports.ts:28`、`I/workspace.ts:339-356` 原样拒绝。`I/commandError.ts:134` 接受此码。`src/library/SealedImportPreview.tsx:77-82,119` 走 `errorText`，`src/i18n/locales/zh-CN/errors/domain.ts:17` 指向保存标签失败。 |
| `move_library` | `S/library/maintenance.rs:111-123,131-147` 首帧发送失败直接报取消，中途发送失败返回 `false`。`C/device_libraries/relocation.rs:196-208,258-266` 将后者也转为取消，`C/error_projection/convert.rs:116-125,128-135` 投影为 `libraryMoveCancelled`。 | `B/commands/maintenance.ts:9-11`、`src/ipc.ts:80-98` 使用独立进度通道和取消令牌。即使没有发取消，若拒绝能送达，`src/library/MoveLibrary.tsx:59-63` 仍会直接关窗。 |

- [ ] 保留发送失败立即停工的行为。预览把传输失败与读取失败分开返回，移动资料库在壳内记录首次发送异常并与显式取消区分。可复用 `S/library/workspace.rs:282-301` 的传输错误处理。修改固定旧错误码的 `crates/kinshoko-core/tests/import_pipeline.rs:568-595`，分别注入首帧、中途断开和真实取消。

### 5 · 中危 · 订阅名单的五条写命令丢失已有的 StoreError 分类

`C/subscription/store/mod.rs:210-223,310-344` 和 `C/subscription/store/roster.rs:12-20,51-79,85-102,116-128` 返回类型化失败。`C/error_projection/convert.rs:331-340` 已有映射，`S/command_error.rs:26-32,58-66,78-88,104-106` 的 `system` 统一发出 `code = "system"`，原错误只剩 `detail` 里的文本。`I/commandError.ts:194-196,365-370` 对 `system` 显示通用说明。用空订阅库执行 `set_options("missing", false, false, None)`，存储返回 `UnknownSubscription`，直接投影得到 `subscriptionUnknown`，`S/subscription/roster.rs:147` 会把它改成 `system`。

| 写命令 | `S/subscription/roster.rs` | `B/commands/subscription.ts` → `I/subscriptions.ts` |
| --- | --- | --- |
| `subscription_add` | 113-121 仅保留重复订阅码 | 37 → 95-96 |
| `subscription_set_options` | 144-147 全部存储失败转系统错误 | 59 → 100-106 |
| `subscription_set_library` | 183-186 同上，另见第 10 项 | 58 → 46-47 |
| `subscription_set_libraries` | 164-171、200-204 仅保留条件写冲突 | 57 → 51-52 |
| `subscription_remove` | 216-223 有预期值时复用条件写映射，无预期值时全部转系统错误 | 51 → 110-111 |

- [ ] 用不存在的 ID 改选项，再分别带和不带匹配 ID 的预期值退订。统一保留 `subscriptionUnknown`。把存储层错误交给 `CommandError::from`，保留必要的冲突日志。将 `S/subscription/error_tests.rs:126-138` 仅测试 `system(error)` 的断言换为实际命令分支测试，同时覆盖 `subscriptionStore` 和 `alreadySubscribed`。

### 6 · 中危 · 订阅状态读取失败仍广播确定的零值

`C/subscription/store/collection.rs:430-438`、`C/subscription/store/mod.rs:410-419` 的计数和退避查询都可能失败。存储已打开后，`S/subscription/mod.rs:278-312,493-499` 用 `unwrap_or(0)` 和 `.ok().flatten()` 消掉失败，命令成功返回，推送路径还会更新托盘并经 `S/window_events.rs:67` 广播同形状态。

`C/subscription/mod.rs:244-261`、`B/SubscriptionStatus.ts:19-27`、`B/commands/subscription.ts:60` 没有失败标记。`I/subscriptions.ts:16-23`、`src/state/subscriptions.ts:35-41` 直接接受，`src/shell/Rail.tsx:69` 隐去角标，`src/subscriptions/checkStatus.ts:21` 无法表示退避未知。开关订阅、取消登录和退出也返回同一状态，见 `S/subscription/mod.rs:503-522`、`S/subscription/login.rs:183-194,292-317` → `B/commands/subscription.ts:36,40,46` → `I/subscriptions.ts:26-29,81-87`。

- [ ] 让状态构造返回可投影的失败。`subscription_status` 查询失败时返回存储码。对已提交的写入单独标明状态刷新失败。推送只在账号和安全模式未变化时沿用上次有效值，触发可重试的失效通知。分别注入两个查询错误，断言镜像不收到伪造的零值。真实零条和无退避仍正常返回。

### 7 · 中危 · 手动收图将明确的保存目标错误压成失败页数

目标文件夹已经删除时，`C/library/save.rs:23-28,76-84,121-128` → `C/library/folders.rs:87-92` 会给出 `UnknownFolder`，`C/error_projection/convert.rs:82` 已支持此码。`S/library/save_destination.rs:17-29,130-151` 将错误返回给 `S/subscription/browse.rs:283-308`，后者按 `C/subscription/check/mod.rs:116-124` 的接口转成字符串。`C/subscription/by_hand.rs:147-171` 又丢掉字符串，与下载失败同计入 `failed`。

`S/subscription/browse.rs:195-209,229-237`、`B/commands/subscription.ts:42`、`B/HandReport.ts:6-22` 和 `I/pixivBrowse.ts:39-46` 仍交付成功回执。`src/pixiv/useCollect.ts:226-235` 只能报告失败页数，不能据此提示重新选择保存目标。

- [ ] 保留已收、已收过和失败计数。给手动收图的目标写入保留类型化原因，在回执中附首个投影失败，目标失效时停止后续同目标写入。用两页作品测试，在第二页写入前删除目标文件夹，断言第一页记录保留、第二页给出 `unknownFolder`。

## 参数和字段

### 8 · 低危 · 三条 pixiv 写命令和一条取图命令的类型允许必然失败的参数

**写入账号。** `B/commands/subscription.ts:42,55-56` 对 `subscription_collect`、`subscription_set_bookmark`、`subscription_set_follow` 都声明 `ownerUserId?: string | null`，`I/pixivBrowse.ts:39-46,74-91` 接受 `undefined`。`S/subscription/browse.rs:149-158,165-174,196-205` 收下 `Option<String>`，但 `S/subscription/roster.rs:65-77` 在写入前对缺值返回 `SourceError::Cancelled`。`C/subscription/pixiv/directory/first_page.rs:7-16` 对空值和其他账号也拒绝。

- [ ] 将三个前端写接口收紧为必填非空账号，在 `src/pixiv/useFeedback.ts:126-136,170-180` 和 `src/pixiv/useCollect.ts:217-226` 先确认会话。保留后端对过期账号的拒绝，并让生成客户端表达写入前提。测试缺值、空值和换号。普通读取 `subscription_browse` 在 `S/subscription/browse.rs:30-32` 确有无账号分支，勿一起收紧。

**缩略图尺寸。** `B/commands/fidelityGate.ts:9` 允许 `what: "thumbnail"` 缺 `px`。`S/fidelity_gate/mod.rs:227-247` 只接受 `("thumbnail", Some(px))`，缺值直接返回 `C/error_projection/kind.rs:483` 的 `UnknownFidelitySample`，到不了要求尺寸的 `C/library/image_api.rs:7`。`I/groups.ts:221-231` 已用联合类型保证实际调用有尺寸。风险限于绕开这层封装直接调用生成客户端。

- [ ] 为 `gate_image` 生成按 `what` 区分的联合类型，缩略图分支要求 `px`，原图和显示图允许为空。补一条缺尺寸的负向类型测试，保留返回字节的适配。

### 9 · 低危 · 设置和词表的 JSON 与 TypeScript 声明不一致

| 实际响应 | Core → 壳 | 绑定与消费 |
| --- | --- | --- |
| 未设置时有 `viewerBackground: null`、`inspectorWidth: null`。TS 允许缺键，却不接受显式空值。 | `C/settings/mod.rs:100,106,258-260`，`C/shortcuts.rs:86-89,106-112,121-135` 仅加 `ts(optional)`。`S/shell.rs:87-101` → `S/commands.rs:17-22`。 | `B/commands/app.ts:27` → `B/ShellSettingsView.ts:39,47` → `I/shell.ts:71`。`src/state/settings.ts:120`、`src/shell/InspectorResizer.tsx:19-26` 均有空值兜底。 |
| `vocabulary` 实际多发 `safeModeScope`。 | `C/library/tags.rs:393-409` 标记仅供核心使用，只有 `ts(skip)`。`S/library/tag_commands.rs:107-119` 原样返回。 | `B/commands/tags.ts:42` → `B/Vocabulary.ts:8-16` → `I/tagsAndSearch.ts:26-27` 没有该字段。 |
| `VocabularyTag`、`CatalogTag`、`LibraryTagMapping` 的 `sourceNames` 在输出中总有数组，空时为 `[]`。 | `C/library/tags.rs:366-380`、`C/tag_catalog.rs:143-159,180-205,237-243` 的 `serde(default)` 只解决反序列化缺值。`S/library/tag_commands.rs:8-18,107-119`、`S/library/names.rs:13-23`。 | `B/VocabularyTag.ts:17`、`B/CatalogTag.ts:14`、`B/LibraryTagMapping.ts:15` 都允许省略。`B/commands/tags.ts:32,41-42` → `I/workspace.ts:41-46`、`I/tagsAndSearch.ts:26-27`。 |

- [ ] 设置保留现有 JSON 形状，去掉两处 `ts(optional)`，消费端需要 `undefined` 时在边界归一化。词表若保持核心私有则同步跳过序列化。对仅出站的标签视图声明必有数组，旧数据读取继续接受缺键。分别断言键不存在、值为 `null` 和空数组，再重导绑定。

## 可精简的入口和事件

### 10 · 低危 · 三个已注册命令靠未使用的封装通过名称检查

`scripts/check-command-names.mjs:109-122` 统计出现过的调用，未检查封装是否有调用方。以下三个名字均可从注册表追到封装，沿产品入口反向追踪时中断。

| 命令 | Core → 壳（登记行指 `S/command_registry.rs`） | 前端证据与删除边界 |
| --- | --- | --- |
| `edge_hide` | `C/desktop/edge.rs:118`、`C/settings/preferences.rs:92` → `S/desktop/edge.rs:120-129`、`S/desktop/mod.rs:377-390`，登记 285 | `B/commands/desktop.ts:24,48` → `I/desktop.ts:98-101`。保留 F4 和 `src/desktop/PinMenu.tsx:105-106` 的 `edgeHide` 动作，它经 `I/desktop.ts:148-149` → `S/desktop/pins/menu_actions.rs:182-185`。 |
| `palette_fill_cancel` | `C/session/palette_task.rs:154-158` → `S/library/colors.rs:86-95,109-115`，登记 114 | `B/commands/colors.ts:16,26` → `I/colors.ts:63-65`，仅 `I/colors.test.ts:72-81` 调封装。保留 `S/lib.rs:171`、`S/updater.rs:146` 直接调用的 `stop_palettes`。 |
| `subscription_set_library` | `C/subscription/store/roster.rs:85-102` → `S/subscription/roster.rs:176-191`，登记 76 | `B/commands/subscription.ts:58,93` → `I/subscriptions.ts:46-48`。实际写入走 `src/pixiv/libraryWrites.ts:28` → `I/subscriptions.ts:51-52` → `S/subscription/roster.rs:195-205` 的复数命令，保留登记 75 和核心条件写。 |

- [ ] 同步移除这三个命令的壳入口、登记项、前端封装和过时模拟（如 `src/pixiv/PixivSubscribe.fixtures.tsx:281`），再生成客户端。按入口可达性补检查，继续单列 `S/file_drop.js:15` 的 `file_drop_ack`、`e2e/save-destination.mjs:150,387` 的 `switch_library` 与 `pin_clipboard`、`benchmarks/wall/native.mjs:53,135` 的 `workspace_select_all` 与 `workspace_selection_chunk`、`src/runLog.ts:18` 和 `src/startupTiming.ts:17` 的两条日志直调。

<details>
<summary>复核第 10 项 · 从三个 WebView 入口列出没有强类型调用的 10 个命令</summary>

在基线根目录安装锁定依赖后执行。输出包含表中的 3 个命令及上面单列的 7 个入口。仅在内存中生成代码。

```sh
node --input-type=module <<'JS'
import { rolldown } from "rolldown"
import { generatedCommandMethods } from "./scripts/check-command-names.mjs"
const build = await rolldown({
  input: ["src/main.tsx", "src/entries/capture.tsx", "src/entries/desktop-menu.tsx"],
  external: id => !/^[./]/.test(id) || /\.(css|svg|png|woff2)$/.test(id) || id.endsWith("/bindings/commands")
})
const { output } = await build.generate({ format: "es" })
const js = output.filter(c => c.type === "chunk").map(c => c.code).join("\n")
for (const [domain, methods] of Object.entries(generatedCommandMethods())) {
  for (const [method, {name}] of Object.entries(methods)) {
    if (!js.includes("." + domain + "." + method + "(")) console.log(name)
  }
}
await build.close()
JS
```

</details>

### 11 · 低危 · 六个兼容广播没有产品直接监听器

`S/window_events.rs:18-27,89-118,131-153` 先发主题，再按通知发单独事件。核对 `I/stateEvents.ts:17-51,206-212` 与所有直接监听后，以下六个独立广播没有产品监听器。主题订阅接收的是 `state-changed` 载荷，即使字符串相同也不会订阅同名事件。

| 单独事件 | Core 依据与壳通知来源 | `S/window_events.rs` 发送行 / 主题行 | 产品端 |
| --- | --- | --- | --- |
| `writable-library` | `C/library/types.rs:18-23`、`S/library/access.rs:145-154` | 27 / 95 | `I/stateEvents.ts:30` 只声明主题。保留 `S/library/workspace.rs:55-76` 的内部唤醒。 |
| `application-settings-restored` | `C/library/rating.rs:145-152`、`S/library/settings_backup.rs:156-159` | 43 / 99 | `src/state/desk.ts:48,68,79` 用 `settings-restored`。保留 `I/tagsAndSearch.ts:81` 监听的另一个布尔事件。 |
| `reference-groups` | `C/reference_groups/mod.rs:271`、`S/desktop/groups.rs:29-40` | 46 / 100 | `src/state/desk.ts:27-30,55-58` 按主题读名单。 |
| `desktop://desk-changed` | `C/reference_groups/desk.rs:154`、`S/desktop/mod.rs:209-219` | 47 / 101 | `I/stateEvents.ts:37` 只声明 `desk`。保留 `S/desktop/events.rs:38-45` 的内部处理。 |
| `capture-history` | `C/desktop/history/collection.rs:159`、`S/desktop/events.rs:153-157` | 60 / 102-109 | `src/state/desk.ts:39-50` 按主题重读。 |
| `update-channel-changed` | `C/app_shell.rs:74`、`S/updater.rs:205-213` | 70 / 115 | `src/state/update.ts:17-26` 只用 `update-channel` 主题。 |

- [ ] 先核实仓外兼容承诺，逐个撤下无人监听的单独广播。保留主题与内部通知。同步调整 `S/window_events.rs:316-324,380-403`、`S/desktop/move_commands/tests.rs:179-211` 的兼容断言，改验每次提交只发一次对应主题通知，已订阅的镜像只重读一次。

### 12 · 低危 · 分享包导出最后一帧字节已满，文件数少一

`C/package/writer.rs:149-159,195-197` 写完每块就调回调。`C/library/share_package/export.rs:217-246,282-290` 在末块先报满字节，校验通过后才把文件数加一。`S/library/share_package.rs:17-38,64-81,136-139` 只按整数百分比去重。实际导出一张 132 字节的 PNG，core 在 `(doneBytes, doneFiles) = (132,0)` 后又回调三次 `(132,1)`。`coalesce` 只送出 `(0,0)` 和 `(132,0)`，故末帧仍为 0/1。

`B/commands/sharePackage.ts:10` 的导出命令返回空值，进度走 `share-package-progress`。`C/library/share_package/mod.rs:79-91`、`B/ShareProgress.ts:6`、`I/sharePackage.ts:8-12,53-55` 均声明文件计数。`src/library/useShareTransfer.tsx:28-36,79-95` 当前只显示字节，不能据此断言文件丢失。

- [ ] 把 100% 留给文件数也已完成的回调，每次回调仍先查取消。扩充 `S/library/tests.rs:778-805`，让最后一块与计数递增分两次报告，断言最终 1/1、同帧不重复、取消仍即时生效。成功仍以命令返回为准。

### 13 · 低危 · 25 处零参数封装只转调同名客户端方法

在 `src/ipc.ts` 和 `src/ipc/` 的非测试代码中，只计零形参函数直接返回 `commands.<domain>.<method>()` 或同形箭头表达式，得到 25 处同名透传。先处理下表五个查询。插件前缀、返回类型和错误转换已由 `B/commands/client.ts:9-16` 和 `I/invoke.ts:5-11` 处理。

| 查询 | Core → 壳 | 生成绑定 → 手写封装 |
| --- | --- | --- |
| `reference_groups` | `C/reference_groups/mod.rs:271` → `S/desktop/groups.rs:34-40` | `B/commands/groups.ts:26` → `I/groups.ts:30-32` |
| `desk_reference_groups` | `C/reference_groups/desk/lists.rs:41` → `S/desktop/desk_commands.rs:119-122` | `B/commands/groups.ts:16` → `I/groups.ts:43-45` |
| `capture_history` | `C/desktop/history/collection.rs:159` → `S/desktop/history_commands.rs:15-23` | `B/commands/desktop.ts:14` → `I/desktop.ts:173-175` |
| `save_memory` | `C/device_libraries/save_memory.rs:11` → `S/library/registry_commands.rs:57-62` | `B/commands/library.ts:34` → `src/ipc.ts:38` |
| `registered_libraries` | `C/device_libraries/registration.rs:26` → `S/library/registry_commands.rs:121-132` | `B/commands/library.ts:27` → `src/ipc.ts:70` |

- [ ] 按 `src/state/update.ts:17-20` 的现有用法，先把 `src/state/desk.ts:28,40,56` 的三个读取改成显式零参调用生成方法，再迁移其余调用点和模拟，确认无引用后删包装。不要把镜像键作为命令参数传入。保留有事件订阅、Channel、解包和参数转换的适配器。


<details>
<summary>其余 20 处零参数透传的逐条位置</summary>

只精简前端透传层。取走待办、导入剪贴板、清理截图、取消登录和退出等操作仍有副作用，不得改成自动重读或合并请求。

| 命令 | Core 方法或载荷 → 壳 | 生成绑定 → 手写封装 |
| --- | --- | --- |
| `discover_eagle_libraries` | `C/library/eagle_discovery.rs:87` → `S/library/import_commands.rs:154-157` | `B/commands/imports.ts:20` → `src/ipc.ts:230-232` |
| `safe_mode` | `C/safe_mode.rs:85` → `S/library/search_commands.rs:42-45` | `B/commands/library.ts:33` → `I/tagsAndSearch.ts:120-122` |
| `inspect_tag_catalog` | `C/workspace/catalog_views.rs:7` → `S/library/tag_commands.rs:8-19` | `B/commands/tags.ts:32` → `I/workspace.ts:41-43` |
| `plan_legacy_names` | `C/tag_catalog/migration.rs:103` → `S/library/name_migration.rs:19-42` | `B/commands/tags.ts:33` → `I/workspace.ts:229-231` |
| `import_tasks` | `C/workspace/import_preview.rs:327` → `S/library/save_destination.rs:260-265`、`S/library/import_preview.rs:69-76` | `B/commands/imports.ts:24` → `I/workspace.ts:246-248` |
| `frozen_screen` | `C/desktop/types.rs:48` → `S/desktop/capture/mod.rs:415-427` | `B/commands/capture.ts:15` → `I/desktop.ts:24-26` |
| `clipboard_has_image` | 仅壳读取剪贴板格式 → `S/desktop/image_actions.rs:127-139` | `B/commands/desktop.ts:16` → `I/desktop.ts:89-91` |
| `stage_clipboard_import` | `C/library/clipboard.rs:100` → `S/desktop/image_actions.rs:172-181` | `B/commands/desktop.ts:29` → `I/desktop.ts:94-96` |
| `desktop_menu` | `C/desktop/menu.rs:127` → `S/desktop/mod.rs:348-351`、`S/desktop/menu.rs:252-257` | `B/commands/desktop.ts:22` → `I/desktop.ts:125-127` |
| `take_open_request` | `C/desktop/menu.rs:138` → `S/desktop/mod.rs:342-345` | `B/commands/desktop.ts:32` → `I/desktop.ts:158-160` |
| `take_collection_request` | 仅壳消费待办 ID → `S/desktop/events.rs:168-171`、`S/desktop/mod.rs:372-375` | `B/commands/desktop.ts:31` → `I/workspace.ts:257-259` |
| `clear_uncollected_captures` | `C/desktop/history/undo.rs:85` → `S/desktop/history_commands.rs:40-49` | `B/commands/desktop.ts:15` → `I/desktop.ts:208-210` |
| `shell_settings` | `C/shortcuts.rs:121` → `S/commands.rs:17-22` | `B/commands/app.ts:27` → `I/shell.ts:71` |
| `double_click` | 仅壳读取系统设置 → `S/commands.rs:155-178`、`S/desktop/win32/mod.rs:224` | `B/commands/app.ts:16` → `I/shell.ts:105-107` |
| `subscription_status` | `C/subscription/mod.rs:244-261` → `S/subscription/mod.rs:493-500` | `B/commands/subscription.ts:60` → `I/subscriptions.ts:17-19` |
| `subscriptions` | `C/subscription/store/mod.rs:229` → `S/subscription/mod.rs:533-537` | `B/commands/subscription.ts:63` → `I/subscriptions.ts:36-38` |
| `subscription_cancel_login` | `C/subscription/mod.rs:244-261` → `S/subscription/login.rs:183-195` | `B/commands/subscription.ts:40` → `I/subscriptions.ts:81-83` |
| `subscription_logout` | `C/subscription/mod.rs:244-261` → `S/subscription/login.rs:292-317` | `B/commands/subscription.ts:46` → `I/subscriptions.ts:85-87` |
| `gate_plan` | `C/fidelity/gate.rs:276` → `S/fidelity_gate/mod.rs:196-210` | `B/commands/fidelityGate.ts:11` → `I/groups.ts:211-213` |
| `gate_pins` | `C/fidelity/pin_gate.rs:98` → `S/fidelity_gate/mod.rs:213-223` | `B/commands/fidelityGate.ts:10` → `I/groups.ts:216-218` |

</details>
