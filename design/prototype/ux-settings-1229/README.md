# ux-settings · 找回指定日期的图库

**选了 21 日，就让结果明确写出 21 日。** 自动备份的最新日期仍然可以是 26 日。恢复成功后，位置、新图库名和核对结果留在一起，上次选错位置的红字消失。原图和命令均来自真实 React 界面配合假数据。没有真实文件读写或真实备份成功的证明。

[低分辨率总览](overview.html)　[全部截图与尺寸](images.md)　[完整源码差异](ux-settings.patch)　[复现脚本和假数据](replay.cjs)

| 改前 | 改后 |
| --- | --- |
| [![恢复成功后仍要求换位置](preview/before-20-result.png)](before/20-result.png) | [![成功结果显示实际日期和新位置](preview/after-20-result.png)](after/20-result.png) |
| [![长名字把两行日期都挤掉了](preview/before-09-long.png)](before/09-long.png) | [![完整日期与图库名称首行对齐](preview/after-09-long.png)](after/09-long.png) |

## 先看 3 处

1. **重试后的反馈有错。** 图 17 至 20。第一次把恢复位置选到自动备份文件夹里面，红字合理。换到 D 盘后，旧版在写入中、取消后、核对成功后都还让人换位置。画师可能再恢复一份。两个入口都复现。原型把失败原因放进日期所在的设置行，重试、重新打开或更换来源时清理本行错误。另一个操作报出的备份盘空间不足仍能保留。未改取消或写入机制。
2. **结果容易认错日期。** 图 24。「上次备份」在右侧显示 26 日，点 21 日后，原版成功回执只说核对一致。现在绿色对勾上方写「恢复自 12月21日 09:30 的备份」。按本次回执编号查本次列表，保留记录时区。找不到编号就不标日期。没发现点 21 日却提交 26 日的情况。
3. **长名称会挡住日期。** 图 09、25、26。最小窗口下「各图库能恢复到」有 262 CSS 像素，旧两列共占 540，两个日期从第 445 像素才开始。现在长名字换三行，时间紧靠各自首行右侧，列宽合计 262。桌面同一列表从 540 收到 528。代价是纵向多两行，较早日期可能要往下滚。未缩小字号或省略名字。

**仍会困惑的地方。** 图 14 在等待日期时看起来像尚未操作。图 15 的日期按钮没有常显说明下一步是选存放位置，手动来源路径没有留在列表里。图 21 只有一份完整记录时，选来源后直接选目标，取消就回到原页。实际系统选框能否帮助区分来源与目标，要在 Windows 再看。取消写入回到日期列表，没有另弹成功或失败提示。此次不改选框、单日期直达、加载状态、提交后撤销或顶层交互。

**纯视觉判断。** 在图 01 上，深色「存为文件」先被看到，恢复的两个按钮留在第二行。「恢复为新图库，不覆盖现有」比另加一道确认更有帮助。图 05 单文件预览上方先放存放位置，图 30 矮窗底部的灰色恢复按钮仍可见。图 08 分享前，安全模式隐藏图片也会导出，用整行橙色提示，比两个可选项醒目。这些布局都保留。

## 核对过程

本次从云端 Yukk1No/kinshoko 的 `git fetch origin main` 取得 **41a40afc7d9dd808114535515678c30e6657e065**。开始时原工作区干净，未见同名本地或远端分支。独立 worktree，分支 `proto/astra-settings-1229`。查到的开放 PR 文件未命中本次设置代码，云端没有 Vercel CLI，无法确认 Board 占用。没有写 Board、发外部消息、建 PR 或改主线。未收到可核实模型、档位的原生回执。

- 设置恢复行 2/2 已实际点过。沿 `useSnapshotRestore` 找到手动和历史两个调用点。再向下找 `useSnapshotRestoreSession`，加上导入卡后是 2/3 做了浏览器操作。导入卡在 `src/library/ImportCards.tsx:89–145` 使用自己的提示和完成回调，不走设置回执。按范围未实际操作这张卡、首次建库、拖入文件、系统双击或常规图片导入。注册表无直接恢复快捷键。
- 本次范围 12/12 个动作入口已点击或用键盘操作。按 `BackupFileSettings`、`ApplicationSettingsBackup`、`BackupSettings`、侧栏图库菜单可发起的动作枚举，对照 IPC 反查调用者。重复日期、勾选项、确认与取消按所属动作计。此分母不代表全应用恢复入口，也不表示每个动作测了所有组合。

