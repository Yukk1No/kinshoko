# P5 ｜ Windows 画师工作流与边界审计

基线为 `origin/main@bfa0f26d852cc41a2015472731a7683b317fdea2`。行号均指此快照。只读审计，未改应用、测试、依赖或定稿视觉。24 项中，13 项做了隔离复现，11 项由源码确认分支。另列 7 组需要 Windows 实测的场景。优先处理画师无法自行判断是否完成、是否需要重做的操作。

**建议第一批派 W01、W02、W03、W04、W05、W21。** 分别解决漏报、错报、重复弹窗、输入法失焦、整批拖放中断和新撤销被旧回信顶掉。W17 和 [P12 第 15 项](p12-fe-render-memory-arch.md) 是同一录制入口，合并派单。W05 与 W06 共用一个文件，顺序落地。下表“复现”指 Linux 上运行原函数或锁定依赖的隔离实验，“源码”指满足列出的事件或错误条件时分支确定。Windows 是否实际发出该事件、设备何时返回错误，留给 V1–V7 真机单，未把推测写成实测。

## 文件、外拖与剪贴板

下表 `core/` 代表 `crates/kinshoko-core/src/`，`shell/` 代表 `src-tauri/src/`。先用副本操作，重复输入统一用 `D:\图\花🌸.ksk` 与 `d:\图\花🌸.KSK`，另放一份同名不同盘文件作为反例。

| 编号与证据 | 画师操作与实际结果 | 最小改法与验收 |
|---|---|---|
| W01 源码 · `core/library/import/collect.rs:52–64,131–147` | 导入移动盘整目录，目录已打开，枚举到一半盘掉线。打开失败会进回执，迭代中途的 Err 却被 `entries.flatten()` 丢弃。用户只能看到已枚举出来的部分，无法据此确认漏了什么。 | Collect 分支逐项处理 Result，沿用 `read_error` 记父目录，每目录同类错误合并一次。保留成功项排序，Probe 仍可短路。注入 Ok(A)、Err、Ok(B)，应有 A、B 和一条目录失败，别猜漏图张数。 |
| W02 源码 · `shell/desktop/image_actions.rs:128–138,148–164,173–178,214–232`，`shell/desktop/pins/commands.rs:24–25,44–52` | PS 刚复制完，菜单检测有图片，获取剪贴板句柄失败、内容不可用和解码失败都被映射成没有图片。后台钉图也会在光标处这样说。 | 只将 ContentNotAvailable 映射为空，解码失败沿用无法识别，占用复用 ClipboardOpenFailed（`src/i18n/locales/zh-CN/errors/shell.ts:78`）并提示稍后重试。同步补后台钉图分支，否则它只记日志。分别注入空、忙、坏图和正常透明 PNG，导入与钉图各验一次，不自动粘贴后来复制的内容。 |
| W03 复现 · `shell/backup/opened_files.rs:18–51`、`shell/backup/package.rs:145–165`、`src/backup/kinshokoFile.ts:27–53,66–79,120–128,203–211` | 已打开的分享包又以另一种大小写传入。扩展名检查接受两者，后端沿用原路径，当前、待读、排队及手选去重均按原字符串。关闭第一份后又弹同一份，容易误以为上次没操作成功。 | 给队列统一比较键，显示与 I/O 保留原路径。优先使用后端确认的文件身份，至少统一普通 Windows 盘符与分隔符。大小写敏感目录或远程共享不能无条件小写合并。手选、外拖、双击覆盖 current、pending、waiting，异盘同名仍开两份，关闭后主动重开有效。 |
| W05 复现 · `src/ipc/fileDrop.ts:112–129,161–171`、`core/library/dropped_image.rs:34–41,52–63` | 浏览器虚拟文件经同步拒收后的暂存分支，依次拖好图、坏图、好图。第二张抛错时只收到 error，第一张虽已暂存却没交付，第三张根本没读。 | 把异常收集移进循环。混合结果显示成功数、失败文件名和原因，成功项一次送入原有确认流程，部分失败时取消 direct 并显式要求确认（`src/library/ImportBar.tsx:184–191` 无 destination 时仍可能直接开始），别悄悄导入。全坏不打开空计划。保留目标 ID、原顺序、超时不重投。 |
| W06 复现 · `src/ipc/fileDrop.ts:89–101,115–127,186–190`、`src/library/ImportBar.tsx:271–280,297–301` | 连拖两批，第一批计划在第二批读字节时打开。普通成功回信走 onBlockedReply，虚拟文件读取前后却直接 return，失败回信也会被遮罩吞掉。画师没收到第二批未接收的提示。保留 `src/ipc/fileDrop.test.ts:107–133` 不向遮罩背后交付的约定。 | 对已松手的批次统一走一次带 onBlockedReply 的检查，悬停和已卸载页面保持静默。让 arrayBuffer 延迟、期间打开计划，结果只提示一次忙，无暂存或二次提交。文件包页 `src/backup/kinshokoFile.ts:189–192` 没传该回调，保持其独立语义。 |
| W07 源码 · `core/library/import/prepare.rs:47–56,115–136`、`core/library/import/mod.rs:507–512`、`core/error_projection/convert/import.rs:14–17`、`src/ipc/commandError.ts:365–370` | PS 或浏览器以拒绝共享读取的方式打开源图。Windows 返回 32 时，导入只特判找不到文件，其余走通用 System，缺少下一步。普通打开图片未必加这种锁。 | 在源读取处单独识别 Windows 32，日志保留系统详情，用领域错误提示先关闭占用文件再重试。不可将权限不足、断盘都归为占用。仅重试失败项，成功项不重复。参考 `core/package/cleanup.rs:52–53` 的判定，勿把删除重试直接搬到写入。 |
| W08 复现 · `src/library/library-path.ts:30–36`、`src/library/savePrefill.ts:61–82`、`src/library/useNewLibraryLocation.ts:31–33` | 根据现有图库预填旁边的位置。传入 `\\?\D:\画🌸` 得到缺少根分隔符的 `\\?\D:`，传入共享根 `\\nas\图` 得到只有服务器的 `\\nas`。前者是扩展路径语法，和总长是否超过 260 无直接等价关系。 | 识别盘符根、扩展盘符根、UNC 共享根和扩展 UNC 根。根本身无可用上级则返回 null，走已有下一候选。根下一级保留完整根。测普通盘、上述两例及 300 个 UTF-16 单元的多段路径。 |
| W09 源码 · `core/library/dropped_image.rs:68–85`、`shell/desktop/image_actions.rs:197–208` | 浏览器拖图，文件名用 UTF-8 正确解码，但暂存名按 160 字节逐字符截断。52 个“画”后接 👩‍🎨，只留下 👩。没有乱码，却改变了名字。 | 保持原字节预算，在完整字素簇边界截断，继续执行设备名保护、扩展名识别和同名避让。测组合 emoji、日文浊点及恰好 160 字节，原图字节不变。 |

