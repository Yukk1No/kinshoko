# 设置里的备份恢复 · 正式实现复拍

| 版本 | 渲染所用的提交 |
| --- | --- |
| 改前，未改动的 main | [`48b4ac36dcae361c90c71d71d8790c1907ab4ee6`](https://github.com/Yukk1No/kinshoko/commit/48b4ac36dcae361c90c71d71d8790c1907ab4ee6) |
| 改后，正式分支 | [`e531903e03150d3234becc66409ace30425883f0`](https://github.com/Yukk1No/kinshoko/commit/e531903e03150d3234becc66409ace30425883f0) |

此目录只追加证据。上层原型提交 `134f156a22b580a69c87c59144df68bb10721aac` 仍保留原样。两组图均由相应版本的真实 App（`variant=now`）渲染，位置、文件名、图库和 IPC 回复全是合成数据。

## 看图

先看第 10 组。改前的绿勾下面仍说“备份记录与所选日期不符”。改后，绿勾上方说明恢复的是 21 日 09:30 的备份。第 12 组还能同时看到 26 日的上次备份和 21 日的恢复结果。第 1、2 组里原先消失的日期回到了长库名的右边。长名字换行后会占用更多高度，继续往下滚就能选日期。

逐张查看了 28/28 张 2× PNG。01–10 是 640×480 小窗，原图 1280×960。11–14 是 1280×800 窗口，原图 2560×1600。01、05–10、13–14 为夜间，其余为日间。02–04 为英文，其余为中文。

| 组 | 改前 | 改后 | 操作和观察点 |
| --- | --- | --- | --- |
| 01 | [原图](before/01-zh-dark.png) | [原图](after/01-zh-dark.png) | 夜间中文，长库名换行，右列两行日期都能读完 |
| 02 | [原图](before/02-en-light.png) | [原图](after/02-en-light.png) | 日间英文，60 个连续字符留在左列，右列保留年份和 AM |
| 03 | [原图](before/03-en-choices.png) | [原图](after/03-en-choices.png) | 滚到较早日期，检查跳过的图库和当天包含的图库 |
| 04 | [原图](before/04-en-result.png) | [原图](after/04-en-result.png) | 选 2025 年 12 月 21 日，回执说明恢复了两个图库 |
| 05 | [原图](before/05-focus.png) | [原图](after/05-focus.png) | 鼠标选 26 日后取消选位置，Tab 聚焦 21 日，尚未提交 |
| 06 | [原图](before/06-location.png) | [原图](after/06-location.png) | 按 Enter，选到备份目录里，提示换位置 |
| 07 | [原图](before/07-second-failure.png) | [原图](after/07-second-failure.png) | 改选 26 日，失败原因换成记录与日期不符 |
| 08 | [原图](before/08-writing.png) | [原图](after/08-writing.png) | 重试 21 日，正在恢复 1 KB / 3 KB，旧红字收起 |
| 09 | [原图](before/09-cancel.png) | [原图](after/09-cancel.png) | 取消写入后回到日期列表，可以再选 |
| 10 | [原图](before/10-success.png) | [原图](after/10-success.png) | 重试 21 日成功，绿勾上方给出时间，下方保留新位置和登记状态 |
| 11 | [原图](before/11-both-errors.png) | [原图](after/11-both-errors.png) | 位置错误在日期下面，独立的磁盘空间不足留在自动备份区底部 |
| 12 | [原图](before/12-history-success.png) | [原图](after/12-history-success.png) | 上次备份为 26 日，恢复的是 21 日，底部仍能看到空间不足 |
| 13 | [原图](before/13-card.png) | [原图](after/13-card.png) | 设置读目录期间按 Esc 退出，Ctrl+O 打开合成备份，旧读取此时才失败 |
| 14 | [原图](before/14-card-success.png) | [原图](after/14-card-success.png) | 右下角仍是导入卡自己的成功提示，可从图库菜单打开 |

## 入口与命令

按 `useSnapshotRestore` 的调用点核对设置入口 2/2，计入共用 `useSnapshotRestoreSession` 的导入卡为 3/3。设置的“选文件”走另一条文件恢复流程，未改动。

- `BackupFileSettings.tsx:49` 选文件夹，经 `backup_source_snapshots` 列日期，`restore_backup_source` 提交 `source / snapshotId / into`。取消选位置没有提交。第 05–10 组依次提交 21、26、21、21 日，写入中只调用一次 `cancel_restore`。
- `Backup.tsx:88` 自动备份的历史，经 `backup_snapshots` 列日期，`restore_backup` 只提交 `snapshotId / into`。两次均为 21 日，第二次换到备份目录外。独立的 `start_backup` 失败始终可见。
- `ImportCards.tsx:89` 导入卡沿用所选备份和自身提示。设置的慢请求在卡片列出日期后失败，卡片仍能恢复 21 日，未启动普通图片导入。

`SnapshotRestore.tsx:66–78,203` 依据有效会话的成功回执，将 `snapshotId` 与本次来源、所选编号和唯一可读的记录核对，沿用记录时的时区。冲突、找不到、重复或时间异常时省略日期。第 288–316、333–416 行将恢复报错留在本行，保留独立备份错误。列宽与换行在 `settings.css:798–813`。中英文仅新增 `backup:restore.restoredFrom`。

## 复现

需要两个独立检出目录，分别对应表中两个提交，各自按锁文件准备前端依赖。Linux 环境使用 Node 24.22.3、Playwright 1.62.1、Chromium 156.0.8078.79、中文字体、`ss` 和 `which`。在本证据目录执行，三个参数依次是基线、正式版与空输出目录。

```sh
node replay.cjs BEFORE_CHECKOUT AFTER_CHECKOUT EMPTY_OUTPUT
sha256sum -c SHA256SUMS
```

[脚本](replay.cjs) 串行使用一个无头浏览器和临时配置，Vite 仅监听 `127.0.0.1:16849`，端口被占用就退出。可加 `--step` 逐组操作，分别输入 `before long`、`before retry`、`before history`、`before card`，再以 `after` 重复四组，最后输入 `close`。录制时采用逐组模式。发布脚本移除了现场查看命令，并将进程核对限定在驱动的子进程。校验清单针对本目录原图和脚本。字体、年份与动画收尾可能影响复拍像素。

## 检查

两条设置路径在基线先复现旧错误残留。定向回归见 `src/settings/Backup.test.tsx:883`，还覆盖换来源、晚回执、取消请求晚返回、异常编号与时间、失败原因脱敏和补登记。取消请求自身被拒绝属于模拟的异常分支。写入中日期按钮禁用，未强行点击。用合法的换来源、换位置通知和退出设置验证晚返回。

```sh
npm run check -- src/settings/Backup src/library/ImportBar.backup src/backup/ src/ipc/errorTextUsage src/ipc/handwrittenMirror.guard src/i18n/backup.en src/i18n/settings.en src/i18n/interfaceText.guard src/i18n/namespaces.guard src/i18n/i18n.test src/i18n/terms.test src/settings/SettingsPanel.restore src/styles/focus.styles src/styles/scales.styles --maxWorkers=2
```

定向检查 205/205 通过，类型检查、前端命令名对照和五文件 Biome 通过。两版各四组完成时，控制台警告、错误、未模拟 IPC 都为 0。只验证前端交互与模拟命令。未在 Windows 真机读写磁盘、恢复图库或验证实际回滚，未在单机跑全量、Rust、打包或仓库 CDP 批测。
