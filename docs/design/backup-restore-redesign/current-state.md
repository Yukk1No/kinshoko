## 现状与证据

### 今天能走通的路径

1. **备份。** 设置 → 备份 → 图库 → 备份位置 → 选择文件夹。默认包括本设备全部登记的资料库及参考组。可改为所选图库，切换是否带上关联参考组引用的整份外库，查看预计总量、新增量和未覆盖内容。点「备份」或等到期自动执行。一次性点「备份」也沿用持久位置和范围。只有部分库可读时，成功发布的时间点仍可能列有跳过项。[设置页](../../../src/settings/Backup.tsx) · [范围计算](../../../crates/kinshoko-core/src/backup/scope.rs)
2. **恢复。** 在设置同页点「恢复图库 → 选择备份…」仍调用 `backup_snapshots` 列计划位置里的可读快照；未配置时该命令报无目标，点某个日期才选择新资料库的存放处。另一条路是通过普通导入选择或拖入可识别的旧备份目录，也包括画师手动压成 ZIP 的备份文件夹（降级兼容）：导入卡只有一份快照时直接恢复，多份快照时列出日期按钮，`restore_backup_source` 按所选日期从文件夹或 ZIP 恢复。多文件普通导入会分开处理散图；备份树不会拆成散图入库。[设置的日期选择](../../../src/settings/Backup.tsx#L326) · [导入预检](../../../src/library/ImportBar.tsx#L198) · [恢复卡](../../../src/library/ImportCards.tsx#L50) · [恢复命令](../../../src-tauri/src/backup.rs#L387)
3. **分享。** 分享参考组已有成熟路径：在参考组面板选组 → 导出参考组包 → 存一个 `.kinshoko-group`；接收方在参考组面板导入，明确保存目标并选择文件，得到一个新组。它携带所用原图、组内截图、摆放及相关整理信息，按字节相同复用原图。分享整库或文件夹没有对应的自足包入口。今天要保留整库结构，可以做一次范围收窄的内容备份，手工复制整套目录，再让接收方恢复；既可能随带旧日期、删过的图和无关外库，也容易漏共享原图。复制一个日期目录或单独传图片都不能可靠交付整库。[参考组面板](../../../src/desktop/DeskGroupsPanel.tsx#L188) · [参考组包](../../../crates/kinshoko-core/src/reference_groups/package.rs) · [旧目录导入样例](../../../crates/kinshoko-core/tests/backup_import.rs)
4. **换机。** 旧机做图库备份，再到偏好设置区导出 `.kinshoko-settings`；搬完整备份树和设置文件。新机安装程序、恢复内容到新位置，再读取设置包、核对替换范围、确认，必要时重启和重新登录。即便复制 exe 旁的整个 `data`，画师自己选择位置的资料库也可能还在别的盘。原登记路径、登录态和新机环境需要分别处理；现有两个恢复入口没有一份统一的结果清单。[设置备份界面](../../../src/settings/ApplicationSettingsBackup.tsx) · [便携数据根 ADR 0009](../../adr/0009-portable-data-root.md) · [凭据 ADR 0017](../../adr/0017-pixiv-credential-dpapi.md)

### 当前究竟存了什么

```text
<exe>/data/backup.json                             本机计划与最近结果
<选择的备份位置>/kinshoko-backup/
  originals/<哈希前两位>/<SHA-256>                  多个日期共用的原图
  snapshots/<快照 ID>/manifest.json                范围、时间、依赖、摘要、跳过项
                     /libraries/<库 ID>/library.sqlite
                     /groups/<组 ID>.json
                     /groups/<组 ID>.captures/<截图文件>
  snapshots/<快照 ID>.incomplete/                  尚未发布
```

| 数据与版本 | 当前行为与边界 |
| --- | --- |
| 内容快照 | 清单标记 `kinshoko.backup`、版本 1。数据库用 SQLite Online Backup 取得一致副本，从这份副本列原图并持有原文件租约。含回收站原图、文件夹和成员关系、标签决定、备注、分级、来源等；库内存储的索引和占位图也随数据库进入副本。应用级纯标签定义补入副本，旧库内的应用偏好另作清理。正式缩略图磁盘缓存、模型及其他库外可重建索引没有独立备份条目。参考组 JSON 与其自带截图另存，单独的截图历史、桌面收藏次序、订阅数据库不在此清单。 |
| 恢复 | 校验库数据库、标签定义、组文件和截图，恢复到新身份，保存来源映射，组指向恢复出的库，检查原图字节及整理信息。文件夹与手动 ZIP 两种来源共用同一恢复管线；ZIP 的数据库快照先落入本批暂存，原图流式写出。已有目录重名时避让。暂存与恢复日志只拥有本批新对象。核心完成后应用壳另行登记库，这两个阶段之间仍是新设计要覆盖的失败边界。 |
| 旧格式 | 早期 v1 无 `databaseKey` 时读 `library.sqlite`，缺组内截图列表按空；旧错误可以是文字，新错误是结构化代码。读指定清单会区分格式、较新版本和损坏；当前历史枚举只给可读清单，目录列举失败也可能表现为无条目。不会把 `.incomplete` 算作可恢复日期。 |
| 参考组包 | `.kinshoko-group` 是不压缩的 ZIP，里面有清单、去重原图和可选截图。读 v1–4；当前按标签定义、截图、无名组等特性选择写出的版本。接收方按包来源分层写入整理信息。已有导入允许“内容已写、标签定义或新组尚未发布”的分项失败，重试与全盘回滚是两种不同的行为。 |
| 偏好设置 | `.kinshoko-settings` 是版本 1 的 JSON，含程序设置和统一标签目录的便携快照，如快捷键、安全模式、名称偏好、分组、个人近似规则。读取预览与确认间用 SHA-256 指纹防换包，替换有持久回退日志。内容恢复不替换这些偏好。此包不含资料库原图、设备登记表、模型文件、pixiv 登录凭据。 |
| 调度和保留 | 选定目标后，按本地日期每天一次，每分钟检查是否已空闲 10 分钟；关闭主窗口也检查，托盘退出会等正在执行的操作。失败后自动重试至少隔 30 分钟。通常留最近 7 个有快照日期各一份，另外留更早 4 个有记录的周各一份。有库离线时可另外保住该库的恢复点；清单读不了时保护可能仍被引用的原图。 |

实现依据：[备份目标与清单](../../../crates/kinshoko-core/src/backup/target.rs) · [清单读取](../../../crates/kinshoko-core/src/backup/target/files.rs) · [库快照](../../../crates/kinshoko-core/src/library/backup/snapshot.rs) · [原图与内容定义](../../../crates/kinshoko-core/src/library/backup.rs) · [占位图 ADR 0015](../../adr/0015-placeholders-in-library-db-and-held-readers.md) · [恢复发布与核对](../../../crates/kinshoko-core/src/backup/target/restoring.rs) · [恢复登记](../../../src-tauri/src/library/access.rs#L231) · [保留与清理](../../../crates/kinshoko-core/src/backup/target/prune.rs) · [计划](../../../crates/kinshoko-core/src/backup/plan.rs) · [调度](../../../src-tauri/src/backup.rs) · [设置包](../../../crates/kinshoko-core/src/application_settings_backup.rs)

### 入口与命令对照

| 界面 | Tauri 命令 | 核心责任 |
| --- | --- | --- |
| 设置 → 备份 → 图库 | `backup_status`、`set_backup_target`、`set_backup_selection`、`backup_preview`、`start_backup` | `backup/{plan,scope,target,retention}`，壳层 `backup/operation` 协调互斥 |
| 设置恢复、文件夹与降级 ZIP 识别 | `backup_snapshots`、`restore_backup`、`import_backups`、`backup_source_snapshots`、`restore_backup_source`、`pick_folder` | `target_of` 定位旧布局，`BackupSource` 统一文件夹与手动 ZIP 读取及恢复；壳层登记 |
| 参考组面板 | `export_reference_group_package`、`import_reference_group_package` | `reference_groups/{package,packages}` 管成员与组内截图，`library/package` 写入库 |
| 设置 → 备份 → 偏好设置 | `pick_application_settings`、`export_application_settings`、`preview_application_settings`、`restore_application_settings` | `application_settings_backup` 管校验、替换与回退，壳层处理生效 |
| 顶栏导入图片、文件夹或 Eagle | `pick_files`、`pick_folder`、`import_contains_eagle`、`discover_eagle_libraries`、`start_import`、`import_tasks`、`cancel_import` 等 | 图片导入按保存目标创建任务；Eagle 迁入后由本库独立管理。保留原有入口及删除、重导规则。 |

命令表：[图库备份](../../../src/bindings/commands/backup.ts) · [偏好设置](../../../src/bindings/commands/settingsBackup.ts) · [参考组](../../../src-tauri/src/desktop/groups/package.rs) · [普通导入](../../../src/bindings/commands/imports.ts) · [Eagle 范围 ADR 0001](../../adr/0001-eagle-import-boundary.md)