## 键盘、对话框与轻提示

| 编号与证据 | 画师操作与实际结果 | 最小改法与验收 |
|---|---|---|
| W04 复现 · `src/pixiv/compass/ArtistQuickTray.tsx:83–90,101–103,109–123` | 筛选画师，列表非空，中文或日文输入法选字按 ↓。若 WebView2 透传 composing 的 ArrowDown，处理器会 preventDefault 并聚焦首行。 | 在输入框方向键逻辑前用 `isComposingKey(e)` 返回。沿用 `src/keymap/KeymapRegistry.ts:68–70` 的 229 兼容。扩展 `ArtistQuickTray.test.tsx:73–89`，分别测 isComposing、仅 229、普通 ↓，前两次保留输入焦点和默认行为，最后一次才进列表。 |
| W10 复现 · `src/pixiv/ArtistDirectoryCard.tsx:127–140,157–164` | 多选画师时稍按住空格，首个 keydown 与首个 repeat 都触发切换，刚选上的人又取消。 | 保留阻止滚页，在 activate 前过滤 repeat，Enter 同测。子按钮仍由自己处理，Ctrl 和 Shift 首次按键的多选语义不变。断言选中的 userId 和调用次数。 |
| W11 复现 · `src/library/TagGroupsRows.tsx:34–36,49–59`、`src/library/TagGroupsPane.tsx:170–175` | 新建标签分组，名字只有空格，创建按钮禁用，回车却等价于取消，类型选择也丢了。 | 共用 trim 后的可提交条件，空值不调用 onDone，只有取消和普通 Esc 传 null。验空白、全角空格、选字回车、正常创建，保留现有 Esc 测试。 |
| W12 复现 · `src/library/TagAliasEditor.tsx:46–54,85–92,95–100` | 写入慢时按住回车或紧接着点添加，同一标签、语言、别名能发出多次请求。已有草稿比对只保护回信清空，不防重复提交。 | 共用提交函数同步登记进行中的键，finally 释放，忽略 repeat。延迟第一次请求后再点，应只写一次。失败保留草稿，可重试，输入下一条不被上次成功清掉。 |
| W13 源码 · `src/library/EagleTagStep.tsx:44–54,126–152,158–174,210–220` | 点补上即关闭。行内 busy 只管本行，外层允许 Esc 和底栏关闭。初始读取有失效保护，写回没有。失败只写弹窗内 error，关闭后看不到，重开还会重置。 | 父组件记录待写的标签 ID 集合，未清空时给 DialogShell 传 busy 并禁用底栏关闭。回信核对图库和打开批次。两行并发，一成一败倒序回，失败仍能改，全部结束后才可关。 |
| W14 源码 · `src/desktop/CaptureRecovery.tsx:25–36`、`src/ui/Recovery.tsx:48–57`、`src/ui/DialogShell.tsx:33–36,102–118` | 置顶截图恢复窗退出时，重试已禁用，× 仍显得可用，重复关闭被 leaving 挡掉。若取消失败，只写日志又回到原窗。 | 透传 busy 给外壳，失败后恢复按钮并在现有恢复区域播报可再次退出。延迟或拒绝 cancelCapture，连续 Esc、×、遮罩只发一次，失败后能重试。不可让退出永久锁死。 |
| W15 复现 · `src/ipc/tagsAndSearch.ts:109–117`、`src/library/ImportBar.tsx:192–198,207–227`、`src/library/ImportBarParts.tsx:531` | 导入文件、目录或手选 Eagle，若选择命令 Promise 拒绝，await 在 begin 的 try 之前，入口用 void 丢掉拒绝。旁边的分享包入口却有错误提示。 | 在共同选取函数内处理拒绝，按 canRequest 调 reportInspectionError。三处分别模拟拒绝、取消和切库后迟到，当前页失败只提示一次，正常取消不提示，已卸载页面不打开计划。 |
| W16 依赖复现 · `src/ui/Toast.tsx:63–81,140–146,197–207,222–230`、`src/ui/toast.css:117–121`、`src/desktop/useDeskGroupActions.ts:196–223` | 有撤销的轻提示后紧跟四条常驻错误。第五位已透明、不能点击，默认 8 秒仍走完，腾出位置时撤销消失。删除整组时，未尝试恢复就关闭还会触发清理暂存。 | 只对有操作且允许延长的提示，按实际可见时间计时，进入 limited 时暂停，重新可见继续。保留悬停、键盘焦点及窗口失焦暂停。有业务截止时间的撤销不得越界，优先让它保持可见。用假时钟压入四条错误，9 秒后关一条，检查剩余操作时间，确认 onClose 只执行一次。 |
| W17 源码 · `src/settings/SettingsKeysPage.tsx:21–29,55–71,90–98` | 录快捷键时，若收到 key 为 Process、code 为 KeyA、keyCode 为 229 的输入法事件，会按物理键拼接并退出录制。选字 Esc 也先被当成取消。只读录制框是否收到这些事件需真机验证。 | 在 preventDefault 和解析前复用组合态判断，选字 Esc 只阻止向外冒泡，保持录制。普通 Esc 仍取消，普通 Ctrl+Alt+KeyA 仍进冲突校验。 |