| 入口 | 实测和命令 |
| --- | --- |
| 1 存为文件 | 取消另存没有导出。取消勾选第二库后 `export_backup_file` 只带 L1，文件为 E:/工作.ksk。 |
| 2 选文件 | `open_package` → `plan_restore_names` → `restore_backup_file`。取消「雨景」「练习」，只交 A，组为空，偏好不替换。目标 D:/找回的图库。取消选位置时恢复仍禁用，退出回到选文件。 |
| 3 选文件夹 | `backup_source_snapshots` 与 `restore_backup_source` 同用 F:/外接盘/冬季参考备份。点 21 日，编号 `20261221-093000-abcdef`，目标 D:/找回的图库。取消选位置不发恢复。 |
| 4 偏好设置恢复 | 读取 F:/偏好.kinshoko-settings，取消不写。另一次确认替换只发模拟 `restore_application_settings`，路径及预览指纹相同。 |
| 5 进阶选项读取 | 输入另一份假路径，`preview_application_settings` 后取消，未再替换。 |
| 6 偏好设置导出 | 取消没有写入，另选 E:/新偏好.kinshoko-settings 后仅有一条 `export_application_settings`。 |
| 7 开启 | 首次取消未提交，第二次 `set_backup_target` 指向 E:/每日备份。 |
| 8 更换 | 取消仍用原目录。选 G:/新位置后旧历史和位置错误收起。 |
| 9 备份范围 | 切到所选图库，空格选工作参考，`set_backup_selection` 只带 L1 并保留关联选项。 |
| 10 立即备份 | `start_backup` 一次，模拟进度 3/10 时按钮禁用。未等待真实计划执行。 |
| 11 历史 | `backup_snapshots` → `restore_backup`。同一编号、目标，命令不带来源参数，壳从计划取得。空历史有说明，取消目标没有写入。 |
| 12 导出图库 | 侧栏「工作参考」的操作菜单。取消保存位置后来源链接仍未选中。再提交 `export_share_package` 指定 L1、F:/分享.ksk，保留备注、不带来源链接。 |

另外测试了选择新来源后旧列表迟到、双击日期两次取消、Esc 退出选库、Tab 到第二个日期再用 Enter、失败换位置、写入中取消后重新选择。模拟 `cancel_restore` 一次，随后返回 `restoreCancelled`。只验证前端收到回执后的行为，不推断真实回滚、磁盘内容、恢复后文件可用性或实机焦点。假预览的容量和数量是分场景样例，与背景色块数量无关，不用来判断数据一致性。

## 代码、删除和回退

- 基线 `src/settings/SnapshotRestore.tsx:40,158–189,217,282,320,375–381`。选目标、发恢复与上报错误分开。手动页 `BackupFileSettings.tsx:48–49,91,154` 和自动页 `Backup.tsx:69,88,269,320,375` 过去把错误留在父级。日期重试不会再执行选择来源的清理。
- 原型 `src/settings/SnapshotRestore.tsx:183,195,298–316,340–341,370–381`。移除把日期读取和恢复错误直接交给外层的做法，按行显示。保留进度和补登记自己的处理。完成状态只增加用于显示的时间。没有更改恢复请求、来源绑定、后端命令或公共组件。
- `src/settings/settings.css:798–813` 去掉第一列固定按最长名字撑开的规则，允许收窄和断行，日期列保留完整宽度。两份 `src/i18n/locales/{zh-CN,en}/backup.ts` 只加一句。`src/settings/Backup.test.tsx:392–442` 覆盖两个入口。无文件删除。
- 对照 `src/ipc/shell.ts:190–206,260–266`，`src-tauri/src/backup.rs:571–646`，`src-tauri/src/backup/package.rs:58,220`，`crates/kinshoko-core/src/backup/target/files.rs:354–369` 及 `source.rs:57,226`。单文件在 `src/backup/BackupFileRestore.tsx:164–198`。偏好在 `src/settings/ApplicationSettingsBackup.tsx:43–72`。分享在 `src/library/WorkspacePane.tsx:284,307`、`src/library/ShareExportDialog.tsx:41–50`。按 ADR 0018、0019、0021 区分单文件、自动历史、分享。这里只读 Rust。
- 公开交付以本报告所列基线为父提交。完整产品补丁只包含这五个文件，在原型干净副本反向应用补丁即可回退显示与回归测试，不涉及数据迁移。

## 怎样重拍

