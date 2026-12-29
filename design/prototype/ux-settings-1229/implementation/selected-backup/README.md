# 设置恢复 · 所选备份

[PR #1562](https://github.com/Yukk1No/kinshoko/pull/1562) 的二次复核。此目录仅放合成数据、复拍脚本与原图。

- `before/` 使用 `e531903e03150d3234becc66409ace30425883f0` 的界面。拍摄时新增的失败测试不参与应用渲染。
- `after/` 使用 `c53486b679f7c7ddda5e7999ecb1d4d03ff2cb58` 的界面。
- [上轮记录](../README.md) 比较 `48b4ac36` 和 `e531903e`。上轮成功提示仅代表当时的版本。以本目录的 `after/` 核对本次文案。

## 日期的来源

正常路径中，成功回执只有编号。编号与本次选择一致，且在当时来源中能找到唯一可靠记录，才把列表时间标为“所选备份”或“Selected backup”。本年省略年份，往年带年份。截图里两份都在 10 月 5 日 08:00，分别属于 2026 年和 2025 年。选择后者，提交的编号为 `20251005-080000-abcdef`。

独立验收 B 另行报告，手改合成磁盘清单，把同编号的时间从 10 月 5 日改到 8 日，恢复成功并校验 5 张原图，回执未包含时间。改编号则拒绝。本轮只模拟前端可见的信号。列表读取后，让下一次模拟读取会返回 8 日。页面没有重读，成功回执只有原编号和原有结果字段，故只写选择时的 5 日。截图中的核对张数同样来自模拟。没有操作磁盘清单或执行 core。

对应源码在 `src/bindings/RestoreReport.ts:10`、`src/bindings/SnapshotSummary.ts:7`、`src/settings/SnapshotRestore.tsx:65–77,197–203,414–415`，以及 `crates/kinshoko-core/src/backup/target/` 下的 `source.rs:202`、`files.rs:188–194`、`restoring.rs:97`、`report.rs:488–495`。后端只读核对。

## 32 张原图

前后各 12 张。每组依次看图库名与时间、键盘选中的日期、恢复结果。

| 640 × 480 窗口 | 改前 | 改后 |
| --- | --- | --- |
| 中文夜间 100% | [列表](before/zh-points.png) · [焦点](before/zh-dates.png) · [结果](before/zh-result.png) | [列表](after/zh-points.png) · [焦点](after/zh-dates.png) · [结果](after/zh-result.png) |
| 英文日间 100% | [列表](before/en-points.png) · [焦点](before/en-dates.png) · [结果](before/en-result.png) | [列表](after/en-points.png) · [焦点](after/en-dates.png) · [结果](after/en-result.png) |
| 英文日间 125% | [列表](before/zoom-points.png) · [焦点](before/zoom-dates.png) · [结果](before/zoom-result.png) | [列表](after/zoom-points.png) · [焦点](after/zoom-dates.png) · [结果](after/zoom-result.png) |
| 英文日间 160% | [列表](before/high-points.png) · [焦点](before/high-dates.png) · [结果](before/high-result.png) | [列表](after/high-points.png) · [焦点](after/high-dates.png) · [结果](after/high-result.png) |

本次版本另有 8 张。

- [160% 向下滚动少许](after/high-list.png) 可同时看完整长名和两个日期。旧版每行仅一两个字母，新版窄行可让日期和时间分行，保留两列，按钮位置不变。
- [同编号，列表时间为 5 日](after/same-id.png) 与 [返回编号冲突](after/conflict.png)。后者是防御性模拟，保留新图库和登记状态，省去时间。
- [恢复位置错误与自动备份空间不足并存](after/both-errors.png) → [历史重试成功](after/history-result.png)。位置错误消失，底部的空间不足仍在。
- [写入时点击取消](after/writing.png) → [恢复先完成，取消请求晚到且报错](after/late-cancel.png)。成功结果未被覆盖。
- [快速重选来源](after/late-list.png)。旧来源仍在读列表时点击“选文件夹”换来源。只提交新来源，旧读取最后失败，当前结果保留。

## 复拍与验证

Linux、Node 24.22.3、Playwright 1.62.1、Chromium 156.0.8078.79，上海时区。两个源码目录各备好按锁文件安装的前端依赖，系统提供 `chromium`、`ss` 和 `ps`。在此目录下运行，输出目录须为空。

```sh
node replay.cjs "$BEFORE_CHECKOUT" "$AFTER_CHECKOUT" "$EMPTY_OUTPUT"
```

使用仓内真实 App `variant=now`、模拟 IPC、单个临时资料目录与无头浏览器，Vite 严格绑定 `127.0.0.1:16857`，只允许本地请求。现场按组串行操作。交付脚本去掉交互调试入口，按相同场景顺序复拍，已做语法检查。鼠标选择较新日期后取消目录选择，核对没有提交，再按 Tab 和 Enter 恢复较早日期。核对 `restore_backup_source` 的来源、编号和目标，以及 `restore_backup` 的编号和目标。恢复写入锁生效时不强行换日期。

640 × 480 按等效页面缩放改变 CSS 视口和设备比例，100% 为 640 × 480 / 2，125% 为 512 × 384 / 2.5，160% 为 400 × 300 / 3.2。每张核验视口及 PNG 像素，均为 1280 × 960。历史两张为 1280 × 800 / 2，输出 2560 × 1600。逐张查看了全部原图，最终各组的控制台警告、错误和未模拟 IPC 均为 0。退出后已复核端口、进程和临时资料目录。

设置入口 2/2 实拍，包括 `BackupFileSettings.tsx:49` 的选文件夹和 `Backup.tsx:88` 的历史。另含 `ImportCards.tsx:89` 共享会话的定向测试，共 3/3。导入卡本轮未重拍。没有在 Windows WebView2 实机测试，也未跑全量、Rust、打包或仓内批量 CDP。

定向检查有重叠，不累加。新增同编号测试先在旧界面失败。恢复回执组 18/18、扩展组 237/237 通过，最后一处日期断行调整另复查相关行为和样式 133/133 通过。

```sh
npm run check -- src/settings/Backup.test.tsx -t 设置恢复回执
npm run check -- src/settings/Backup src/library/ImportBar.backup src/backup/ src/ipc/errorTextUsage src/ipc/handwrittenMirror.guard src/i18n/backup.en src/i18n/settings.en src/i18n/interfaceText.guard src/i18n/namespaces.guard src/i18n/i18n.test src/i18n/terms.test src/settings/SettingsPanel.restore src/styles/focus.styles src/styles/scales.styles src/ui/popupWizard.guard --maxWorkers=2
npm run check -- src/settings/Backup.test.tsx src/styles/focus.styles src/styles/scales.styles src/ui/popupWizard.guard src/ui/settingsRow.styles src/ui/note-error.styles src/styles/nativeVisualPolish.styles --maxWorkers=2
```