### 证据复核

- 隔离实验用 Node 24 去掉类型，直接调用基线函数，替换 IPC、焦点和外部订阅。W03 依次 `showPackage({kind:"library", path})` 两次再 `closePackage()`，读取窗口仍有 `d:/图/花🌸.KSK`。W08 直接调用 parentFolder。W04、W10 抽取对应处理器，观察到 `prevent → focus` 和 `toggle → toggle`，未模拟输入法候选窗本身。
- W05、W06 用 jsdom 派发含 Files 的 drop，让原生桥同步拒收。三项中第二次 stage 抛错，实际两次 stage、事件序列仅 `[error]`。另一次在 arrayBuffer 返回前令遮罩出现，实际事件和忙回调合计零次。可用 `npm run check -- fileDrop ArtistQuickTray TagGroupsRows Toast` 跑相邻基线测试，以上边界要补断言后才构成回归检查。
- W16 使用锁定的 `@base-ui/react@1.6.0`，`toast/store.mjs:28–42,155–162,340–351`。jsdom 中建 ToastStore，limit 4、窗口聚焦，首条 timeout 缩至 100 ms，随后四条 timeout 0。首条立即 limited，150 ms 后仍 limited 且 transitionStatus 已为 ending。仅验证状态机，按实际 8000 ms 复测，8.2 秒后仍为 ending，onClose 恰好一次。未模拟屏幕阅读器。