在该云端仓库的独立干净副本中运行。基线副本也需将本目录的 `replay.cjs` 放在仓库根或其子目录下。云端已有 Node 24.22.3、Playwright 1.62.1、Chromium 156.0.8078.79 和 Noto CJK。项目依赖用 `npm ci --ignore-scripts --no-audit --no-fund`，不改锁文件。复现脚本使用系统命令 which 查找 chromium。不要接入桌面客户端。

```sh
# 对应基线
node replay.cjs before
# 对应已应用完整补丁的副本
node replay.cjs after
```

每次只跑一个命令。在根目录执行，如脚本在子目录，替换脚本相对路径。独立入口自行启动仓库的 Vite 配置，严格使用 127.0.0.1:16739，若被占用就退出。只访问 `/design/prototype/main-window-material/?variant=now&deep&bar=0`，夜间加 `theme=dark`。每次创建新 profile 和新截图目录，结束关闭浏览器和 Vite。脚本在页面里补充假回复，复用仓库的文件预览和重名规则样例，不拉取图片。before 断言旧问题仍能复现，after 断言问题消失并增加取消、独立错误和偏好路径检查。

本次实测先由 Vite CLI 启动服务，再在同一个无头浏览器里分步交互，最后在原浏览器运行整理后的脚本主体。脚本独立启动外壳做过语法检查，没有另启第二个浏览器。时区为上海，日期按记录偏移显示，跨年会显示年份。主窗口分别为 1280×800、640×480（仓库最小值）、840×520，设备比例 2。低分辨率图只将对应 PNG 等比缩到 640×480。所有局部均由 Playwright 直接截取真实元素。未用仿画、拼接或 DOM 测量代替肉眼看原图。

## 检查与证据边界

- 两个定向用例先因成功后还留有红字失败，修复后通过。再加恢复来源日期断言，两例又因缺少所选日期失败，补上回执后均通过。命令为 `npm run check -- src/settings/Backup.test.tsx -t 同一天改选位置`。
- 最终代码另跑 `npm run check -- src/settings/Backup src/settings/SettingsPanel.restore src/settings/SettingsPanel.test src/backup/ src/library/ImportBar.backup src/library/ShareExportDialog src/i18n/backup.en src/i18n/terms src/ipc/errorTextUsage src/ui/popupWizard.guard --maxWorkers=1`，205/205 通过。
- `npm run typecheck`、`node scripts/check-command-names.mjs`（271 个命令，268 处调用）、`node_modules/.bin/biome check --colors=off`（1452 个文件）、源码差异的 `git diff --check` 均通过。用基线建立临时索引后正向应用补丁，生成的 Git 树和源码提交完全相同，反向检查也通过。
- Impeccable context 读到 PRODUCT.md，没有 DESIGN.md。按 polish 流程核对当前样式、错误状态和焦点。第一轮 detect 报 1 条警告，退出码 2，位于原有设置页签的 3 px 选中指示条（settings.css:160）。已在基线核对，未改共享导航。增加日期文案后没有重复跑 detect。
- 未运行不带过滤条件的 `npm run check`，它会纳入 `scripts/settingsRow.rendered.test.mjs` 等 CDP 脚本。未运行 Rust、打包、Windows 真机或真实文件测试。未验证网络盘、真正的磁盘写入、异常断电、重新启动、撤回已写入文件、系统对话框标题及读屏播报。
- 从命令返回值归因。控制台监听 warning、error 与 pageerror，检查样例的 missing 集合。最终截图路径没有未模拟命令或页面异常。前期模拟缺少写入进度时取消按钮不显示，补入 `restoring` 后才检查取消。定位器被标签挡住、把导出成功轻提示也匹配成对话框、跨年名称带年份导致定位失败，均是调查脚本问题，已修正并重跑。
- 肉眼逐张打开了两版 10–20 的 2× PNG。图 16 键盘焦点在第二个日期，图 17 换位置提示就近出现，图 18 写入中仅可取消本次恢复，图 19 回到日期列表，图 20 在同一屏看到日期、12 张原图核对结果和新位置。另核对 09、24、25 及 09-detail、20-detail 两版原图。31、32 补测跨年与无空格长名称，确认提交 2025 年的编号。额外模拟回执编号不存在，页面没有误标日期。总览在原无头浏览器载入 12 张小图并点开原图。改前 28 张、改后 34 张，包含元素局部，另有 12 张等比预览。
- 本次浏览器、驱动和 Vite 已退出，临时 profile 已回收，端口不再监听。