## 原生回信、缩放和唤醒

| 编号与证据 | 画师操作与实际结果 | 最小改法与验收 |
|---|---|---|
| W18 源码 · `shell/file_drop.rs:61–81,103–114`、`src/ipc/fileDrop.ts:99–110,155–170` | 外拖两张，若原生 Path 返回一条正常路径、一条空串，Rust 过滤空串后仍回成功。前端虽检查空串，却只看到一张，可能直接导入。 | 原生保留空项交现有整批校验，或返回带失败数的明确回执。校验松手时 FileList 长度，缺项不 direct。测全空、部分空、取值报错、正常两张。不要在原生已接收后自动重发。 |
| W19 源码 · `shell/library/import_commands.rs:118–148` | 点选文件后若路径转换失败，单选目录被当作取消，多选只留下能转换的项目。取消与失败无法区分。 | 单项用 Option 与 Result 转置，多项先核对转换结果，真正取消才返回空。先落 W15，确保选择失败有人接收。注入成功、失败、成功，不能无提示变两项。此条不推定普通中文路径会触发转换错误。 |
| W20 源码 · `core/backup/target/names.rs:47–57,63–66` | 恢复预览时断开共享盘，若 try_exists 返回 Err，探测按不存在处理。名字未冲突时看似可用，实际创建还会复核。 | 将探测失败独立返回，保留用户命名并允许重选位置或重新检查。别简单改成“已占用”，免得自动编号一直找下去。模拟无权限与掉线，恢复后重查一次，无覆盖写。 |

### 真机验证后再派的项目

这里记录可证明的实现差异，不能据此断言 Windows 一定失效。每项给出通过标准和失败后的最小改动。

| 检查 | 位置和边界 | 复测与处理 |
|---|---|---|
| V1 长路径与资源管理器 | `shell/desktop/image_actions.rs:42–52,69–84,103–118` 只观察 explorer 进程启动，无法凭此知道文件已选中。`shell/file_drop.rs:67–81` 读动态 PWSTR。 | 在已支持长路径的 Windows 上，用多级中文目录构造总长 259、261、320 UTF-16 单元的绝对路径，每段均短于卷限制。分别选图、拖入、打开图库及定位图库内原图，检查实际传给 Explorer 的目标也够长。若只打开默认目录，优先用有结果的 Shell 定位 API，失败保留可复制完整路径。不要硬设 260 上限或给所有 Shell 参数强拼扩展前缀。 |
| V2 混合 DPI | `src/library/SharedDetails.tsx:17–20,78`、`src/library/DeletePreview.tsx:39`、`src/workspace/InspectorIdle.tsx:106`、`src/workspace/InspectorAcross.tsx:44` 共 4/4 个 stripAddress 调用只在渲染时取倍率。档位见 `src/wall/thumbnailTier.ts:5–12`。 | 保持选择不动，100% 主屏拖到左侧负坐标的 150% 和 200% 副屏，再原地改缩放。仅触发 resolution change 时检查图条请求末段 128 → 192 → 256，焦点和选择不变。若需点击才换档，在使用者复用 `src/ui/devicePixelRatio.ts:7–21`，传入倍率，不重拉整墙。对照 `src/viewer/useViewerViewport.ts:6–37` 已监听分辨率变化。 |
| V3 截图与钉图 | `src/desktop/CaptureOverlay.tsx:102,150–155,208`、`shell/desktop/capture/overlay.rs:205–221`、`crates/pin-shell/src/windows/proc.rs:226–230`、`src/wall/useWallActions.tsx:36–46`。 | 125%↔175% 切屏，截取标尺两端，移动与多选钉图，拔副屏。窗口不再匹配冻结屏时可安全结束，禁止提交错位截图。核对客户区坐标只乘一次 DPR，保留钉图按物理像素摆放的约定。 |
| V4 唤醒后的订阅 | `shell/subscription/mod.rs:52,85–90,326–337,343–381` 按相对时间等待，最长一小时，每轮重读墙钟。仓库检索未见 Windows 电源恢复通知直接唤醒该循环。备份另有 `shell/backup.rs:229–269` 空闲检查。 | 到期前合盖，跨过截止时间，先离线再恢复网络。记录恢复至首轮检查的间隔。若还在等睡前剩余时长，将恢复信号合并为一次 poke(false)，只重算到期项。保留未登录、禁用、退避和空闲门槛，不补跑多轮或强查全部。 |
| V5 重试解锁与网络 | `src/pixiv/Status.tsx:10–32` 和 `src/pixiv/PixivViewer.tsx:179–194` 依赖一次定时器及渲染时的 Date.now。预览另有 `src/pixiv/PixivPreview.tsx:17–30,62–73` 的 online、调色板与退避逻辑。 | 让时钟越过截止而不触发旧 timer，恢复前台。若仍显示等待，两处共享截止时间重算，在恢复可见或聚焦时刷新并清理旧 timer。到期只解锁。断网预览重连只重读活动失败项，连续 online 不重复请求，429 截止前保持等待，覆盖 `src/pixiv/PixivPreview.test.tsx:140–157`。 |
| V6 原生选择窗归属 | 12/12 个 blocking 选择调用中，`shell/library/import_commands.rs:124–126`、`shell/library/share_package.rs:104–111,161–167` 明确指定父窗。另 9 处见下。 | 主窗放副屏，从每个入口打开、Alt+Tab、取消、再次打开。若藏到主窗后或焦点回错窗口，按已有 set_parent 模式绑定实际发起窗口。无可用窗口的启动错误框 `shell/desktop/win32/mod.rs:67–78` 单独保留。 |

V6 其余入口为 `shell/library/import_commands.rs:144`、`shell/library/settings_backup.rs:38,40`、`shell/backup/package.rs:36,38`、`shell/desktop/groups/package.rs:32,58`、`shell/diagnostics.rs:217`、`shell/tagging.rs:355`。未显式设置父窗不等于系统一定放错屏。

**V7 长路径要分别测图库和程序数据目录。** `core/library/store.rs:279–299,312–315` 已为主库创建和打开处理盘符及 UNC 扩展路径。`core/data_dirs.rs:29–33,47–50` 的设备目录另有来源。让设备目录下的 `visual-search/<图库 ID>/visual-search.sqlite` 超过 260，而主库保持短路径，再做一次相反组合。`core/visual_search/session.rs:172–183,259–261` 与 `core/visual_search/cache.rs:37–39,89–90` 直接拼路径交给 SQLite。若仅深目录相似搜索失败，在连接边界复用 sqlite_path，保留原始路径用于展示及清理。一起回归 `core/tag_catalog.rs:268`、`core/workspace.rs:191`、`core/subscription/store/mod.rs:132`。不要把单段 255 单元校验当成完整路径限制。

## 容易被正常顺序测试漏掉的四项

| 编号与证据 | 画师操作与实际结果 | 最小改法与验收 |
|---|---|---|
| W21 复现 · `src/desktop/useDeskGroupActions.ts:76–106,115–125,149–157,181–193` | 从参考组移出 A，点撤销，响应还没回来又移出 B。A 的迟到失败无条件再次 offerUndo，关闭同槽当前的 B。B 的 onClose 会释放 B 的撤销凭据，画师只剩 A 的旧重试。 | 在 catch 先比对 slot 当前 ID 与发起撤销的 ID，过期失败只报错，不顶掉新操作。单张移出与批量移出同属 prune，拆组 split 独立。扩展 `src/desktop/DeskGroupsPanel.tiles.test.tsx:67–81`，断言 B 仍可撤销且未 forget(B)。 |
| W22 复现 · `src/library/smartFolderTree.tsx:216–229,241–273`、`src/ui/Toast.tsx:73–81,155–159` | 在智能文件夹范围提示快消失时点应用。keepOpen 只避免点击立刻关闭，原倒计时仍在。若计时先结束，onClose 增加 turn，成功后 valid 失败，范围已改却没有撤销入口。 | 发请求时原位更新为 timeout 0 的进行中状态，避免重复激活。完成后恢复现有撤销时长。用户主动关闭、切库或目标失效仍不复活旧提示。假时钟第 7.9 秒点击，2 秒后成功，与主动关闭对照。 |
| W23 源码 · `core/written_names.rs:38–68,206–210`、`core/library/dropped_image.rs:85–104` | 新建图库取名 COM¹ 或 LPT².稿，图库规则只识别单字节数字，外拖却已识别上标 ¹²³。另一个边界是手选恢复名 `CON.` 加 251 个 ASCII 字母，先截到 255 再加下划线变 256。 | 合并设备名判断，保留 COM0、COM10、普通中文；先为转义前缀留预算，最后复核单段长度。新建与移动沿用名字不可用提示，恢复仅调整文件夹名。见 `core/library/mod.rs:275–285`、`core/device_libraries/relocation.rs:86–92`、`core/backup/target/names.rs:63–74`。 |
| W24 复现 · `src/desktop/useCaptureActions.ts:58–72,90–104`、`shell/desktop/history_commands.rs:51–74,78–89` | 删截图后睡眠，若墙钟已过截止但关闭定时器还没执行，点可见的撤销会直接 return，外层却照常关闭，像是撤销成功。 | 恢复前台时按 expiresAtMs 清除过期动作，若点击与到期同一帧，沿用过期反馈。保留 token 校验，绝不延长后端时限。扩展 `src/desktop/CaptureHistoryPanel.actions.test.tsx:174–193`，只推进系统时间，不推进 timer，点旧动作不能发恢复请求。 |

W21 的复现实验抽取 offerUndo 原函数，替身 Toast 在 close 时执行 onClose。首次 show 为 ID 1，点击后关闭它，第二次 show 为 ID 2，最后 reject 第一次 Promise。实得 `forgotten = ["B"]`，存活 ID 为 3。再用锁定版本 ToastStore 执行同一顺序，仍观察到 forget(B)。这里证明的是前端调用了释放 B 的回调，未声称真实磁盘已发生不可逆删除。整组删除使用独立状态机（同文件 196–224），不和 prune 合并修。

其余隔离结果为 W11 全角空格调用 onDone(null)，W12 首次 Promise 未完成时两次 add 发出两次写请求，W15 用拒绝的选取替身调用 files、folder、importFolder(true)，捕获三次未处理的拒绝，W22 模拟计时关闭后再 resolve 得到 turn 从 1 变 2、toast.update 零次，W24 用已过期的时间戳在 timer 队列执行前点击，恢复请求和反馈均为零。这里模拟事件顺序，未操作用户数据。

### 两条优先项的只读复现命令

在基线仓库根目录用 Node 24 运行。按行提取原处理器，替身只记录调用，输出描述修前行为。修复时把断言迁入组件测试，避免后续依赖行号。

```bash
node --input-type=commonjs <<'JS'
const fs = require("node:fs")
const { stripTypeScriptTypes } = require("node:module")
const lines = (file, start, end) => fs.readFileSync("src/" + file, "utf8")
  .split("\n").slice(start - 1, end).join("\n")
const key = lines("pixiv/compass/ArtistQuickTray.tsx", 118, 123)
  .trim().replace(/^onKeyDown=\{|\}$/g, "")
const down = new Function("rows", "rowButtons", "return " + key)(
  [1], () => [{ focus: () => console.log("W04 focus") }])
down({ key: "ArrowDown", isComposing: true,
  preventDefault: () => console.log("W04 prevent") })

let serial = 0
const live = new Map()
const show = o => (live.set(++serial, o), serial)
const toast = { show, error: (_, o) => show(o), close(id) {
  live.get(id)?.onClose?.()
  live.delete(id)
} }
const body = stripTypeScriptTypes(lines("desktop/useDeskGroupActions.ts", 77, 99))
const offer = new Function("toast", "undoToasts", "errorText", body + "\nreturn offerUndo")(
  toast, { current: new Map() }, String)
const a = Promise.withResolvers()
offer("prune", { title: "A" }, () => a.promise, () => {})
live.get(1).action.onClick()
toast.close(1)
offer("prune", { title: "B" }, () => Promise.resolve(), () => console.log("W21 forget B"))
a.reject("late A")
JS
```

## 覆盖账本与保留项

按生产调用点静态核对，以下数字不代表端到端通过数。冒号后是调用起始行。同一文件多次调用分开计数。

- 标准对话框 **27/27**，其中 DialogShell 23、AlertDialog 4。共用关闭、初焦与取消规则见 `src/ui/DialogShell.tsx:33–36,66–69,102–132,139–171`。信息窗允许遮罩关闭，表单保留输入，危险确认初焦取消。保留这三种差异，勿统一成 Enter 默认执行主操作。
- 直接轻提示 **137/137**，按 `toast.show` 66、`toast.error` 63、`toast.update` 8 个匹配点检查共享时长、操作与关闭规则，分布于 59 个文件。另查 `usePersistentToast` **7/7** 个调用，见 `src/RuntimeSupport.tsx:72`、`src/subscriptions/SubscriptionSection.tsx:96`、`src/library/LegacyNameNotice.tsx:48`、`src/library/EagleSmartFolderReport.tsx:106`、`src/library/LibraryMaintenance.tsx:59`、`src/library/ImportMenu.tsx:62`、`src/wall/WallReadNotice.tsx:19`。保留错误常驻、通知排队、打开相关窗口暂避与撤销不抢编辑焦点。
- 外拖注册 **2/2**，系统选择 **12/12**，新建图库命名校验 **3/3** 个 shell 调用（`shell/library/registry_commands.rs:22,39`、`shell/library/share_package.rs:429`）。外拖仅接 Files，内部移动不改。剪贴板写侧已有 10 次打开尝试和序列复核（`shell/desktop/clipboard.rs:172–184`），W02 仅改读取。
- 非模态浮层另扫 Menu、Popover、listbox 与手写 dialog。保留 `src/ui/Combobox.tsx:153–161` 在调用外部处理器前挡住选字键的行为，`src/library/EagleTagStep.tsx:85–88` 不重复加守卫。钉图菜单 `src/desktop/PinMenu.tsx:195–221` 按 generation 续期，独立于页面 Toast。
- 未逐项实机操作的范围包括所有 Windows 系统窗、托盘与钉图、屏幕阅读器、实体输入法、断盘、文件锁、睡眠、WebView2 与多屏。间接包装、动态生成的菜单和系统通知不计入直接调用分母。未执行 Rust 或 Windows 集成测试。已有 `src/test/swarm-interaction-races.test.tsx:32–42,64–87,171–196` 覆盖组合输入、逐层关闭与通知排队，仍需补 W04 的方向键、W21 的反序回信。

分享导出选择阶段的重复提交已由 #1666 处理（`src/library/ShareExportDialog.tsx:39–60,83–89`、`src/library/useShareTransfer.tsx:46–60`），只回归选择、取消和迟到回信，不重复派单。

### 弹窗逐项索引

下表路径相对 `src/`，均为 `.tsx`。右栏列应保留或复测的行为，不表示每处都有缺陷。

| 入口 | 文件与行号 | 回归要点 |
|---|---|---|
| 图库管理、新建、移动、升级 | `library/LibraryPicker:256`、`library/CreateLibrary:195`、`library/MoveLibrary:90`、`library/UpgradeLibraries:67` | 取消选择后焦点回到触发器，盘离线保留输入，升级部分失败只重试失败项。 |
| 导入计划、Eagle 选择、标签及报告、封存预览 | `library/ImportBarParts:418,513`、`library/EagleTagStep:158`、`library/EagleSmartFolderReport:119`、`library/SealedImportPreview:139` | 连拖不串目标，选字不提交，失败保留当前行，切换上下文不延续预览。 |
| 共享、保存、整理 | `library/ShareImportDialog:61`、`library/ShareExportDialog:70`、`library/SaveDestination:231`、`library/SmartFolderDialog:263`、`library/LegacyNameMigrationPanel:403`、`workspace/TagGroupsDialog:23` | 固定提交时的图库和文件夹 ID，失败不清空，Esc 一次只收一层。 |
| 备份与设置 | `backup/BackupFileRestore:441,481`、`settings/BackupFileSettings:187`、`shell/MainSettingsDialog:46` | 同名异盘不合并，覆盖确认先聚焦保留项，未选时下一步禁用。 |
| 危险确认与恢复 | `library/InspectorNote:174`、`library/PermanentDeleteBatch:197`、`wall/FrozenDelete:112`、`ui/Recovery:48` | 长按 Enter 不连续确认，失败后可再次操作，截图恢复窗可退出。 |
| 收藏与订阅 | `pixiv/BookmarkConfirm:25`、`subscriptions/FirstRunDialog:61`、`subscriptions/ArtistDialog:122,263` | 核对公开范围、初次登录取消、添加与编辑的忙碌态，失败后所选图库不变。 |
