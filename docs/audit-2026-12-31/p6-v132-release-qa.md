# Kinshoko v1.3.2 发版前集成审计 · P6

**结论　暂缓发布（NO-GO）。** 未发现可归因于本轮的 P0。**本轮 #1664 新增 P1 级回退风险**，设备订阅库在启动时升至 v12，回退 v1.3.1 后订阅无法初始化。#1663 与 #1665 在旧库首次可写打开时同步建索引，写入受限的实验中只有候选打不开。存量阻断包括 Pixiv 旧列表把撤销请求从非公开改成公开、旧库来源事实丢失、恢复日志卡住启动和快捷键选错操作对象。**可合并本审计，建议先解决下表风险再打正式标签。**

审计基线为 [v1.3.1 · bf21cfbd](https://github.com/Yukk1No/kinshoko/tree/bf21cfbdbdcf808db641a5ac17eb41a2a843ff1b) 到 [origin/main · a1ea7613](https://github.com/Yukk1No/kinshoko/tree/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3)。截至 2026-12-31 02:08 UTC，最初 52 个 PR 扩展到 **107 个主线 PR**。含 278 个提交、655 个净变更文件（+44378 / −11473 行），158 个文件曾被至少两个 PR 改过。范围按提交可达性划分，版本号尚为 1.3.1，本文把这一段主干当作 v1.3.2 候选。首次提交覆盖 `86a5b5cf` 之前及该次合入的 101 项。随后核对 #1643、#1667、#1671、#1674 的 27 个前端文件，再追查 #1665、#1677 的 26 个文件，复跑旧库、打标、启动与跨入口用例。文末逐项列出合并提交，点“范围”可打开对应 PR。行号均以本基线为准。下文 `library/`、`desktop/` 等 Rust 短路径相对 `crates/kinshoko-core/src/`，`tests/` 相对 `crates/kinshoko-core/`。仓库根路径写全。

[发版决定](#p6-decision) · [V1.4 隔离](#p6-isolation) · [旧库首开](#p6-p1-g) · [已修风险](#p6-closed) · [暂存清理](#p6-p2-d) · [还原度](#p6-p2-i) · [死代码](#p6-p3-b) · [检查记录](#p6-tests) · [合并矩阵](#p6-matrix)

<a id="p6-decision"></a>

## 发版决定

| 顺序 | 当前证据 | 放行条件 |
| --- | --- | --- |
| 1 · [P1-H](#p6-p1-h) | Pixiv 旧公开列表迟到，下一次撤销从非公开变为公开请求 | 同账号、同作品跨入口共用读写顺序。旧页不改写可见性，不使撤销失效 |
| 2 · [P1-D](#p6-p1-d) | #1664 设备订阅库版本上升，旧版拒绝再读 | 让只加索引的更新保留回退能力，或明示单向升级并准备经过验证的回退包 |
| 3 · [P1-A](#p6-p1-a) | v1.2.0 正常建库后升级，合法的 Pixiv 来源事实可被别名连带删除 | 纯热度仍能清掉，混合身份保留，升级副本和重试可核对 |
| 4 · [P1-B](#p6-p1-b) | 冲突旧设置遇上恢复中断，两次启动都不能重放 | 写日志前能证明可撤回，已有日志能保全并恢复 |
| 5 · [P1-C](#p6-p1-c) | 取消勾选 A 后，Delete、P、Ctrl+C 仍对 A 生效 | App 的 IPC 与墙的回调都只收到剩余选项，保留主动聚焦单图规则 |
| 6 · [P1-G](#p6-p1-g) 首次开库 | #1663 二字查找、#1665 大量失败记录的索引。写入受限时旧版能开而候选报错，条件性 P1 | 在实际 Windows Release 上比较有代表性的旧库与第二次启动，验证磁盘不足的回退或恢复办法，核对响应和磁盘余量 |
| 7 · [P1-E](#p6-p1-e)、[P1-F](#p6-p1-f) 及[残缺库](#p6-dirty) | 旧盘离线会清除暂存副本，历史目录成环时卡住写事务，部分残库打不开 | 旧用户路径先保全再恢复。残缺状态能诊断并有边界地退出，不能假成功 |
| 8 · [P2](#p6-p2-a)、[P3](#p6-p3-a) | WebView2 131 的 11 项还原度实验失败与旧版相同，另有补色、分享失败清理、位置追读和旧调用面 | 分项修，保留独立回退点。V1.4 内部发现只在接线前要求修复 |

P0 指普遍无法启动、大面积不可恢复数据丢失等灾难性影响。P1 指存在具体路径的严重错误目标、静默数据丢失、启动或整库操作受阻。P2 指局部错误、有恢复路线的失败或明显的性能风险。P3 指维护负担和低影响写放大。按**影响**评级，另列**触发条件、证据和引入时间**。静态隐患与人工损坏样本不作为正常用户必然遇到的回归。表内先列建议发版前解决的内容，再列需验证处置办法的条件性阻断。P1-D 的分级考虑版本回退时的服务可用性，仓库没有规定每一次前向迁移都要支持旧程序。

**V1.4 隔离结论。** 在本次核对的生产调用链上，当前 UI 无法触发九个纯后端地基及 #1641、#1673 对它们的后续修复。所测启动和升级未触发它们的联网、索引、密钥库或向导状态写入。#1572 导航是已启用的前端功能。#1663 二字索引、#1665 打标失败索引是本轮实际触及旧库的可重建数据。#1677 直接改变了启动进度显示。#1664 则会在应用启动时迁移设备端的订阅记录。不能承诺整版对启动和旧库“零影响”。

## 需要决定的范围

**#1572 是已启用的前端功能。** [`src/App.tsx:279–289`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/App.tsx#L279-L289) 无版本开关地安装历史 hook，[`src/keymap/registry.ts:15–28`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/keymap/registry.ts#L15-L28) 注册 Alt+左右，[`src/shell/useNavigationHistory.ts:168–185`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/shell/useNavigationHistory.ts#L168-L185) 监听侧键，`src-tauri/src/shell.rs:390–402` 改了 Windows 主窗口导航。生产 JS 有 `main.back` 3 处、`main.forward` 2 处。注册项没有 `settings` 标记，不能据此说设置页新增了两个列表项。可在图库进入文件夹，再跳去画师页，用侧键或 Alt+左回退。应用测试见 `src/App.artist-jump.test.tsx:395–480`。

- 按本次要求的“纯后端地基”口径，#1572 单列，建议在变更说明中明示。它已实现完整交互，不能仅据分支名判作 P1。
- 若发行决策要求**所有以 v14 命名的功能均不可达**，当前版本不满足。发版前须同时关闭 App 安装、键位占用和主窗导航注入，保留文件拖入需要的同源计算。复测键盘录制、文件夹移动、查看器后退、登录窗、恢复重载和拖入。只删翻译或只藏入口仍会消费输入。历史在视角、代次、分级范围或账号改变时重建（`src/shell/useNavigationHistory.ts:115–123`），文件夹键先经 `src/library/folderRowKeys.ts:19–28`。

## 必修与放行条件

<a id="p6-p1-h"></a>

### P1-H · Pixiv 跨页撤销可能把非公开收藏改成公开请求

**存量，影响可见性，建议最先修。** #1659 处理一次性读取，#1643 防止跨入口重复写，但图库详情和订阅页仍各用一个读序号。用 `src/App.artist-jump.test.tsx:41–82,221–239` 的真实 App、模拟 IPC 和受控响应顺序验证。v1.3.1、`86a5b5cf`、`82152d2e`、`a1ea7613` 都复现，`82152d2e` 重复两轮。没有向 Pixiv 发请求，未断言真实账号内容已经公开。

1. 同一账号，作品 42，未分级为成人内容。图库详情查到已收藏，尚不知是否公开。点取消收藏，挂起写响应。切到订阅页“我的收藏”，等公开页开始读取，暂不返回其网络结果。
2. 让取消成功，点撤销。界面说明已非公开收藏，写入参数也为 `private=true`。再让较早开始的公开页返回包含作品 42 的旧快照。
3. 从这张卡片再次取消收藏并撤销。四个 `subscription_set_bookmark` 请求依次为取消、非公开恢复、取消、**公开恢复**。最后一次实得 `{illustId:"42",on:true,private:false}`，应保持 `private:true`。单入口和无迟到读取的对照都保持非公开。另一个顺序下，公开页在首次取消完成前返回，连撤销机会也会被清掉。

**原因**　`src/App.tsx:490–506` 和 `src/subscriptions/artistJump.tsx:97–102,159–165` 保留会话。`src/subscriptions/PixivSource.tsx:70–83,137–145` 和 `src/pixiv/PixivHome.tsx:93–98,428–442` 各自调用 `useFeedback`。`src/pixiv/usePixivFeed.ts:58–60,100–116` 接纳列表的公开状态。[`src/pixiv/useFeedback.ts:45–51,80–100,143–168,260–285`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/pixiv/useFeedback.ts#L45-L51) 共享可见性和撤销凭据，但读取、最近一次变动和写入中的判断仍有局部状态。[`src/subscriptions/bookmarkMemory.ts:19–32,81–104`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/subscriptions/bookmarkMemory.ts#L19-L32) 的单件查图保护没有覆盖列表。已有 `src/pixiv/PixivCollect.hearts.test.tsx:288–306,452–474` 分别验同一入口的晚读和两个入口重复写，漏掉两者组合。

**影响边界**　`src-tauri/src/subscription/browse.rs:57–82,147–159`、`src-tauri/src/subscription/roster.rs:36–78` 检查账号和许可。`subscription/pace.rs:88–102,111–126,243–246` 约束请求开始的间隔，`subscription/pixiv/requests.rs:84–110` 没有按作品锁住整次请求直到交付。`subscription/pixiv/api.rs:136–144` 和 [`subscription/pixiv/browse.rs:331–339,347–365`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/subscription/pixiv/browse.rs#L331-L339) 把该参数转成 `restrict=public`。模拟实验说明给定时序会发出错误的可见性请求，无法测出真实网络的发生率。

**改法**　将读取序号、在途读取与最近变动放进同一账号会话，按作品比较。读响应先核对共享的待写集合及版本，再更新可见性、撤销凭据和已知状态。换账号或结束会话时释放。单独加内存对照，共享上述状态且读时查待写集合后，完整 App 的两次恢复都保持非公开。另跑六项跨入口撤销和原文件用例共 31/31 通过，拆开挂载、旧读、真有较新公开读等九例 9/9 通过。保留较新的公开读可以改写状态的对照，不可一律强制非公开。

<a id="p6-p1-a"></a>

### P1-A · 旧库升级可能整组清掉普通 Pixiv 标签事实

**已复现，存量。** 与 #1601 的升级钩子重叠。[`library/store.rs:75–76`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/store.rs#L75-L76) 的第 30 步先调用 [`library/subscription_import/upgrade.rs:26–27,94–118`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/subscription_import/upgrade.rs#L26-L27)。将来源名、默认名和别名合并后，只要其中一个长得像热度标记，就对**整个标签 ID** 删除所有 `pixiv:%` 事实。新旧版该函数行为相同。资料库版本已到 32 的 v1.3.1 用户正常开库不会再跑这一步。风险落在跳版升级和恢复较旧的库。

**复现**　取 v1.2.0 的真实 core，`DeviceLibraries::create` 建库，导入图 A 并用 `edit_tags` 新建普通标签“白”。实验组额外调用 `add_tag_alias` 添加“白500users入り”。用 `import_from_subscription` 收入另一幅图 B，作品 42 的原始标签是“白”“5000users入り”“Q版练习”。对最后一项用 `set_source_name_lang` 指定 `zh-CN`。全程用应用 API 创建数据。分别用 v1.3.1 与本轮 core 恢复上次打开、显式 `upgrade_registered`、重新打开，再只读核对。

| 每组各跑两版，结果相同 | `user_version` | 作品 42 的“白”事实 | 独立热度事实 | “Q版练习”的语言 |
| --- | --- | ---: | ---: | --- |
| 升级前和升级副本 | 24 | 1 | 1 | zh-CN |
| 无热度别名 | 32 | 1 | 0 | und |
| 有热度别名 | 32 | **0** | 0 | und |

四次 `quick_check` 均为 `ok`，登记 ID 保持。`a1ea7613` 另从两组真实 v24 升级副本各做两次显式升级，结果一致，随后两次重开和回退旧版均未自动补回。四组中人工决定仍为 1，两张原图逐字节相同。数据库完整并不能证明语义保留。可用下列查询对升级副本和正式库各读一次。图 A 的人工决定与图 B 的 Pixiv 事实分开核对，原图没有被删除。另见旧库专项 #1657。

```sql
SELECT count(*) FROM tag_fact f JOIN tag_name n USING(tag_id)
WHERE f.source='pixiv:42' AND n.name='白';
```

**改法**　按原始来源能否确证逐项清理。名称混用、不能判明具体事实时保留并报告歧义。`tests/pixiv_tags.rs:354–406` 当前合成样本要求按别名清除，须明确区分纯热度、真实普通输入和混用三种情况，另测多个作品共用 ID、重新打开和中断重跑。已迁过的库要对照升级副本或原始来源核实补回，不能靠改钩子自动恢复。`library/subscription_import/upgrade.rs:39–47` 对所有 `zh*` 重判，次要问题是会覆盖手工标定。旧数据无法区分手工与推断时，建议只改能确认属于旧误判规则的名称。

<a id="p6-p1-b"></a>

### P1-B · 设置恢复被打断后，旧快捷键冲突可能让启动连续失败

**已复现，存量。** `settings/mod.rs:247–256` 接受能反序列化的旧配置。只把测试设置的 `shortcuts` 改成 `{"capture":"F3"}`，缺省贴图键也为 F3（`settings/preferences.rs:88–93`）。`AppSettings::open` 成功，`settings/mod.rs:198–212` 的包校验却不接受这份快照。[`application_settings_backup.rs:304–323`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/application_settings_backup.rs#L304-L323) 校验了待恢复项，没有先验证写入撤回日志的旧包。下次启动在 `:131–145,157–169,205–213` 读日志时被拒，[`src-tauri/src/library.rs:257–268`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src-tauri/src/library.rs#L257-L268) 将错误直接传出插件初始化，尚未进入可回退到安全默认值的代码。

**复现**　准备两个独立的标签目录与设置，正常导出来源，目标按上面制造冲突。子进程 `restore_checked`，设置 `KINSHOKO_FAULT=settings_restore_after_catalog`、`KINSHOKO_FAULT_ACTION=crash`，退出码 99。随后同一路径连调两次 `ApplicationSettingsBackup::recover`。v1.3.1 和候选代码（含 `a1ea7613`）都连续两次返回 `Err(RestorePending(PackageSharedShortcut))`，无冲突对照均为 `Ok(true)`、`Ok(false)`。这是核心恢复实测和启动调用链检查，没有声称在 Windows 上实测了进程退出。

**改法**　在 `write(&journal, &previous)` 前调用 `previous.validate()?`，不让无法重放的日志进入提交阶段。对已落盘的旧日志，保全原件，仅在内部恢复路径兼容旧快捷键并提示重新指定，成对恢复成功才消费日志。保持外部设置包校验。补到 `tests/application_settings_backup.rs:477–499`，覆盖冲突、正常、中断和二次启动，断言目录和设置不能一新一旧。

<a id="p6-p1-c"></a>

### P1-C · 删除、复制和钉图仍可能作用于刚取消勾选的图

**已复现，存量。** `design/ui-system/corner-marks.md:16–17` 要求点击勾后把焦点交还卡片，既有快捷键测试也允许对聚焦的未选卡操作。两条规则合在一起，让刚取消的图成了目标。P1 是对此组合后果的风险判断，改动时应同步明确取消勾选的例外。删除进回收站，可以撤回。复制或钉图会走向用户未选的内容，现有证据只到命令参数。不能据此声称实际发生了外发或越过安全模式。

1. 在 `src/App.organize.test.tsx` 的真实 App 和模拟后端下，空格选 A，Ctrl 点击 B，点击 A 卡边的勾选按钮去掉 A，确认 A 的 `aria-selected=false`、B 为 `true`。对 `document.activeElement` 发 Delete。
2. `workspace_edit_sources` 的 `targets` 为 `[{libraryId:"L1",imageId:"a",contentId:"a"}]`，编辑为 `delete`。再用 `src/wall/Wall.contextmenu.test.tsx` 的双选 1、2 夹具，取消 1 后分别按 Delete、P、Ctrl+C，三个回调都只拿到 1。
3. 用 Vitest 在内存向这两个测试文件加上述断言，v1.3.1 和本轮各 4/4 失败。保留刻意将焦点移动到未选图的原测试，只在勾选操作移除当前项后改焦点，原测试和新增测试合计 **43/43 通过**。没有把实验修改写入仓库。交叉线索见 #1654。

[`src/ui/CardMarks.tsx:89–103`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/ui/CardMarks.tsx#L89-L103) 进入 [`src/wall/core/useWallInteractions.ts:445–449`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/wall/core/useWallInteractions.ts#L445-L449)，勾掉后仍把焦点给原卡。`:321–331` 将未选中的焦点卡视为显式单图目标，`src/wall/wallInteractions.ts:47–62,73–80` 和 `src/workspace/LibraryWorkspace.tsx:534–542` 因而收到旧目标。#1574 触及共享墙，#1667 在 `src/wall/core/useWallInteractions.ts:508–514` 加输入法守卫，均未改变上述规则。`82152d2e` 与 `a1ea7613` 复跑仍为 App 和三种墙命令全部指向刚取消的图。

**订阅墙对照**　`src/pixiv/PixivWall.tsx:131–139,196–201,258–274` 没有传入图库的三个快捷键处理函数。用 `src/pixiv/PixivCardCorners.test.tsx:194–210` 勾选作品 7 和 8，再取消 7。焦点仍在 7，按 Delete、P、Ctrl+C 均未触发收图或收藏，详情面板收图只收到 8。v1.3.1 与 `a1ea7613` 一致。内存改法将焦点交给 8，收图目标仍为 8。三轮各 10/10 通过。图库的误操作后果没有在这一入口复现。

**改法**　仅在取消勾选时，优先聚焦仍选中且挂载的可见卡，避开正在关闭的托盘。其余情况把焦点交还 `src/wall/core/MasonryWall.tsx:546–553` 的墙容器。保留 `src/wall/Wall.contextmenu.test.tsx:106–130` 中显式聚焦未选卡的单图行为。补图墙、订阅墙、折叠托盘、虚拟项卸载和最后一项取消的目标断言。

<a id="p6-p1-d"></a>

### P1-D · #1664 给设备订阅库加了一个索引，回退 v1.3.1 后订阅无法初始化

**本轮新增，条件为更新后回退。** 直接前向升级、再次打开和图库文件本身都没有观察到丢失。[`src-tauri/src/lib.rs:121–135`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src-tauri/src/lib.rs#L121-L135) 在应用初始化时无条件调用 `subscription::manage`。[`src-tauri/src/subscription/mod.rs:159–168,189–214,246`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src-tauri/src/subscription/mod.rs#L159-L168) 先处理账号，再打开设备下的 `subscriptions/subscriptions.db`，开关关闭也会到这里。失败时提前返回，后续的 `SubscriptionState` 未注册。画师无需打开订阅页就能触发这次迁移。`src/App.tsx:140–143` 推迟前端就绪不影响它。

[`subscription/store/mod.rs:35–63,128–140`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/subscription/store/mod.rs#L35-L63) 将 [`subscription/migrations/1055_received_page_by_image.sql:1`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/subscription/migrations/1055_received_page_by_image.sql#L1) 加成第 12 步，内容仅为 `received_page(library_id,image_id)` 的覆盖索引。该库独立于图库的 `library.sqlite`，不会得到图库升级时的副本。

1. 分别链接两版实际 core。v1.3.1 的 `Store::open`、`add` 创建单条画师订阅，`user_id=42`，`Backlog::NewOnly`，重开版本 11。候选打开并列出同一 ID、名称和目标，版本 12。再用旧版连开两次，**均返回 `Migration(MigrationDefinition(DatabaseTooFarAhead))`**。候选重开仍读到原订阅，`quick_check` 和外键检查通过。
2. 另一份 v11 副本只添加相同索引，不变更版本，旧程序打开三次均可读。再按 `subscription/store/tests.rs:83–105` 造 5 万条已收作品、10 万条已收页。候选升级前后行数与页码合计不变，SQLite 主文件由 24,866,816 变为 27,537,408 字节，旧版仍拒绝打开。独立的图片缓存 `library/thumbnail/pack_index.rs:15–19,153–165` 也会从 KMP1 到 KMP2。用 `ImageCache::put/get` 在旧、新、旧、新间交替打开，四次均能读回此前的内容。`a1ea7613` 复验同样通过缓存往返，5 万作品的订阅库退回旧版仍连续失败两次。
3. **建议发版前改**　若第 12 步未对外发布，常规迁移仍到 11，之后幂等安装该索引，检查已有同名索引的列序。对已使用候选的 v12 另设精确识别的兼容路径，未来未知版本仍须拒绝。扩展 `subscription/store/tests.rs:207–289`，在覆盖索引查询计划与跨库归属以外，加真实旧写入器往返。若最终接受不可逆升级，应明示订阅回退限制，将兼容读取带进回退构建，先在完整副本演练。**不能靠直接调低用户数据库版本或覆盖新账本来回退。**

<a id="p6-p1-e"></a>

### P1-E · 旧数据目录迁移被打断，再启动时丢掉可访问的暂存副本

**已复现，存量，限仍需搬迁的设备。** [`src-tauri/src/data_dirs.rs:100–138,196–208`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src-tauri/src/data_dirs.rs#L100-L138) 进入 [`data_dirs.rs:192–228,303–318`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/data_dirs.rs#L192-L228)。跨卷分支在复制前就写 `copied`，下次恢复直接删除该暂存项。用 `migrate_legacy_with` 的改名接缝模拟跨卷，旧目录只有 `settings.json`。子进程走完复制，在发布目录前退出 99。把旧目录改名模拟离线，调用真正的 `migrate_legacy` 两次。两次均为 `Ok(NotNeeded)`，暂存和目标都没有设置。改名后的旧盘副本还在。保持原路径在线的对照组为 `Migrated`、`NotNeeded`，目标有设置。

同卷另测在暂存后给 `data` 放一个 `desktop.ini`。`data_dirs.rs:192–204,365–370` 两次都跳过恢复，原件一直在暂存目录，目标无设置。不放这个文件即可成功。与 #1657 的差异场景逐项核对，未动用户的实际目录。

**改法**　回收副本前确认源存在、可读且可用于重试，离线时保留日志和暂存件并报告迁移未完成。不能把 `copied` 当作复制完整的证明。检查目标已有内容时也要辨别是否仍有未完成暂存，冲突时两边都留。补接回原卷、部分复制、目标另有文件、二次恢复的断言。

<a id="p6-p1-f"></a>

### P1-F · 坏目录环的保护在批量移动入口漏了一处

**条件性阻断，只有来源目录已成环才触发。** #1630 已在 `library/filter/compact.rs:158–160`、`library/filter.rs:442–448` 和 `library/folders.rs:254–279` 限制子树查找和删除。#1636 触及编辑路径，但 `library/image_api.rs:91–98` → [`library/edit.rs:216–235`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/edit.rs#L216-L235) 仍在写事务里用 `UNION ALL` 递归，再把取完的行收进集合。后置去重无法结束递归。未发现正常界面能创建这种环。

**验证和改法**　在内存 SQLite 打开外键，构造 a、b 互为父项、c 为根。`foreign_key_check` 为空。分别抽取 v1.3.1 和候选的原 SQL，绑定 a、c，前八行为 a b a b a b a b，取完行在 5 万条虚拟机指令的保护上限中止。断开环或将 `:230` 改为 `UNION` 均只返回 a、b。为单列递归加去重，并在变更前按产品规则拒绝坏树，断言无写入、后续写任务可完成。扩展 `library/folders/tests.rs:252` 的循环夹具。这里测了查询，没有在真实库上执行移动。

<a id="p6-dirty"></a>

### 残缺旧库的额外放行条件

以下为 #1657 的线索在本次构建上的独立故障注入。**普通升级未观察到这些损坏。** 只改合成库的独立副本，不能推断正常 SQLite 事务中断会生成这些状态。整库打不开的按条件性 P1 处理。若本版不能修复某类损坏，发布前至少保证先留原件、明确拒绝不支持的状态并给出恢复路径，不把失败库标作已经就绪。

| 优先级及输入 | 实测 | 定位和最小改法 |
| --- | --- | --- |
| P1 · v16 夹具只补一份来自 v24 的 `rank_from_facts` 视图 DDL | 第一次升级报视图已存在，版本却成了 32。再调用返回 `Ok(None)`，启动仍打不开。 | `library/store.rs:304–309,356–361,405–411` 编号迁移和安装投影是两次提交。校验视图结构，相符才复用，不符则报出修复需求。`library/backup/snapshot.rs:213–229` 不能把版本正确当作修复完成。 |
| P1 · v31 带有效合并记录，另有查询为 `x'7b'` 的智能文件夹 | 两次升级均报 `InvalidColumnType`，仍为 31。v32 的文本截断为 `{` 时，正常库可开，但整份列表读取失败。只留正常项时得 1 项。 | `library/smart_folders/query.rs:68–89` 在容错解析前先取字符串。逐行检查类型，隔离并保留坏行。`library/smart_folders.rs:92–100,143–153,434`、`workspace/smart_folders.rs:274–276` 的列表与计数也要隔离。按 ID 访问仍报错，禁止把坏条件解释成全库。 |
| P1 · 统一标签目录有列却回退到版本 1，或保持新版本但缺 `name_provenance` | 对两个独立空目录先验证正常打开，改动后各重开和检查两次，分别一直报重复列、缺列。 | `tag_catalog.rs:266–301`、`tag_catalog/names.rs:6–10`、`tag_catalog/cache.rs:128`。保留未来版本拒绝，按实际列及结构决定补齐或要求修复。 |
| P1 · #1665，v32 手工删掉 `tagging_state.failure`，表内无打标记录 | 一万图样本 `quick_check` 正常，v1.3.1 和 `1b979e39` 能开，`a1ea7613` 连续两次报 `no such column: failure`，旧版仍可打开。仅在该空表样本补回列后可开。 | `library/store.rs:66,347–348`。正常旧库先跑加列钩子，`tests/tagging_commit.rs:363–382` 已验证。对版本与结构矛盾的库先保全并校验其余结构。确认可修后复用 `library/tagging_state.rs:198–218` 补列并按历史原因回填分类，再建索引。不可只补空列或回拨版本。 |
| P2 · v24 让旧“魔女”并入已有 `witch`，移除 `mat_tag_fact_insert` | 仍升级成功。`tag_fact / effective_tag / effective_tag_mat` 的目标行数为 **1 / 1 / 0**，保留触发器时为 1 / 1 / 1。两者 `quick_check` 都正常。 | `library/subscription_import/upgrade.rs:73–75`、`library/tags/names.rs:229–251` 依赖触发器。`library/store.rs:356–372,405–430` 除索引表和计数触发器外应查有效标签触发器，缺失时先备份，事务内复建派生表并校对事实数。 |

<a id="p6-isolation"></a>

## V1.4 隔离和旧库启动

### 从入口追到副作用

以 `feat/v14-*` 的代码合并为线索，再按生产调用关系复核。九组纯后端地基及 #1641、#1673 对这些模块的修正都停在 core，`crates/kinshoko-core/src/lib.rs:6,23,40` 是模块声明。方向解析增加了 `Library` 的方法。导出 Rust 方法不能直接从 WebView 调用。

| 组 | 最早能发生作用的代码 | 本次发布的实际路径 |
| --- | --- | --- |
| #1590、#1597、#1611、#1622、#1673 | [`ai/vault.rs:232–278`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/ai/vault.rs#L232-L278) 在显式使用时访问设备侧 `byok/profiles.v1.dpapi`，清理同名 `.tmp`。`ai/session.rs:194–237,374–455,466–509` 包含外送前复核、草拟、执行、重排。 | 壳层不构造 Vault 或 SearchSession，无自动探测、设置页、启动请求或用户库凭据列。普通 Pixiv 登录和自动更新仍各走原路径。 |
| #1598、#1606、#1618、#1641 的视觉部分 | [`visual_search/session.rs:158–184,287–327`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/visual_search/session.rs#L158-L184) 由显式查找进入工作区与许可，`visual_search/cache.rs:33–110,168–186` 在设备目录 `visual-search/<库 ID>` 打开独立 SQLite，使用连接内临时表。`visual_search/indexer.rs:50` 为索引入口。 | 未注册以图搜图命令，未在开库、导入、补色、后台任务中接索引器。缓存文件和图库的 `library.sqlite` 分离。 |
| #1615 | `library/filter.rs:31–32`、[`library/filter/orientation.rs:16–28,57–79`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/filter/orientation.rs#L16-L28)、`library/filter/nl_draft.rs:129–155` 增加独立输入和解析。 | #1622 已在 `ai/session.rs:273,331` 和 `ai/bridge.rs:174–187` 调用。两条内部调用不能推出普通查找已接线。旧工作区查询、分页和智能夹没有新增方向参数。 |
| #1619 | [`onboarding/store.rs:45–74`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/onboarding/store.rs#L45-L74) 构造时只拼 `onboarding.json`，读失败返回默认状态并带失败信息，保存时才创建父目录。 | 首次启动、恢复上次图库、已有库升级没有构造该存储，也没有启动引导标记写入。 |

**三项交叉检查**

1. 将 `src/bindings`、`src-tauri/src/command_registry.rs`、`src-tauri/build.rs`、`src-tauri/capabilities` 和 `src-tauri/tauri.conf.json` 与 v1.3.1 作路径差分，均为空。`Cargo.lock` 仅 #1662 的本地更新器替换少了两行。搜索生产入口时排除定义、模块内部使用和测试。壳层、前端中没有新增的 AI、视觉、引导、方向过滤调用。搜索生产构建全部 JS 也未命中 `profiles.v1.dpapi`、`visual-search.sqlite`、`onboarding.json`、`find_source`、`find_similar`、`parse_filter_draft`、`filter_image_ids`、`SearchSession` 或 `GuideStore`。字符串扫描只作旁证。
2. `crates/kinshoko-core/Cargo.toml:10` 关闭测试自动发现。核对 `ai/mod.rs:273–277`、`ai/session.rs:576–581`、`visual_search/session.rs:443`、`library/filter.rs:530–534` 的 `path` 或 `include!`，六份随地基加入的 V1.4 测试文件都有挂载点。#1646 后加的视觉实验需另跑。向导另见 `onboarding/mod.rs:9`。不能因为文件在 tests 下就认定默认 CI 已收集。
3. 这些结论只覆盖从 v1.3.2 应用入口可达的工作。无法用静态差分证明 Windows 二进制大小、映射开销或冷启动毫秒数严格不变。#1573 的后台补色确实会在图片页主动工作，#1575 会在对账时批查路径。将整晚所有改动概括成“启动零变化”会漏掉这些行为。

### 启动、升级和回退边界

- **恢复上次打开**　`src/App.tsx:224–236` → `src/ipc.ts:32–35` → `src/bindings/commands/library.ts:20,48` → `src-tauri/src/command_registry.rs:139` → `src-tauri/src/library/registry_commands.rs:9–13` → `src-tauri/src/library/access.rs:84–112`。`device_libraries.rs:406–421,429–455` 处理无上次记录、需要升级或更新版本的登记。`device_libraries/registration.rs:143–169` 先验位置、身份和版本，符合才开。新于本程序的库另有 `library/store.rs:262–269` 拦截。自动恢复返回空不等于删除登记。
- **显式升级**　`device_libraries/registration.rs:109–139` 和 `library/backup/snapshot.rs:203–229` 先留独立副本，核实身份、完整性和发布，再进入升级。`library/store.rs:296–309,347–387` 执行迁移和投影安装。图库的编号迁移列表与版本 32 不变。设备订阅库单列在 P1-D。#1663 和 #1665 新增未编号的 `library/migrations/p4_search_bigram.sql` 和 `library/migrations/tagging_failed_by_source.sql`，由打开时的投影安装执行。旧版本途经的 Rust 钩子有变化，重点是 `library/eagle_tags/upgrade.rs:23–90`、`library/eagle_tags.rs:124–143` 与 `library/subscription_import/upgrade.rs:20–90`，核对外部对应、来源和名称去重。不能只看 SQL 目录。
- **日常打开**　`library/mod.rs:308–327` 保留导入对账、孤儿清点和占位图补齐。前端 `src/startupGate.ts:29–80`、[`src/wall/useWallPages.ts:136–155,189–195`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/wall/useWallPages.ts#L136-L155) 分别管首屏就绪和分页代次。#1677 在已挂载的卡片数变大时保持已显示的进度，仍按实际目标结算，超时仍为 5 秒。首屏退场不能证明后台已无任务。
- **证据边界**　`crates/kinshoko-core/tests/library_maintenance.rs:23,51,66,98,141,396,490` 覆盖启动不自动升级、独立副本和版本边界，`tests/legacy_name_migration.rs:12–68` 造旧库、打开并逐字节检查 PNG。`library/store/tests.rs:141,241,285` 补充迁移检查。另用 SQLite 3.53.1 在内存运行 v16 夹具和后续 SQL，核对名称、事实、决定等五组数据、两处批读、`quick_check` 与外键。该 SQL 对照只验证语句，完整的 Rust 钩子由核心测试执行。

<a id="p6-p1-g"></a>

### P1-G · #1663、#1665 写入受限时旧库打不开，正常首开有额外成本

**用真实 core 交替打开。** v1.3.1 建库登记四张 PNG，一张放入回收站。候选恢复两次，再回到旧版，逐次核对图库 ID、三张在线原件字节、回收站 ID、`quick_check` 和 `foreign_key_check`。另取同份原件与 `tests/fixtures/spec78-legacy-v16.sql` 重组旧库，启动与直接访问均推迟升级。`DeviceLibraries::upgrade_registered` 显式升到 32，升级副本仍为 16，再试无动作。名称、外部映射、事实、决定均保留。两组都未出现 BYOK、向导、视觉缓存文件。#1634、#1664、#1673 合入后重跑一致。`a1ea7613` 再跑上述两组，另查四张原件、两个新索引和升级副本版本。两组都建立了二字索引和打标失败索引，未触发 V1.4 地基。

**快照交叉恢复。** 同一四图样本走 `Library::snapshot_at → restore_at → check_restored → open`。v1.3.1 快照到候选、候选到旧版、候选到候选、旧版对已由候选打开的库再做快照后分别恢复到两版，五种组合均核对四份原件，原件和整理信息问题均为零，回收站仍有一张。最后一组旧版把六张二字索引相关表也计入摘要，记录 38 张表。候选在 `library/backup/curation.rs:22–45` 排除它们，记录 32 张表。旧版核对 35 项、候选核对 29 项的差异来自排除规则。`a1ea7613` 与 v1.3.1 另对四图样本加入一条成功和三条失败的打标记录，分别在旧版、候选、回退后的旧版写入三种备注并做快照。每份向两版恢复，共六组。逐组校验原件与整理摘要、回收站 ID、打标记录、源快照文件未变、旧版 → 候选 → 旧版检索最新备注，均通过。此处只测图库快照接口，未把设备订阅库包含在内。

**普通写入的新增成本，P2 性能风险。** `library/mod.rs:308–326` 先开写库再起占位图任务。`library/store.rs:304–309,378–381,413–421` 在立即写事务内检查两张表和一个触发器。缺任一项就执行 [`library/migrations/p4_search_bigram.sql:1–13`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/migrations/p4_search_bigram.sql#L1-L13)，把图库所有图片序号放进待建队列。[`library/provider_text.rs:39–57,63–131`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/provider_text.rs#L39-L57) 生成相邻字符对，同步填完索引才返回。即使 `user_version=32` 也会发生，无编号升级副本。成本来自普通查找，和 V1.4 的视觉索引无关。

**复测办法**　v1.3.1 新库按 `image`、`placeholder` 各写 N 行。文件名形如 `画稿Study-000042.png`。备注除 42 为“猫娘”外均为 `art reference`。另测每图有一条带位置、URL、文字的来源。先用旧程序排空 `image_fts_dirty` 并截短 WAL。每轮复制一份相同数据库，由旧版、候选、候选三个独立进程依次量取 `Library::open` 函数的返回耗时，每档五次取中位数，阶段间核对结构并截短 WAL，末尾再用旧版打开。只模拟元数据，无十万份实体原图。Linux 共享四核，可能有后台负载和文件缓存。下表为 `cargo build --release --locked --offline -p kinshoko-core` 的优化构建，**不等同于 Windows 首屏耗时**。

| 库 | v1.3.1 | 候选首次 | 候选再开 | 主文件字节，截短 WAL 后 |
| --- | ---: | ---: | ---: | ---: |
| 1 万 · 短备注 | 17.00 ms | 101.75 ms | 26.56 ms | 8,617,984 → 9,015,296 |
| 10 万 · 短备注 | 23.29 ms | 880.16 ms | 17.33 ms | 81,350,656 → 84,635,648 |
| 10 万 · 每张另含来源 | 21.67 ms | 2,689.58 ms | 24.38 ms | 130,641,920 → 137,199,616 |

- 计时基线为 `1b979e39`。另用未优化构建重复三轮，十万张短备注首次写开中位数 8,037 ms，复开 275 ms。这一数值不作发版性能门槛。只读首开既能查到 42，也不建表。
- 旧版在新索引落地后把 42 的备注改为“线稿”，二字索引独立待办为 1。候选只读能查“线稿”，不再命中“猫娘”。可写重开后待办清零，两档样本完整性和外键均正常。`library/filter.rs:349–386` 把未更新行并入候选再按原文复核，高频词走旧路径。
- 另取十万张短备注库，在候选首次写开约 250 ms 时强制结束实验进程。六项二字索引对象均未落盘，版本仍为 32，十万条记录与 42 的备注保留，`quick_check` 正常。旧版 37.66 ms 可重开，候选 1,902.87 ms 补齐六项。另三轮按 30 ms 间隔观察 WAL，按表中顺序最多看到 436,752、4,132,392、9,476,032 字节，是峰值下界，不能当作所需磁盘空间。
- **写入受限时仅候选打不开，属条件性 P1。** 两档短备注样本分别给独立进程设置 `RLIMIT_FSIZE=196608` 字节，忽略 `SIGXFSZ` 以取得真实写错误。每档两次交替打开，v1.3.1 均成功，候选均返回 `Db(SystemIoFailure)`，扩展码 778。`1b979e39`、`a1ea7613` 优化版和 `3bd71550` 非优化版一致，失败后未留下半套索引，解除限制能重开。这里模拟单文件写入受限，没有填满设备，不能等同于 Windows 磁盘空间耗尽或推算触发概率。建议将可重建索引准备和必要的开库事务分离。仅在确认基础库完整、派生索引事务已回滚后允许旧查询或只读浏览，不吞真实存储错误。
- **放行前量一次真机。** 用有来源和长备注的常用库，比较只读预检、首次写开、二次写开、首屏响应和 WAL 峰值。若十万图首开无法满足实际预算，建议先让普通查询走现有精确检查，按批在后台补索引。完整性标记落盘前保留待办和旧查询路径，允许取消、磁盘不足后重试及回到旧版编辑。不要将半成品索引直接当作完备结果。

**最终基线 `a1ea7613` 复验**　同样的样本和五轮中位数，单列最后一次旧版重开。两项新索引存在时版本仍为 32，完整性和外键通过。再测旧版编辑、候选只读和写开补齐，检索与上述一致。

| 合成图库 | v1.3.1 | 候选首开 | 候选再开 | 回退 v1.3.1 | 主文件字节，截短 WAL 后 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 万 · 短备注 | 17.85 ms | 96.39 ms | 20.33 ms | 16.06 ms | 8,617,984 → 9,019,392 |
| 10 万 · 短备注 | 18.07 ms | 829.27 ms | 16.45 ms | 14.62 ms | 81,350,656 → 84,639,744 |
| 10 万 · 每张另含来源 | 15.95 ms | 2,415.14 ms | 26.52 ms | 19.58 ms | 130,641,920 → 137,203,712 |

**单独测试 #1665。** `library/store.rs:304–309,347–348` 在同一写事务中先执行 [`library/migrations/tagging_failed_by_source.sql:1–3`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/migrations/tagging_failed_by_source.sql#L1-L3)。另用 `1b979e39` 预建二字索引，十万张各写一条同来源的打标记录，均分两类失败。每轮复制后依次用该版开一次、末版开两次、v1.3.1 开一次，五轮中位数如下。

- 1% 失败时依次为 27.25、24.63、19.61、22.47 ms，主文件增加 40,960 字节。首开时间差在波动之内。全失败压力样本依次为 17.81、86.73、14.83、14.78 ms，增加 3,387,392 字节。在相同的文件写入上限下，1% 组都能打开，全失败组仅末版连续两次返回 778，每次均在独立副本上重现。失败后已建的二字索引还在，新索引未落盘，解除限制再开保住全部十万条失败记录。该压力样本不代表实际失败比例。
- `library/tagging_state.rs:93–98` 的生产查询在无新索引时走原来源索引，建成后命中新增覆盖索引。新旧 SQL 在两档均得到 500 / 500 和 50,000 / 50,000，每类各取一张入回收站后，两项计数各少 1。建议连同 #1663 保留可降级读取路径，并在存储空间恢复后重试建索引。

<a id="p6-closed"></a>

## 已关掉的风险与仍须保留的回归测试

### 截图历史 · #1641 修复，撤销阻断

`src-tauri/src/desktop/mod.rs:265–268`、`src-tauri/src/desktop/pins.rs:401–414` 依次调用 `CaptureHistory::open_restoring` 和 `finish_restore`。用真实核心写入 4×4、6×4 两张 PNG，关闭后分别改 `history.json`，再跑两阶段。表中为结束时剩余的 PNG 数量。

| 输入 | v1.3.1 / #1641 前 | #1641 合入后 |
| --- | ---: | ---: |
| 完整索引 | 2 | 2 |
| 截断为 `{` 或版本 100 | 2 | 2 |
| 仅有 `{"formatVersion":1}` | 0 | 2 |
| 第二项与第一项同 ID | 1 | 2 |

`desktop/history/open.rs:17–24,72–85,123–135,166–184` 已要求条目字段并排除重复 ID，四类异常都保留不可读索引证据。把 `history.json.tmp` 设成目录故意阻止提交，修复前首轮已清孤儿，重试为 `Ok(false)`。修复后首轮失败时仍保留，移除障碍后重试 `Ok(true)`，才清真正的孤儿。不能靠本补丁恢复已被旧版删除的图。

### Pixiv 收录 · #1656 修复，撤销阻断

#1635 新增的 `tests/swarm_pixiv_chaos.rs` 在 `crates/kinshoko-core/Cargo.toml:10` 关闭自动发现后没有注册。将它和对应依赖单独用 `rustc --edition 2024 --test` 编译，在回环 HTTP 服务上运行 `--include-ignored --test-threads=1`。`188255a0` 为 9 过、3 败。把相同的三个失败用例连到 v1.3.1 结果一致。合入后 `1b979e39` 为 **12/12 通过**。三条原始 `ignore` 仍在，建议注册独立目标、解除这些忽略，或与已挂载的同类断言合并。

| 故障及原测试行号 | 合入前实测 | 合入后及生产位置 |
| --- | --- | --- |
| `:499–515` 退订完成才回应最后一页 | 已收录 1，账本无缺页 | 取消且第 0 页仍缺，`subscription/check/mod.rs:435–452` 在下载后再查订阅 |
| `:474–497` 关闭订阅再回 502 | 更新了完成时间并用掉一次重试 | 取消、无完成时间、重试次数 0，`subscription/pixiv/api.rs:416–427` 复查会话 |
| `:423–441` 首次 429，起点 10000 ms | 应在 910000 到期，实际 1810000 | 首次来源退避 15 分钟后到期，不再叠加 30 分钟普通重试，`subscription/schedule.rs:8–29` |

`subscription/pixiv/api/download_tests.rs:148–232` 另有正式回归。保留换目标库时同作品按旧库收完、退订时不收、已取消响应仍记来源退避三者的区分。验证范围限于上述给定的响应顺序。

### 预览探测 · #1659 已修复本轮 #1579 引入的排队问题

#1579 共用六个探测槽，#1602 的 Rust 合并请求要等 JS 派发后才生效。用真实 `measurePageSizes`，替换 URL 转换和读图，A、B 各为 1×1 封面加六页。先让 B 六页返回空，下一次预算为 500 ms。再让 A 六次读取挂起并取消 A，令 B 立即可读 4×3。合入前第二次 B 在 500 ms 内**没有新读取**，仍为 1×1，过 4 秒重开才正确。#1643、#1659 两份候选代码分别复验，第二次均派发六次并取得 4×3。当前主线的 `src/pixiv/pageSizes.ts:76–128,136–188`、`src/pixiv/imageSize.ts:2–21` 在最后一个消费者退出时释放探测，保留仍有人使用的请求。两份补丁覆盖相同逻辑。#1643 最终合入时只给该路径补了测试，未改回 #1659 的实现。这里验证调度和尺寸，没有测真实带宽。收藏的可见性是另一条路径，见 P1-H。

### 内容恢复 · #1634 已移除后台清点竞争，保留 Windows 复验

对 #1651 [列出的五次作业](./p1-data-safety-crash.md) 复读原始日志。[第一次](https://github.com/Yukk1No/kinshoko/actions/runs/52789907199/job/163400565611)、[第二次](https://github.com/Yukk1No/kinshoko/actions/runs/52825620388/job/163522604931)、[第三次](https://github.com/Yukk1No/kinshoko/actions/runs/52850936347/job/163608469076) 在[修复前的第 408 行](https://github.com/Yukk1No/kinshoko/blob/1b979e399135b7cdd067333d44cb9e4e5709c742/crates/kinshoko-core/tests/backup_content_restore.rs#L408) 失败，另两次通过。三次最后一条完成的是 `content_restore_library_unpacked/exit`。接下来普通报错，本应当场回滚，父进程补偿了 1 批，预期为 0。这五份是定向抽样，不能推算发生率，没有证据证明旧库丢失。

`library/backup.rs:370–375` 现在只同步对账、关连接、再验身份，暂存库不再经过 `library/mod.rs:317–326,351–358` 启动后台清点。`library/backup/snapshot.rs:113–137,161–198,267–340` 用同一读快照分 256 页复制，有进度重置等待，取消和并发写有回归测试。`library/recovery.rs:50–59` 先检查整批暂存路径，原件导出和备份取数都核对文件归属。现有日志不能证明后台句柄是旧问题的唯一根因。

#1634 [较早的 Windows 作业](https://github.com/Yukk1No/kinshoko/actions/runs/52861499456/job/163644676627) 恢复用例通过，另在 `tests/sqlite_materialized_fts.rs:76` 报 `NotALibrary`。[后续作业](https://github.com/Yukk1No/kinshoko/actions/runs/52866859385/job/163662815467) 两项均过，分别 47.393 秒、1.459 秒。合入后的 [bfa0f26d Windows 分片](https://github.com/Yukk1No/kinshoko/actions/runs/52872097762/job/163680264403) 两项均过，分别 20.576 秒和 1.153 秒。本地两次跑完恢复六轮故障组合和该 FTS 目标。建议在最终 Windows 构建重跑。`tests/backup_content_restore.rs:317–327,334–341,399–428,455–461` 已排除显式回滚失败，仍应断言确实抵达所选注入点，避免更早的其他错误误过。解包、发布库、发布参考组三点各测退出和普通报错，补偿分别为 1 和 0。核对原库、组、设置保留，重试成功。另见 #1658 的 B1–B3。

### 更新与自启 · #1662 修正进度归属及安装暂存

#1607、#1621 都改过更新组件。按 #1640 [H03 第一例](./h03-install-autostart-update.md)，在 v1.3.1 和修复前版本各重现一次。下载 1.0.0 时切换到有 2.0.0-beta.1 的通道，新行显示旧包的进度。模拟 IPC 只领取过 1.0.0。#1662 后的 `src/Update.tsx:128–136,224–239` 分开显示，失败也带上原版本。`src/Update.channel-switch.test.tsx:484–507` 覆盖换到新版本与已是最新，两例已过。

- `src-tauri/src/backup.rs:290–295` 和 `src-tauri/src/backup/operation.rs:112–133,365–400` 在安装占用期间关窗后重查备份计划。`src-tauri/src/shell/windows_autostart.rs:86–119,128–136` 区分缺参数的启动项，启用失败时按原类型和值回滚。保留 Windows 注册表和失败重试测试。
- `Cargo.toml:45–47` 启用更新器本地补丁。按 v1.3.1 的锁文件校验公开发行包 2.13.1，逐字节比较，19 个共有文件中只有 `vendor/tauri-plugin-updater/src/updater.rs:944–982,1054–1115` 改过。安装未交接时由 TempDir 回收，成功交接后寿命移交，不能在启动安装器前删除。上游具备同等清理后再依 `vendor/tauri-plugin-updater/PATCH.md:12–14` 退掉本地副本。`src-tauri/tauri.conf.json:51–54` 配置的下载式 WebView2 已用 `src-tauri/installer-template.nsi:547–562,583–592` 的私有目录处理失败与返回。

## 建议修与清理清单

<a id="p6-p2-a"></a>

### P2-A · 部分补色失败后，同数替换的图片可能一直缺席颜色搜索

**建议优先修，影响搜索完整性。** #1573、#1577、#1587、#1591 在这里交汇。普通浏览和原图不受此问题影响。新图已随导入取得色卡时不触发，换入未缓存的图库、恢复旧图或未拿到导入色卡时有风险。

1. 复用 `tests/palette_task.rs:18–74,251–263` 的真实 `WorkspaceSession`，导入两张不同的 4×4 PNG，先把 B 放回收站，令 A 原件暂不可读。全部图片位置补完后 `completed, failed=1, remaining=0`，`ready=0, pending=1, version=0`。
2. 两次覆盖读取之间，把 A 移进回收站并还原 B。同一会话的 `count_colors` 与 `palette_fill_status` 序列化后和之前逐字段相同。显式再调用 `start_palette_fill`、`run_palette_fill` 能补 B，`ready=1, pending=0, version=1`。
3. 将这组真实响应在 Node + jsdom 交给 `createBackendMirror`、`useBackendMirror` 和 `usePaletteFill`。失效重读再展开选色区，启动次数仍为 **1**，`caughtUp=true`、`pending=1`。卸载再挂载后启动次数才为 2。测试按上面的顺序安排读取，未证明每次 UI 操作都会合并为一次读取。

[`src/colors/usePaletteFill.ts:68–76,100–135,187`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/colors/usePaletteFill.ts#L68-L76) 用位置保存失败**数量**，只在余量下降时缩减，同数替换后 `missing` 仍为零，扫全库时也被 `cover.pending <= known` 截住。即使清掉数量，启动签名也仅含位置、计数和取消状态。`src/state/colors.ts:16,52–62` 的工作区事件会重查，但没有缺图身份。`crates/kinshoko-core/src/workspace/browse/colors.rs:39–60,84–90` 将缺色卡行另存，评分只看已有色卡。色表版本只能说明色卡批次。

**改法**　在后端按当前可见来源维护缺色集合标识，随覆盖统计返回，或用已有工作区修订触发一次受限重查。用该标识约束失败豁免和启动签名，集合改变时重新核对。避免因普通进度事件反复重试同一坏图。在 `src/App.colorGate.test.tsx:27–59` 的夹具补同数替换、原集合不变和安全范围变化三例。验收时 B 可搜到，只有 A 时不会循环启动。

<a id="p6-p2-b"></a>

### P2-B · V1.4 接线前修正方向条件的原句校验

**不阻断 v1.3.2。** #1673 已校验枚举的输入类型，合入后下列行为依旧。#1597 的 `frame` 携带原句，#1622 增加了并列的 `orientation`。[`crates/kinshoko-core/src/ai/intent.rs:96–99,115–121,145–151`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/ai/intent.rs#L96-L99) 只在 `frame` 非空时校验引文并比对两字段。`ai/bridge.rs:47–50,116–123` 又允许仅凭方向形成可执行输入。在 Linux 上用实际 Rust 库，以查询 `cat` 和下列模型响应调用 `IntentV1::parse` 再 `draft`，即使原句没有方向，实测 `input.is_some()=true`、`issues.len()=0`，形成只查横图的草案。

```json
{"version":1,"groups":[],"colors":null,"frame":null,"orientation":"landscape","unresolved":[]}
```

**改法**　区分外部模型回复与本地解析或用户主动编辑。外部方向应当有可核对的原句，或由本地解析确认，否则保持待确认。兼容旧 `frame`。在 `tests/v14_nl_orientation_fusion.rs:65–66,173,227–255` 补无方向、两字段冲突、用户主动改变方向三种情况。本次直接调用解析和绑定，没有接外部服务。

**接线文档已经落后。** #1631 的 `docs/v1.4/backend-to-ui-wiring-blueprint.md:3,39,139,141` 固定在 #1622 之前，仍写 AI 严格比较、本地解析独立、意图不含 `orientation`。`ai/session.rs:242–278` 已先调本地解析器，`ai/bridge.rs:173–188` 已复用同一方向阈值。实测 `Frame::Square.matches(100,98)` 为真，`Landscape` 为假。将蓝图改为共用 98% 边界、区分有无可解析条件的分词路径、补 `orientation` 可选字段和引文约束。

<a id="p6-p2-c"></a>

### P2-C · Windows 安装交接还需验证最后一次钉图移动和失败恢复

[`src-tauri/src/updater.rs:145–153,218–224,246–260`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src-tauri/src/updater.rs#L145-L153) 在安装回调调用 `src-tauri/src/desktop/exit.rs:13–19`。`src-tauri/src/desktop/pins/native/host.rs:25–46,112–114,247` 从线程局部取得消息队列。真机上先移动钉图立刻更新，连续模拟两次安装器启动失败，再成功交接。分别查钉图能否继续操作、最新位置是否写入、失败暂存是否清空和成功交接时安装器是否仍可读。如有丢位，将待保存事件交主线程排空并确认后再交接，保留失败恢复。这里核对了线程路径，未在 Windows 复现丢位。

<a id="p6-p2-d"></a>

### P2-D · 分享失败后暂存目录可以留下原图

**已复现，存量。** #1581、#1603、#1625、#1642 涉及包、导入和取消。取两版实际的 `cleanup_stage` 函数和各自 core，在临时目录导出三张 PNG 的分享包，再导入新建的暂存库。第二张写入前用 SQLite 触发器 `WHEN (SELECT count(*) FROM image)=1` 触发 `RAISE(ABORT, …)`，关闭句柄后调用清理。未在 Windows 真机上触发文件对话框。

| 场景 | v1.3.1 与候选相同 |
| --- | --- |
| 三张写完、发布前按取消路径清理 | 返回成功，目录消失 |
| 第二张写失败 | `DirectoryNotEmpty`，有 `.originals.lock`，磁盘上还留着第一张原图及库文件 |
| 写完后放入 `note.txt` | 拒绝清理并保留外来文件，符合保护要求 |

`library/import/commit.rs:270–281` → `library/import/originals.rs:240–244` → `library/recovery.rs:214–216,244–255` → `library/backup.rs:182–194` 会产生原件锁。[`src-tauri/src/library/share_package.rs:297–364,376–415`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src-tauri/src/library/share_package.rs#L297-L364) 的根文件清单仅认另两把锁，整批停止，错误只进日志。**改法**　在库 ID、目录边界、普通文件与独占状态都确认后才回收本次操作的空锁文件，未知文件、链接、活动租约和外来目录仍拒绝。用上述三例加锁占用的第四例验收，不可按 `.kinshoko-import-*` 批删。

**内容核对的测试缺口**　#1639 的 `tests/swarm_backup_chaos.rs:872–874` 明确忽略一项内容段一致性测试。导出在 `library/share_package/export.rs:261–268` 记录内容摘要。建议在 `library/share_package/mod.rs:212–224` 的共用读取入口，对已声明的摘要做一致性核对，保持与旧格式兼容，用预览、导入和失败后库未改变三个断言收回这项忽略。此处记录现成测试的覆盖缺口，未计为已复现的数据损坏。

**另一个取消窗口**　同文件 `:394–407,436–481` 先改名发布，再检查取消并登记。两者之间取消，可能提示已取消却留下完整未登记目标。这是代码路径推断。把改名作为明确的提交边界，之后完成登记或明确返回保留的路径供恢复。补一条在发布后、登记前置位的测试。

<a id="p6-p2-e"></a>

### P2-E · 包、原件和缩略图的异常退出清理

| 路径 | 判断及建议 |
| --- | --- |
| `package/writer.rs:73,197,219–226`、[`backup/target/package.rs:79–85`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/backup/target/package.rs#L79-L85) | 正常发布改名，退出作用域依赖 Drop。强制终止时可能留 `.kinshoko-*.partial` 和工作目录。用操作日志记本批确切路径并在下次取得排他权后回收。测试区分取消、进程退出、用户放入同名文件。 |
| `backup/target/files.rs:36–50,119–137`、`backup/target/prune.rs:66–90` | 复制中断可能留下 `.<sha>.tmp-<uuid>`，按正式清单轮换无法证明它的归属。把未发布暂存件和仍被历史快照引用的原件分别核对，不放宽正式原件的保护。 |
| [`library/permanent_delete.rs:184–194,310–330`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/permanent_delete.rs#L184-L194) → `library/thumbnail.rs:294–307` → [`library/thumbnail/cleanup.rs:70–99`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/crates/kinshoko-core/src/library/thumbnail/cleanup.rs#L70-L99) | #1636 已有失败重试和重新导入保护。移除 `original_removal` 行到写派生图重试标记之间仍能退出，重启时没有该标记可重试。建议在删原件债务前持久记录待清 SHA，清派生图前再次检查重收，或启动时分批对账。 |
| `src-tauri/installer-template.nsi:565–578` | #1662 后，固定临时文件只在未启用的嵌入式和离线安装模板中。切到这些模式前一并改用安装私有目录，不列为当前残留。 |

**备份包中断已复现，存量。** #1575、#1581、#1582 修改过备份快照。两版都用四张 PNG 和一个已成功导出的同名包。按 `tests/backup_package.rs:37–66` 调 `export_backup_package`，在 `backup/target/package.rs:104–110,138–155,212–222` 进度写满后的第二次取消检查，即核对完包、改名前，分别返回取消或让子进程退出 99。正常取消返回 `Package(Cancelled)`，无残留。中断时旧包仍逐字节不变，但 `.kinshoko-*.partial` 已是有七个条目、含四份相同原件的完整归档，另有 `.kinshoko-export-*` 中的清单和四行图片记录的 SQLite 快照。两版再次成功导出后，三份暂存文件均原样保留。建议每个导出任务记录这两个路径及文件身份，恢复时在同一目标目录取得排他权，保留无归属或已经被替换的文件。

**永久删除中断已复现，存量。** 对照 `tests/permanent_delete_trash.rs:235–244,265–301,305–324`。用 v1.3.1 建四张 PNG 的库，留一张在回收站。两版各测四种时序，分别只留导入自动生成的网格缓存，以及另调 `Library::thumbnail` 生成 128、256 两档文件。共 16 次。每次重开两次，都等到 `orphan_scan_status` 返回 `Complete`。

- 正常删除、`KINSHOKO_FAULT=permanent_delete_after_commit` 退出、`permanent_delete_before_unlink` 返回 `error`，都能清完目标缓存。
- `KINSHOKO_FAULT=permanent_delete_before_unlink` 加 `KINSHOKO_FAULT_ACTION=crash`，退出 99。第一次重开清掉一项暂存，第二次为零。`image`、`placeholder`、`original_removal` 和正式原图均无该项，旧 ID 也读不到图。只导入时 `pack/index.sqlite` 内仍有一条 384 档记录。加两档文件时，留下三个缓存条目和两份字节未变的 WebP。临时库单独补上对应 `cache/thumbs/v2/retire/<sha>` 后再次重开，四组均清掉目标，邻图保留。
- `library/recovery.rs:69–73` 重放未销账项，`library/mod.rs:351–357` 启动另一个后台任务重试带标记项。两者都看不到这批残留。`library/thumbnail/derivative.rs:133–170` 在导入时可直接写缓存，`src-tauri/src/library/thumbnails.rs:84–95` 读字节。两份散文件只代表需要文件路径的调用。这里核对索引和文件的逻辑删除，不代表底层存储抹除。补用例还要覆盖同内容重新收进图库时保留新缓存。

文件名、目录存在或一次故障返回本身都不能证明文件可以安全删除。

<a id="p6-p2-f"></a>

### P2-F · 有效但不可见的滚动位置仍会读到末页

**#1675 修复了坏记录。** 用 `src/wall/Wall.workspace-anchor.test.tsx:19–26,107–178` 的模拟后端，每页固定 500 张，共 20 页。分组写入 `wallAnchorKey`，渲染真实 Wall，逐次放行已有请求。v1.3.1 和 `1b979e39` 未存位置或 JSON 截断成 `{` 时只取 1 页，`{}`、缺少 delta 或 delta 为 `1e400` 都取到第 20 页。`src/wall/core/useWallViewport.ts:34–47` 现在验证非空字符串 ID 和有限数值偏移。`86a5b5cf` 与 `82152d2e` 复跑，五组都只取 1 页。安全模式下保存 `{}` 再连续挂载两次也只取 1、1 页。

- **存量。** 找不到 `{"id":"m-120","delta":0}` 的对照组在两版仍取满 20 页。普通模式读完清理，候选开安全模式再挂载两次都读 20 页且原值保留。这里是夹具响应次数，实际程序会根据进度改用每页 1,000 张。未见读取超出安全范围。`src/wall/useWallPages.ts:180–208,231–245` 追到命中或游标结束。`src/wall/Wall.tsx:106,118–120` 主动保护暂不可见的目标。按可见范围、工作区修订记住完整查无的结果，修订或范围变化再试。不得删除暂被隐藏的位置，保留 `src/wall/Wall.workspace-anchor.test.tsx:315–353` 的保护断言。另测 5 万张有效远端目标和图集页。
- **#1667 已修复空墙预取。** `src/wall/Wall.scroll.test.tsx:233–243` 先挂起四次解码，刷新为空并确认无挂载卡，再放行。v1.3.1 和修复前累计都解了 14 张。`src/wall/usePrefetchThumbnails.ts:26–38` 现在在空窗口、空墙和布局数量不符时调用 `want([])`。实测只完成四个在途任务。未证实旧图曾显示在屏幕上。
- **#1667 已修复复用墙切换时的串位。** 仅更换 `anchorStorageKey` 并复用同一个 MasonryWall，滚动 1,200 px 后立刻改键，等待 300 ms，修复前 A 的 `m-9` 被 B 的 `m-120` 覆盖。`src/workspace/LibraryWorkspace.tsx:195,481–492` 主入口已按视角重挂，本来就不触发。`src/wall/core/useWallViewport.ts:182–214,288–298` 改为同时保存键和映射后的锚点，切换时停滚并保存旧值。`src/wall/core/MasonryWall.viewport.test.tsx:486–527` 两例通过，复用也保留原位置，惯性未串墙。

<a id="p6-p2-g"></a>

### P2-G · 视觉检索的两种误差，V1.4 接线前处理

#1646 的 `tests/swarm_visual_accuracy_lab.rs` 也未注册为默认测试。单独编译并包含忽略项，**3 过、2 败**。两条失败均有原始标注。尚无应用入口，不阻断 v1.3.2。

- `:99–113` 只给无关画面加边框，16 次均未误报。共用工具栏后 16/16 命中同一来源，20 至 22 个几何内点。`visual_search/source_match.rs:274–287,295–346` 计数前应检查证据在画面内的分布，抑制仅落在边栏或重复组件上的匹配。复测裁切、缩略图、水印等正例，不能只抬阈值。
- `:235–243,245–295` 把场景 13 亮度提高 16，候选首位由 60 换为 18。64 张池里同输入重跑 16/16 一致，只改亮度后首位保持 2/16，前五交集共 49/80。把原画纳入候选则 16/16 排第一。`visual_search/similar_ref.rs:127–160,172–192` 应分别比较明度归一化、颜色和空间权重，用真图标注复核。排序变化本身不证明相关度降低，不能以固定一个合成样本的排序为唯一目标。

<a id="p6-p2-h"></a>

### P2-H · Windows 工作流的三个边界

对照 #1676 [W21、W04、W01](./p5-windows-ux-edge-cases.md)。#1596、#1600、#1623 改动了命令、通知和桌面处理。以下三处行为在 v1.3.1 源码已有相同条件。

1. **迟到的失败挤掉新撤销。** 在 `src/desktop/DeskGroupsPanel.page.test.tsx:208–225` 的真实组件和模拟 IPC 中，移出 A、点撤销、挂起响应、移出 B。此时有一个撤销按钮，未发释放命令。再拒绝 A 的请求，即调用 `forgetPrune("B")`，原撤销按钮消失。[`src/desktop/useDeskGroupActions.ts:76–106,115–125`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/desktop/useDeskGroupActions.ts#L76-L106) 对迟到失败再次放提示，顺带触发 B 的关闭处理。`src-tauri/src/desktop/desk_commands.rs:294–327` 和 `src-tauri/src/desktop/desk_commands/undo_records.rs:8–29` 只保留最近一次记录，可能带着截图字节。实测到前端发出释放请求，未证实真机数据丢失。建议在失败回调里比较 `undoToasts.current.get(slot) === id`，旧请求单独报错，不替换新的撤销。覆盖单张、批量、拆分三个入口，确认 B 仍能撤销。
2. **#1643 已解决输入法焦点问题。** 按 `src/pixiv/compass/ArtistQuickTray.test.tsx:81–97` 挂载托盘，在搜索框派发 `ArrowDown`，令 `isComposing=true`、`keyCode=229`。`86a5b5cf` 事件被阻止，焦点到了第一行。`82152d2e` 的 `src/pixiv/compass/ArtistQuickTray.tsx:84–92,119–124` 已复用 `src/ui/composing.ts:5`，重跑事件不再被阻止，焦点仍在输入框，普通方向键仍可进列表。画师卡和名录也加了保护。未模拟实际输入法候选窗。上一项桌面撤销在本轮重跑仍失败，单独比对提示 ID 后 B 没有被释放，仍有一个撤销按钮。
3. **收集目录可能漏报单项读取失败。** #1593 的 `library/import/collect.rs:52–64,131–147` 用 `entries.flatten()`，丢掉已经打开目录后迭代返回的 Err。v1.3.1 同文件 111–119 行也过滤掉失败。收集时逐项匹配，错误交给 `read_error`，成功项仍排序处理。给目录迭代器注入成功、失败、成功，确认回执有一次失败且后图仍能导入。这里只做了源码核对。

<a id="p6-p2-i"></a>

### P2-I · Windows 构建成功，但 WebView2 131 的还原度实验有 11 项失败

**存量，不能只看作业结论。** [`.github/workflows/ci-app.yml:128–141`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/.github/workflows/ci-app.yml#L128-L141) 的还原度实验设置了 `continue-on-error`。`e2e/fidelity-gate.mjs:32–41` 仍转交进程退出码。对比 [v1.3.1 的 Windows 日志](https://github.com/Yukk1No/kinshoko/actions/runs/52717585611/job/163155235673) 和 [本次候选的 Windows 日志](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131605)，去掉时间戳和行首尾空白后，两份 Markdown 报告逐行相同，**均退出 1**。[#1577](https://github.com/Yukk1No/kinshoko/actions/runs/52760167960/job/163299013514)、[#1652](https://github.com/Yukk1No/kinshoko/actions/runs/52864185640/job/163653659394)、[#1665](https://github.com/Yukk1No/kinshoko/actions/runs/52875813042/job/163692411762)、[#1677](https://github.com/Yukk1No/kinshoko/actions/runs/52875846549/job/163692512649) 的报告也相同。Windows Server 2022、WebView2 131.0.2903.86、SwiftShader。38 个样本中 4 个只记录，主实验 34 项中 23 过、11 败。离屏钉图实验 34 项全过。

- **分清两种色差。** [`src/fidelity/FidelityGate.tsx:67–92,101–140`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/fidelity/FidelityGate.tsx#L67-L92)、`docs/validation/acceptance.md:166–172` 要求查看器显示内容与 128 px 缩略图的色差小于 1，走 SDR 派生图的还要和标称值比较。6 张 LUT、CMYK 和 YCCK 样本失败，判定最大值为 6.33–7.04。直显路径另有 4 张 gAMA、cICP 样本为 4.43–7.03，带 eXIf 的 `orientation-6.png` 达 73.32。不可将这些值全解释成缩略图和大图的色差。
- **对照两版输出。** #1577 的 `fidelity/render/mod.rs:157–170,185–194,298–305` 复用帧取色，#1652 的 `src/fidelity/FidelityGate.tsx:76–92,249–280` 调整资源释放。为 v1.3.1 与 `a1ea7613` 分别在 Linux 编译，按 `fidelity/gate.rs:289–345` 用 `gate::prepare` 各导入 38 张，去掉随机图片 ID 后测量计划一致。核对新库中的二字和打标失败索引仅在候选存在。逐张对照原件、1:1 显示文件、128 和 256 两档缩略图、`display_scaled(128)`，共 **190/190** 组字节相同。结论限于本组固定样本。
- **定位测量差异。** 以两版 Rust 导出的同一批样本，将原 `decode`、`measure` 和 `src/fidelity/colour.ts:24–32,94–111` 放入无头 Chromium，仅读图 IPC 改为喂入已导出的文件。131.0.6778.0 复现同样 11 项。方向样本用 `createImageBitmap` 读到 192×256，缩略图 128×96。另以 `src/viewer/ViewerParts.tsx:227–255` 同类的 `<img>` 解码，原图读到 256×192，该项色差降为 0，仍有 10 项失败。Chromium 156.0.8078.79 两种读法各 34/34 通过。这是画布读回，不能据此判断真机屏幕颜色，亦不能断言看图时一定发生了方向错误。
- **改法**　在 `src/fidelity/FidelityGate.tsx:107–112` 先比较解码尺寸与正向尺寸。对不符者单列方向失败，补实际图片元素的读回，再测色差。`src/fidelity/colour.ts:94–108` 先查矩形边界，避免横坐标越界读到下一行。以同一批样本对照 131 与当前发行环境，分开报告图像方向、标称色差、缩略图差异，在真机上保留校色状态。保留当前阈值，对比已发布版的逐项差异，增加失败项或色差明显扩大时单独预警。

<a id="p6-p3-a"></a>

### P3-A · 同批版本链多写变更日志

`crates/kinshoko-core/src/library/permanent_delete.rs:237–239` 先清全部后继的前驱，再删本批。若后继本身就在本批，它也会触发一次更新。见 `library/migrations/1038_provider_change_log.sql:19–37` 和 `library/provider.rs:449–480`。触发器记录有界，额外写入可能让较早的增量锚点更快失效，失效后可全量重读。没有发现业务行丢失。

**改法**　在清前驱的 UPDATE 上补 `AND id NOT IN (SELECT value FROM json_each(?1))`，本批以外的引用仍须清空。先保留外键检查和回滚测试，再以真实版本链占比决定是否采用。下文给出差分数值，不把日志条数当作耗时收益。

<a id="p6-p3-b"></a>

### P3-B · 清理无调用的导出和 IPC 外壳

- 对 `git diff --diff-filter=AM v1.3.1 origin/main -- src` 内 199 个非测试 TS/TSX 文件用 Rolldown 解析具名声明，843 项导出中，`PeekTip`、`ViewerGeometry`、`WorkspaceColors` 只见声明。扩大到未改文件后，用 `git grep -n -w -e PeekTip -e bandOf -e ViewerGeometry -e WorkspaceColors -- src scripts e2e design` 复查。`src/colors/Ruler.tsx:144–151`、`src/colors/reach.ts:24`、[`src/viewer/useViewerGeometry.ts:127`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/viewer/useViewerGeometry.ts#L127)、`src/workspace/useWorkspaceColors.ts:201` 四个声明在 v1.3.1 和本轮都未找到消费者。先移除三种类型和一个函数，再跑类型、打包与颜色测试。类型会被擦除，不能据此声称能明显缩小安装包。
- 以 `src/main.tsx`、`src/entries/capture.tsx`、`src/entries/desktop-menu.tsx` 为入口，让生成命令模块保持外部引用，检查摇树后的方法调用。278 个命令有 10 个未出现。去掉 `src/ipc/invoke.ts:35`、`src/startupTiming.ts:17` 的两个直接日志调用，以及 `scripts/check-command-names.mjs:20–31` 列出的初始化、性能和端到端专用五项，余下三项见表。命令名对照通过只保证名称有效。删除前查外部契约、动态调用与测试，同一个 PR 同步改注册、绑定、包装和对应测试，不把无调用当成功能可删。
- `src/backup/kinshokoFile.ts:99–103` 的 `closeAllPackages` 有测试消费者。#1672 后 `src/i18n/format.ts:30–32` 的 `formatPercent` 也只见于测试，实际入口用 `percentOf`。一并区分 `src/pixiv/pageSizes.ts:197`、`src/runLog.ts:70`、`src/startupGate.ts:89` 的测试复位函数。`crates/pin-shell/src/lib.rs:17–26` 的三处 `expect(dead_code)` 只适用于非 Windows 且非测试的构建。两类均不建议照上面删除。`PaletteNotice` 旧入口已移除。未在发布入口发现引用 `design/prototype`、测试数据或临时调试二进制。该检查不能证明所有动态路径都无死代码。

| 仅发现包装的命令 | 前端与注册位置 | 必须保留 |
| --- | --- | --- |
| `subscription_set_library` | [`src/ipc/subscriptions.ts:46–48`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/ipc/subscriptions.ts#L46-L48)、`src-tauri/src/command_registry.rs:76` | `src/pixiv/libraryWrites.ts:28` 在用复数的 `subscriptionSetLibraries` |
| `palette_fill_cancel` | [`src/ipc/colors.ts:63–65`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/ipc/colors.ts#L63-L65)、`src-tauri/src/command_registry.rs:114` | `src-tauri/src/lib.rs:186`、`src-tauri/src/updater.rs:146` 的退出和更新停工 |
| `edge_hide` | [`src/ipc/desktop.ts:98–101`](https://github.com/Yukk1No/kinshoko/blob/a1ea761316ddfb65a6af34cd42cb19cd6e0dc4c3/src/ipc/desktop.ts#L98-L101)、`src-tauri/src/command_registry.rs:285` | `src-tauri/src/desktop/mod.rs:377–389`、`src-tauri/src/desktop/tray.rs:49` 的全局快捷键和托盘路径 |

<a id="p6-p3-c"></a>

### P3-C · 打标夹具已修，建议补测试收集检查

此前 `tests/tagging/libraries.rs:421–438` 将最后一个 `Arc<Fixture>` 移入导入回调。`tests/tagging/main.rs:33–38,67–81,137` 的临时目录随夹具释放，后续打标可能看到 `NeedsDownload`。Linux 独立重跑同一用例 5/5 失败，只在测试作用域多保留一份 `f.clone()` 到断言之后，5/5 通过。此处 v1.3.1 就存在。**#1665 已修复。** `a1ea7613` 用 `Arc::clone(&f)` 保留夹具，在未改测试上重跑 `last_page_arriving_inside_a_verification_scan_invalidates_that_scan` 五次全过，未延长等待或放宽断言。建议对独立 Rust 文件在 CI 检查 `cargo metadata --no-deps` 的测试目标、模块引用和实际列出的测试名。

<a id="p6-p3-d"></a>

### P3-D · 详情栏的本地失败要分开处理

- `scripts/inspectorSpecimen.rendered.test.mjs:155–165,259–272` 在 Chromium 131.0.6778.0 下对 v1.3.1 与 `bfa0f26d` 单跑均为 2 过、1 败，报 `rect.null`。给 `1fd1dbe1` 的测量代码临时加记录，24 个面板上触发的是复制色卡图标 `svg mask` 内部的 `rect`。例如 208 px 中文面板右界和 SVG 右边都是 192，遮罩矩形到 195.5，没有横滚。仅在测量选择器排除遮罩内部节点后 3/3 通过。建议测可见图标、文字和横滚，保留外层 SVG 检查。不能据此判断画师看到了越界。
- `scripts/inspectorMulti.rendered.test.mjs:55–74,421–426,455–459` 在本机 Chromium 131 和 156 都遇到串行加载超时，233 项未进入断言。对 `86a5b5cf` 在内存仅将三处时限分别由 180、160、170 调整为 420、400、410 秒，131 用时 215.94 秒，**233/233 通过**。建议记录每页耗时，按宽度和场景分批，区分浏览器启动失败、页面超时和真实越界。两份文件在 [bfa0f26d 前端分片二](https://github.com/Yukk1No/kinshoko/actions/runs/52872097762/job/163680264280) 分别耗时 16.643、93.600 秒，均过。诊断对照不改变原命令失败的记录。

## 复核证据与发布边界

### 跨 PR 的批处理对照

- **永久删除**　#1586 的确认目标接 #1609、#1636。抽出两版 `library/permanent_delete.rs` 的 14 条生产写语句。在 SQLite 3.53.1 开外键，520 张图串成版本链，附 Eagle 来源、对应和区域备注，固定 `Random(132)` 的顺序。逐图同 256 张一批对照，删除 1、255、256、257、513 张。不装投影时 37 张表一致。加 1036、1037、1072、1038、标签计数及二字索引结构后，单列 `provider_change`，其余 52 张表只有 `sqlite_sequence` 在多图时不同。第 257 项主动报错，两边都回到 520 图、零原件清理债务。各组完整性和外键通过。该测试是 SQL 差分，未模拟 Rust 连接的全部临时触发器。
- **日志成本**　513 张时 `provider_change` 从 1,561 行分别增长到旧版 2,838 行和候选 2,966 行。应用 P3-A 的 SQL 条件对照为 2,726 行。核对的是仍存行和删除债务，没有把写日志的次序当作业务结果。
- **启动撤回**　#1575、#1634 的 `library/recovery.rs:220–241,277–292` 使用临时表，包含重复路径、现存图片、删除债务和不存在路径的 1、7、8、32、256 项样本与逐项 `EXISTS` 对照一致。回滚后临时表消失。保留逐项处理移动预留、文件归属和其他在途批次的逻辑。
- **打标和占位图**　#1665 的 `tagging/scheduler.rs:42`、`tagging/scheduler/worker.rs:16–76,310–351` 按 16 张批取，缓存同时核对库实例、模型来源和内外修订。未全部提交会重置边界，尾段空时再从最高序号找。`library/tagging_state.rs:64–86,143–157` 排除回收站和未完成的截图移动，写连接用临时触发器追踪变更。`library/thumbnail/fill.rs:10–38,44–109` 开库后台按序号降序每次查 32 张，按选出的最后一张推进，整批读不到原件也不会卡在第一页。新插入的高序号不在这轮回头追。关闭后中断，下一次开库再补。`library/thumbnail/fill.rs:112–164` 保留旧文件扫尾和清理标记。

<a id="p6-tests"></a>

### 检查记录

| 环境与范围 | 实际结果 |
| --- | --- |
| 合并记录 | 按 GitHub 返回的 `mergeCommit.oid` 与主线逐个对齐。107 个 PR 的 `CI 汇总` 全绿，其中 93 个有前端和 Windows 应用检查，66 个有 Rust 三分片，14 个走文档检查。采用各 PR 最后的检查结果，跳过项不算通过。 |
| [最终审计基线 a1ea7613，运行 52878958609](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609) | **2026-12-31 01:44 UTC 通过**。Ubuntu 前端三分片 [1,951](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131535)、[1,967](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131413)、[2,000](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131419) 项，共 **5,918** 项、592 个文件。Windows Rust 三分片 [1,109](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131305)、[1,135](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131444)、[1,121](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131362) 项，共 **3,365** 项。恢复中断及重试用例 45.666 秒通过。[Windows 应用](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131605) 原生构建、安装包检查、建库、导入、浏览、重开均过，原生图片墙性能测试跳过。**允许失败的还原度实验实际退出 1，见 P2-I。** |
| [主线 bfa0f26d，运行 52872097762](https://github.com/Yukk1No/kinshoko/actions/runs/52872097762) | **成功**。前端三个分片分别过 1,922、1,958、1,981 项，共 5,861 项、590 个文件。Windows Rust 三分片分别过 1,105、1,134、1,120 项，共 3,359 项。Windows 应用构建通过。较早的主线运行多次因后续合入被取消，未计为绿。 |
| [首轮报告基线 86a5b5cf，运行 52874624851](https://github.com/Yukk1No/kinshoko/actions/runs/52874624851) | **2026-12-31 01:11 UTC 全部必需检查通过**。逐份读取作业日志。Ubuntu 前端三分片分别通过 1,922、1,962、1,998 项，合计 **5,882** 项、591 个文件，含[两组详情栏测试](https://github.com/Yukk1No/kinshoko/actions/runs/52874624851/job/163688469739)。Windows Server 2022 Rust 三分片分别通过 [1,105](https://github.com/Yukk1No/kinshoko/actions/runs/52874624851/job/163688469942)、[1,134](https://github.com/Yukk1No/kinshoko/actions/runs/52874624851/job/163688469830)、[1,120](https://github.com/Yukk1No/kinshoko/actions/runs/52874624851/job/163688469947) 项，合计 **3,359** 项。第二片恢复中断与重试用例通过，耗时 19.491 秒。[Windows 应用构建](https://github.com/Yukk1No/kinshoko/actions/runs/52874624851/job/163688470028) 通过。上文独立实验的失败场景没有全部进入默认 CI。 |
| [前端补审 82152d2e，运行 52876879115](https://github.com/Yukk1No/kinshoko/actions/runs/52876879115) | **2026-12-31 01:28 UTC 通过**。Ubuntu 前端三分片 [1,943](https://github.com/Yukk1No/kinshoko/actions/runs/52876879115/job/163695987450)、[1,962](https://github.com/Yukk1No/kinshoko/actions/runs/52876879115/job/163695987515)、[2,000](https://github.com/Yukk1No/kinshoko/actions/runs/52876879115/job/163695987466) 项，合计 **5,905** 项、592 个文件。Windows Rust 三分片 [1,105](https://github.com/Yukk1No/kinshoko/actions/runs/52876879115/job/163695987459)、[1,134](https://github.com/Yukk1No/kinshoko/actions/runs/52876879115/job/163695987412)、[1,120](https://github.com/Yukk1No/kinshoko/actions/runs/52876879115/job/163695987497) 项，合计 **3,359** 项。恢复中断与重试用例 36.067 秒通过。[Windows 应用构建](https://github.com/Yukk1No/kinshoko/actions/runs/52876879115/job/163695987535) 通过。 |
| **最终基线本地全量** | 在 `a1ea7613` 的干净检出用同一 Chromium 131 启动器执行 `npm run check`，**退出 1**。类型、命令名、Biome 通过。Vitest 592 个文件，589 过、2 败、1 跳过。5,918 项中 5,680 过、1 败、237 跳过。`inspectorMulti` 初始化在 `scripts/layoutHarness.mjs:210` 超过 180 秒，`inspectorSpecimen` 第 270 行仍收到 24 个 `rect.null`。两份测试文件自 `86a5b5cf` 后未变。见 P3-D。本条命令未含 Rust。 |
| 较早本地全量 `npm run check` | `0ca9253f` 系统 Chromium 156，退出 1。类型、命令名和 Biome 通过，Vitest 5,446 过、65 败、284 跳过，含本地页面未产出测量值及超时。`1fd1dbe1` 用 Chromium 131.0.6778.0 重跑，退出 1。前三项通过，Vitest 5,564 过、1 败、237 跳过，另一个套件初始化超时。131 无原生 `--dump-dom`，临时启动器用同一浏览器加载页面、等字体和虚拟时间后取 DOM，CDP 直接启动。未改仓库测试和断言。详情见 P3-D。 |
| 合入后定向复验 | `1b979e39` 的新增和交叉测试通过 439 项。`bfa0f26d` 复跑 `npm run check -- src/Update scripts/release/installer-credentials.test.mjs scripts/agent-doc-paths.test.mjs scripts/runtime-baseline.test.mjs src/ui/l1-primitives.styles.test.ts`，87 项通过。`86a5b5cf` 追加 i18n、弹窗守卫、墙位置与视口、文字扫描、脚本 CLI、更新通道及文档路径，`npm run check -- src/i18n/ src/ui/popupWizard.guard.test.ts src/wall/Wall.workspace-anchor.test.tsx src/wall/core/MasonryWall.viewport.test.tsx scripts/check-hardcoded-text.test.mjs scripts/script-cli.test.mjs src/Update.channel-switch.test.tsx scripts/agent-doc-paths.test.mjs --maxWorkers=2 --testTimeout=90000` 227 过。`node --test tools/pin-frame-check/scripts/edge-frames.test.mjs` 四项过。后两版 `npm run vite:build` 通过，各扫描 22 份 JS。保留 Vite 原生配置加载提示及大于 500 kB 的分块警告。 |
| Linux Rust 1.100.1 | `c4b4cb0b` 的 `cargo test --locked -p kinshoko-core --no-fail-fast` 退出 101。主测试汇总 2,588 过、48 败、22 忽略。40 项涉及不支持的 Windows 凭据存储，7 项依赖 `tasklist`，另 1 项见 P3-C。定位见 `crates/kinshoko-dpapi/src/lib.rs:121–136`、`tests/tagger_process.rs:384–388`。`188255a0` 定向 core 730 过、2 忽略，另跑 pin-shell 62 过、tagger 11 过。后者借用临时目录内核对过发行包摘要的 ONNX Runtime 1.31.0 Linux 动态库，未更改工程依赖。 |
| 合入后的 core | `1b979e39` 覆盖查找、视觉、订阅、还原、图库维护等 188 过、3 忽略。`3bd71550` 到 `82152d2e` 的 core 一致。`cargo test --locked --offline --no-fail-fast -p kinshoko-core` 选 `backup_content_restore`、`sqlite_materialized_fts` 及 #1639、#1648、#1649、#1650 四个独立目标，29 过、2 忽略。再选 `--lib --test integration` 过滤备份、恢复、分享、AI、缩略图、订阅及图库维护，148 过、1 忽略。单独确认两次命令退出码均为 0。数字不含父测试拉起的子进程，不跨版本相加。 |
| `a1ea7613` 的 core | 同上命令。`--lib -- tagging_state tagging::scheduler::worker::tests thumbnail::fill store::tests` 26 过，`--test tagging_commit` 11 过、1 忽略，`--test integration -- library_maintenance legacy_name_migration tagging::libraries placeholder` 46 过，`--test backup_content_restore --test sqlite_materialized_fts` 8 过、1 忽略，共 91 过、2 忽略。另见 P3-C 的五次复跑。 |

补审 #1643、#1667、#1671、#1674 的定向检查从 `git diff --name-only 86a5b5cf..82152d2e` 中选出全部 13 份测试，另加 `src/wall/Wall.workspace-anchor.test.tsx`、`src/App.organize.test.tsx` 和 `src/wall/Wall.contextmenu.test.tsx`，用 `npm run check -- <文件列表> --maxWorkers=2 --testTimeout=90000` 跑过 226 项，前端生产构建和 22 份 JS 的隔离检查均复跑通过。#1671 的 `src/pixiv/compass/searchHistory.ts:55–67,85–90` 向 `src/pixiv/compass/CompassSearch.tsx:83–91` 返回清空是否实际发生，#1674 的 `src/ipc/stateEvents.ts:73–81,92–124` 同时接住退订时抛错与拒绝。#1667 的 `src/viewer/stagePointer.ts:42–51,70–85`、`src/viewer/useViewerGeometry.ts:14–20,61–66` 将拖动增量叠在最新缩放位置上，其他指针取消不会打断当前拖动。

**最新主线前端**　`a1ea7613` 取 #1677 全部九份测试，以及上述补审中的十五份（同一 `src/ipc/stateEvents.test.ts` 只算一次），同样参数运行 `npm run check -- <文件列表> --maxWorkers=2 --testTimeout=90000`，347 项通过。`npm run vite:build` 通过，22 份 JS 的九个 V1.4 标识均未命中，侧键命中数仍为 3 和 2。`src/ipc/stateEvents.ts:147–163,198–209` 在挂载失败时立即使旧代失效，交付前再核对订阅。`src/settings/InterfaceLanguageSetting.tsx:14–19,34–50` 经 `src/shell/settingsSubmitter.ts:83–125` 串行写语言，合并排队中的同键项。`src/keymap/KeymapRegistry.ts:194–200` 核对原始编辑目标，`src/keymap/overlay.ts:8–23` 排除提示和已隐藏的浮层。`src/ui/DialogShell.tsx:34–42` 与 `src/ui/Toast.tsx:178–185` 保护输入法期间的 Esc。

**修法联合对照**　在 `82152d2e` 的 13 份测试里用 Vitest 转换钩子加入 30 项临时探针，先保留产品代码原样，实得 **252 过、11 败**。11 项均为新增断言，跨页收藏 6 项、勾选目标 4 项、桌面撤销 1 项。仅在内存里改三处行为，分别是共享收藏的读取顺序（P1-H）、取消勾选后将焦点交给剩余可见项（P1-C）、桌面撤销失败先比较当前提示（P2-H）。相同用例全部通过，**263/263**。用 `a1ea7613` 重跑同一对照，含两项新增常规测试。原代码 **254 过、11 败**，失败项相同。临时改法 **265/265**。删除、钉图、复制均改为对剩余项生效，早先的失败没有撤掉新提示，第二次撤销仍发非公开参数。用于验证改法，不计入未改代码的通过数。

复现用的合成库、内存测试、探针和编译输出均在隔离目录。就地核对可先跑上表中的已注册目标，独立实验需另行收集。主线 CI 成功和本地失败同时保留。此次文档 PR 自身不包含任何修复。

**Windows 证据边界**　`.github/workflows/ci-app.yml:46–68` 的 [a1ea7613 作业](https://github.com/Yukk1No/kinshoko/actions/runs/52878958609/job/163703131605) 构建的是 `Kinshoko_1.3.1_x64-setup.exe`，42.10 MiB。安装、更新保留凭据和卸载清理检查通过。`e2e/smoke.mjs:253,297–322,369–384` 导入三张、列出不支持项、重开核对库 ID 和墙的顺序、200% 缩放下打开诊断和切图均过。测试结束进程后再开，未验正常托盘退出。安装包及冒烟报告归档下载在审计机返回 403，以上取自作业日志与产物元数据，没有自行解包或在真机安装该包。V1.4 隔离检查中的生产 JS 来自同一提交的本地构建。

### 发布与回退

1. 优先按 P1 清单逐项修复，单独提交回归用例。#1572 的发布范围和 P1-D 的兼容决策需记录。先在独立副本覆盖 v16、v24、v32 和订阅 v11 往返。比对原件、回收站、名称、来源事实、序号和登记。迁移中断后再启动两次，保留升级副本和未完成日志。
2. 在实际发布提交上重跑 `npm run check`、`npm run check -- --rust`、`cargo nextest run --workspace --exclude pin-render --locked` 和 Windows 恢复矩阵。`docs/validation/release-checklist.md:27–38,40–42` 中版本 PR、标签和安装产物、静默安装与 DirectML、签名和更新元数据、渠道及升级检查仍由发布流程执行。另测 WebView2 131、Windows Ink、真机钉图和旧数据目录。未打标签，未发布，未代签真机检查。
3. 回退前先退出并保全完整数据目录及数据库旁文件。可重建索引与业务记录分开处置。恢复设置与统一标签目录须配对。v1.3.1 通过的图库往返结果不能外推到设备订阅库。文档 PR 可单独撤销，不影响应用、库或安装器。

<a id="p6-matrix"></a>

## 合并覆盖矩阵

按 PR 号排列，提交列是主线合并提交。用 `git log v1.3.1..origin/main` 取全量，`git log --first-parent --reverse --format='%h %s' v1.3.1..origin/main` 归属到 PR。区间 109 个合并提交，多出的 `e12a2145` 和 `7c26ae0f` 分别是 #1571、#1643 内部同步主线。逐项按 `git diff M^1 M` 统计路径和检查实际结果，再以区间末态核对共享调用。文件列是相对第一父提交的路径数，同一路径可出现多次。编号空档没有计入。表中“文档”和“测试”描述贡献范围，不能据此认为其中的发现都已修复。

| PR | 提交 | 文件 | 范围 | 合入后的核对结果 |
| ---: | --- | ---: | --- | --- |
| #1571 | `77e875cf` | 26 | [画师卡](https://github.com/Yukk1No/kinshoko/pull/1571) | 头像与作品位置保留，操作移入身份区。design/prototype/pixiv-artists 只在测试中引用。 |
| #1572 | `407e569f` | 16 | [历史导航](https://github.com/Yukk1No/kinshoko/pull/1572) | 主窗、图库、订阅、查看器共用一份窗口历史。与 #1613 的文件夹键盘事件有优先级关系，见范围决定。 |
| #1573 | `9cba6ef5` | 47 | [补色进度](https://github.com/Yukk1No/kinshoko/pull/1573) | 工作区主动补色和右下角共用状态。完成但部分失败后的去重有误，见 P2-A。 |
| #1574 | `cf4de432` | 13 | [墙与参考组](https://github.com/Yukk1No/kinshoko/pull/1574) | 只给 appendPage 生成的连续前缀复用布局，跳过中间渲染时改走全量。已收页交由 #1616 继续维护。 |
| #1575 | `798abc59` | 4 | [开库清理](https://github.com/Yukk1No/kinshoko/pull/1575) | 路径批查限定撤回阶段，原件归属和移动预留仍逐项确认。与 #1609 共用缩略图清理。 |
| #1576 | `697c7a57` | 13 | [检索缓存](https://github.com/Yukk1No/kinshoko/pull/1576) | 专用读连接的 data_version 改变即清两个槽。安全视角由工作区投影处理，不能直接展示缓存 ID。 |
| #1577 | `c110f1bf` | 18 | [导入取色](https://github.com/Yukk1No/kinshoko/pull/1577) | 准备阶段复用解码结果，接收时核对色表和登记，和 #1581、#1603 的不同导入入口一起审。还原度见 P2-I。 |
| #1578 | `161f570b` | 14 | [色卡计算](https://github.com/Yukk1No/kinshoko/pull/1578) | 清点、补色和提取共用内容键，未命中保留 pending，未发现因重构更换用户库格式。 |
| #1579 | `96bd742f` | 23 | [双查看器、封面](https://github.com/Yukk1No/kinshoko/pull/1579) | 订阅按预览地址共享探测，参考组按视窗订阅。取消后重试的排队问题已由 #1659 修复。 |
| #1580 | `7308c223` | 9 | [智能夹](https://github.com/Yukk1No/kinshoko/pull/1580) | 加载和计数共用已解码条件，失效引用和空正析取仍需保留，不能扩大为全库。 |
| #1581 | `bf0ab850` | 9 | [分享与包读取](https://github.com/Yukk1No/kinshoko/pull/1581) | 新库批量导入走临时目录，普通包与订阅原件另有入口。取消与并发目标见暂存检查。 |
| #1582 | `1d6a4a22` | 7 | [备份](https://github.com/Yukk1No/kinshoko/pull/1582) | 目录与包共用快照，区分离线处理。只复用成功的原件校验，清单发布后才轮换旧快照。包在改名前中断的残留已复现，见 P2-E。 |
| #1583 | `7e40b78a` | 13 | [原生钉图](https://github.com/Yukk1No/kinshoko/pull/1583) | 全量发布可清掉消失的 ID，差量发布携带移除，回执按代次匹配。窗口设备行为仍需实机。 |
| #1584 | `012057a5` | 12 | [标签词表](https://github.com/Yukk1No/kinshoko/pull/1584) | 快照复用图集页位置和名称投影。与 #1612 的读取共同保留原始和统一标签身份。 |
| #1585 | `255249f0` | 14 | [设置与选区](https://github.com/Yukk1No/kinshoko/pull/1585) | 多选详情按视角和选择键重读。与 #1616 同改镜像 hook，单键读取和多键订阅分开。 |
| #1586 | `b06e1eba` | 11 | [恢复与永删](https://github.com/Yukk1No/kinshoko/pull/1586) | 单库与跨库共用确认组件，预览按修订失效，失败回填、过期重预览，后端见 #1609。 |
| #1587 | `2f06e10f` | 6 | [常用标签、颜色计数](https://github.com/Yukk1No/kinshoko/pull/1587) | 位置和颜色预筛复用，计数与排名共用颜色池。缺色卡不进评分，放大 P2-A 的影响。 |
| #1588 | `ef1b25e6` | 8 | [换址与设置](https://github.com/Yukk1No/kinshoko/pull/1588) | 登记版本、地点和库 ID 都要匹配，升级另有副本。设置导出没有顺带包含 #1590 的独立文件。 |
| #1589 | `9194f4d0` | 9 | [智能夹界面](https://github.com/Yukk1No/kinshoko/pull/1589) | 查找树、视角和键合为快照。原 PR 明示部分交付，未覆盖的候选与编辑面板不能据此宣称已重构。 |
| #1590 | `b617f084` | 10 | [BYOK 基础](https://github.com/Yukk1No/kinshoko/pull/1590) | 密钥库、提供方、传输均需显式构造，无应用调用。未发现默认账号接入。 |
| #1591 | `a00e0177` | 8 | [颜色交互](https://github.com/Yukk1No/kinshoko/pull/1591) | 区分只改变焦点和改变查询，位置键供 #1573 使用。位置相同不能推出缺图集合相同。 |
| #1592 | `20aa59c6` | 7 | [分享规则与分页](https://github.com/Yukk1No/kinshoko/pull/1592) | 分享依赖遍历保留循环处理，Eagle 损失报告按规则位置，工作区分页受游标与页长约束。 |
| #1593 | `08f0d8e9` | 8 | [导入、参考组与订阅](https://github.com/Yukk1No/kinshoko/pull/1593) | 遍历入口共用收集器，参考组按视角解析，订阅读图仍需许可。与 #1602 的共享请求分层。 |
| #1594 | `1f4c73dd` | 8 | [布局及交接](https://github.com/Yukk1No/kinshoko/pull/1594) | 布局增量需前缀证明，旧层受重置键和超时约束，查看器交接与退出特效分属不同生命周期。 |
| #1595 | `ef74b418` | 15 | [订阅与换桌](https://github.com/Yukk1No/kinshoko/pull/1595) | 画师目录共用身份卡。桌面成功提示只在新 token、屏幕尺寸、目标与还原位置一致时复用。 |
| #1596 | `317ff3e0` | 4 | [壳层命令](https://github.com/Yukk1No/kinshoko/pull/1596) | 换桌、历史和图片读取共用阻塞执行，来源写入保留视角与提交检查。没有新增 AI 命令。 |
| #1597 | `3705688f` | 5 | [意图与重排](https://github.com/Yukk1No/kinshoko/pull/1597) | 未解决条件不生成可执行输入，候选重排在 AI 模块内部，和 #1622 的方向字段一并复核。 |
| #1598 | `83eca401` | 5 | [视觉算法](https://github.com/Yukk1No/kinshoko/pull/1598) | 原图与相似检索从显式样本计算。库根模块导出保留了此前 #1590 的 ai。 |
| #1599 | `3d367fc1` | 7 | [退出与截图](https://github.com/Yukk1No/kinshoko/pull/1599) | 退出卡清理与日期分组拆开。此 PR 未做的镜像工作实际位于 src/ipc，后由 #1616 改动。 |
| #1600 | `581b80e0` | 3 | [弹窗、通知与翻页](https://github.com/Yukk1No/kinshoko/pull/1600) | 重读、追加共用查询代次，过期游标重新浏览。危险确认仍走 AlertDialog。 |
| #1601 | `959c82f4` | 4 | [Pixiv 标签](https://github.com/Yukk1No/kinshoko/pull/1601) | 批查收录与重收名称，旧库钩子按来源、命名空间和既有外部对应处理。见迁移实测。 |
| #1602 | `0fe0ba34` | 5 | [Pixiv 图片](https://github.com/Yukk1No/kinshoko/pull/1602) | 同请求复用读图结果。此层不掌管 JS 预览调度，未派发请求的问题由 #1659 修复。 |
| #1603 | `33db6db1` | 10 | [导入提交](https://github.com/Yukk1No/kinshoko/pull/1603) | 批量查重后仍有发布锁、意图及单项失败处理。取消、同源并发和中断重试有针对性用例。 |
| #1604 | `5eff0b10` | 9 | [快照与多选](https://github.com/Yukk1No/kinshoko/pull/1604) | 在线命中逐一对比登记、读句柄、范围与修订，离线分支仍查库存版本。选择概览按库投影。 |
| #1605 | `097a538f` | 5 | [文件夹与归位](https://github.com/Yukk1No/kinshoko/pull/1605) | 侧栏和目录复用文件夹树，批量归位与人工归属决定分开。导航依赖的文件夹 ID 仍可校验。 |
| #1606 | `5969137b` | 4 | [视觉缓存](https://github.com/Yukk1No/kinshoko/pull/1606) | 独立 SQLite 缓存，仅显式打开与建索引。与图库 DB、缩略图 pack 的清理路径分离。 |
| #1607 | `7c41a9ef` | 17 | [错误与 IPC](https://github.com/Yukk1No/kinshoko/pull/1607) | 纯透传调用移到生成命令，包、备份失败仍经错误投影。命令名检查和绑定差分均已核对。 |
| #1608 | `be7ebd44` | 16 | [Eagle 与 Pixiv](https://github.com/Yukk1No/kinshoko/pull/1608) | Eagle 原始字段解析复用到旧标签升级。账号、收藏、排行仍走订阅路径，不依赖 BYOK。 |
| #1609 | `ccd9d73c` | 9 | [编辑和永久删除](https://github.com/Yukk1No/kinshoko/pull/1609) | 分块预检、事务、删除债务与原件清理分开。业务表差分一致，版本链有额外触发器写入，见 P3-A。 |
| #1610 | `6e989d52` | 8 | [图库读取](https://github.com/Yukk1No/kinshoko/pull/1610) | 单行查询将缺失或被过滤的行投影到 UnknownImage。store.rs 新辅助函数未改迁移注册。 |
| #1611 | `2667b43a` | 3 | [AI 会话](https://github.com/Yukk1No/kinshoko/pull/1611) | 草案、执行和重排显式调用，工作区会话没有自动创建搜索会话。#1622 改变其内部方向判定。 |
| #1612 | `dd4442e3` | 15 | [提供方与目录](https://github.com/Yukk1No/kinshoko/pull/1612) | 与 #1576 交叉的 provider.rs 保留双槽失效。目录刷新、标签读取和智能夹计数仍检查快照。 |
| #1613 | `6fd7590e` | 12 | [文件夹、搜索与查看器](https://github.com/Yukk1No/kinshoko/pull/1613) | 文件夹先处理移动键。查看器按 ID 校验下标，删除后等待补页，未直接信任旧下标。 |
| #1614 | `0db91f64` | 9 | [打标与 pin-shell](https://github.com/Yukk1No/kinshoko/pull/1614) | 非方形输入重填黑边，方形覆盖整块。Windows 目标仍启用 DirectML，非 Windows 条件例外见清理检查。 |
| #1615 | `62759095` | 5 | [方向与离线解析](https://github.com/Yukk1No/kinshoko/pull/1615) | 新增显式调用接口，旧查询结构未添加方向字段。#1622 已在 AI 内部使用它。 |
| #1616 | `b926ddb2` | 4 | [镜像与已收页](https://github.com/Yukk1No/kinshoko/pull/1616) | 订阅增删按键差量处理，快照按引用复用。已收页按脏 ID 重投影，世代过期的返回值没有覆盖新读。 |
| #1617 | `ea255693` | 4 | [错误、事件与订阅移图](https://github.com/Yukk1No/kinshoko/pull/1617) | 事件保留首见 ID 顺序和最新修订，移图按位置复用结果。PR 名称含 migrations，未改迁移 SQL。 |
| #1618 | `1b7d7122` | 3 | [跨库视觉查询](https://github.com/Yukk1No/kinshoko/pull/1618) | 显式调用才进入可见性许可、快照和缓存。检查旧库启动路径未调用这两个方法。 |
| #1619 | `ea4dfe90` | 4 | [向导](https://github.com/Yukk1No/kinshoko/pull/1619) | 进度文件独立，构造只拼路径，保存才建目录。当前新建图库引导没有调用该模块。 |
| #1620 | `46df9230` | 12 | [设置与通知](https://github.com/Yukk1No/kinshoko/pull/1620) | 共享锁错误转换、订阅广播与备份托盘处理。#1572 的主窗导航限制仍在。 |
| #1621 | `ccc19a9d` | 9 | [主窗、恢复、诊断](https://github.com/Yukk1No/kinshoko/pull/1621) | 订阅前端就绪仍等加载页退场及开库结束。设备库更早打开，见 P1-D。文件队列沿用宿主和恢复互斥，保留 #1607 的生成命令调用。 |
| #1622 | `c4b4cb0b` | 4 | [方向融合](https://github.com/Yukk1No/kinshoko/pull/1622) | 离线草案和在线意图统一方向，98% 界线取代 AI 原先的严格相等。未接入普通搜索。 |
| #1623 | `0ca9253f` | 22 | [桌面、探针、首屏](https://github.com/Yukk1No/kinshoko/pull/1623) | 截图 refresh 内仍查 alive 和序列，首屏坏图推进计数，提前放行清定时器。性能探针不能替代 Release 计时。 |
| #1624 | `9dfe19bc` | 1 | [界面竞态测试](https://github.com/Yukk1No/kinshoko/pull/1624) | 三次逆序浏览、弹窗焦点、输入法、侧键、通知和菜单都有断言。与 #1572、#1600、#1616 交叉，测试无发布入口。 |
| #1625 | `17c4385b` | 5 | [壳层桥接](https://github.com/Yukk1No/kinshoko/pull/1625) | 二次启动按发起目录解析相对路径。分享操作取消表按实例移除，仍需处理发布和登记之间的取消，见 P2-D。 |
| #1626 | `98465159` | 8 | [色卡与 CICP](https://github.com/Yukk1No/kinshoko/pull/1626) | 损坏描述按位置读取四段，保持 48 字节和版本不变。单目标只取最高合格分，#1587 的多目标与预筛另有路径。 |
| #1627 | `642b110b` | 7 | [标签与打标](https://github.com/Yukk1No/kinshoko/pull/1627) | 词表改名和关系的事务内可见性、同域歧义、同模型迟到失败分别处理。配合 #1584 的名称投影与 #1612 的状态写入复核。 |
| #1628 | `701c15ee` | 10 | [打标与钉图](https://github.com/Yukk1No/kinshoko/pull/1628) | 显存看守、断管写与捕获清理收紧。核对 #1583、#1614 的平台边界，原生设备与失焦仍需 Windows。 |
| #1629 | `194675a8` | 8 | [Pixiv 账号和浏览](https://github.com/Yukk1No/kinshoko/pull/1629) | 账号、授权、传输与图像处理交汇。取消后迟到响应的收录错误由 #1656 修复。 |
| #1630 | `5fd72ae0` | 10 | [目录和筛选](https://github.com/Yukk1No/kinshoko/pull/1630) | 损坏目录循环已保护子树筛选与删除。批量移动另有递归，见 P1-F。方向接口仍隔离。 |
| #1631 | `5d1b74ff` | 1 | [V1.4 接线说明](https://github.com/Yukk1No/kinshoko/pull/1631) | 文档无运行时入口，和 #1622 的实际阈值、解析器及可选方向字段不一致，见 P2-B。 |
| #1632 | `01600e84` | 1 | [十万图性能复核](https://github.com/Yukk1No/kinshoko/pull/1632) | 只增加分析，局部查询与前缀复制数据不替代实际开库和升级计时。 |
| #1633 | `0370c72d` | 2 | [后续派工说明](https://github.com/Yukk1No/kinshoko/pull/1633) | 清单和队列 JSON 只在 docs，不能作为修复已运行的证据。 |
| #1634 | `aa7384a0` | 6 | [备份、恢复和分享](https://github.com/Yukk1No/kinshoko/pull/1634) | 分批复制仍锁定一个读快照。恢复仅同步对账，分享校验原件路径，未解决导入失败时的暂存锁。 |
| #1635 | `caa48534` | 1 | [Pixiv 故障测试](https://github.com/Yukk1No/kinshoko/pull/1635) | 独立文件默认不收集。限流、迟到失败和退订在两代代码中都能重现，#1656 之后已通过。 |
| #1636 | `f45dd9ac` | 11 | [编辑、删除与缩略图](https://github.com/Yukk1No/kinshoko/pull/1636) | 保护重收和失败重试。清原件与记缩略图待办之间中断，重开两次缓存仍在，见 P2-E。 |
| #1637 | `6b27f23f` | 10 | [搜索、选色与标签](https://github.com/Yukk1No/kinshoko/pull/1637) | 色尺跨界副本不进 Tab 顺序，输入法与重复删除守卫独立于墙。分组按首次命中查，未改补色重试键。 |
| #1638 | `01da9151` | 1 | [前端渲染与内存复核](https://github.com/Yukk1No/kinshoko/pull/1638) | 只增加分析。核对 App、双墙与查看器入口，未引入新的常驻监听器。 |
| #1639 | `d8e8312b` | 2 | [备份故障矩阵](https://github.com/Yukk1No/kinshoko/pull/1639) | 独立目标已注册。取消、重试、指定历史日期、分阶段发布等 12 例通过。另有 1 个忽略项，不计为覆盖。 |
| #1640 | `f088d0fc` | 1 | [安装、更新审计](https://github.com/Yukk1No/kinshoko/pull/1640) | 只增加分析。下载归属已在两代代码各复现一次，另核对钉图交接和安装器临时文件。 |
| #1641 | `48202e9b` | 11 | [多选、截图和视觉缓存](https://github.com/Yukk1No/kinshoko/pull/1641) | 过期快照重查，索引异常保全截图、成功提交才删孤儿。视觉查询与索引器共用目录所有权，仍无 UI 入口。 |
| #1642 | `17beb332` | 9 | [导入、Eagle 和撤销](https://github.com/Yukk1No/kinshoko/pull/1642) | 区分已有、删除记忆和缺失内容。取消只收已提交前缀。撤回时仍可能创建分享清理不识别的锁，见 P2-D。 |
| #1643 | `012d8022` | 10 | [Pixiv 收藏与画师键盘](https://github.com/Yukk1No/kinshoko/pull/1643) | 同账号待写集合挡住重复写，输入法、重复按键已有保护。和 #1659 叠加仍有列表可见性乱序，见 P1-H。 |
| #1644 | `eb2033af` | 1 | [日志审计](https://github.com/Yukk1No/kinshoko/pull/1644) | 只有文档，核对恢复失败和警告记录的处理位置。日志线索不能替代恢复后读库。 |
| #1645 | `5f0fc84e` | 1 | [死代码审计](https://github.com/Yukk1No/kinshoko/pull/1645) | 只有文档，独立复查导出、摇树后命令和平台例外，见 P3-B。 |
| #1646 | `3636dad2` | 1 | [视觉精度实验](https://github.com/Yukk1No/kinshoko/pull/1646) | 没有默认测试目标。额外编译离线实验，保留误匹配及亮度排序问题作为接线前检查。 |
| #1647 | `a0aab16c` | 1 | [异常媒体审计](https://github.com/Yukk1No/kinshoko/pull/1647) | 只有文档。异常输入涉及取色、缩略图和方向，不能据此认定运行时代码已改。 |
| #1648 | `890a1e92` | 2 | [并发和中断](https://github.com/Yukk1No/kinshoko/pull/1648) | 独立目标已注册。提交后崩溃的恢复幂等性和多线程访问两例通过，未连接真实账号。 |
| #1649 | `5690adaf` | 2 | [筛选和颜色随机测试](https://github.com/Yukk1No/kinshoko/pull/1649) | 独立目标已注册。六例覆盖方向与复合条件、旧查询、草案、色卡校验、打分和分页次序。 |
| #1650 | `4b1eefde` | 2 | [双库性能测试](https://github.com/Yukk1No/kinshoko/pull/1650) | 独立目标已注册，七条热路径合在一个用例内。运行通过，不能据此排除首次开库的成本。 |
| #1651 | `74d2bb9b` | 1 | [恢复审计](https://github.com/Yukk1No/kinshoko/pull/1651) | 只有文档，逐个重读五份 Windows 作业记录，核对恢复和撤回路径，见已修复项。 |
| #1652 | `a5420203` | 13 | [查看器与虚拟墙](https://github.com/Yukk1No/kinshoko/pull/1652) | 避免关闭时展开全页。失载目标可重试聚焦，预取失败可重试。未改变取消勾选后焦点应归谁。还原度见 P2-I。 |
| #1653 | `0e6390b1` | 1 | [IPC 契约审计](https://github.com/Yukk1No/kinshoko/pull/1653) | 只有文档，命令注册和实际可达性分开验证。分享发布和登记跨异步边界。 |
| #1654 | `188255a0` | 1 | [艺术家工作流审计](https://github.com/Yukk1No/kinshoko/pull/1654) | 只有文档，重放取消勾选后按快捷键的目标，见 P1-C。 |
| #1655 | `1fd1dbe1` | 1 | [磁盘与缓存审计](https://github.com/Yukk1No/kinshoko/pull/1655) | 只有文档，重放分享失败时的残留并追踪清理标记。 |
| #1656 | `8922da0f` | 4 | [Pixiv 退避与取消](https://github.com/Yukk1No/kinshoko/pull/1656) | 下载后复核账号、取消与订阅。#1635 原有三条忽略项单跑已经通过，测试文件的注册问题仍在。 |
| #1657 | `9ad35b75` | 1 | [升级与残缺库审计](https://github.com/Yukk1No/kinshoko/pull/1657) | 只有文档。对普通旧库、手工残缺数据库、跨卷迁移分别复现，见 P1-A、E 和残缺库表。 |
| #1658 | `bfa0f26d` | 1 | [时序与测试审计](https://github.com/Yukk1No/kinshoko/pull/1658) | 只有文档。重点复核恢复错误断言和 Windows 共享冲突，不把所有本地超时归给产品。 |
| #1659 | `ff766b5d` | 11 | [Pixiv 流、收藏和探测](https://github.com/Yukk1No/kinshoko/pull/1659) | 追加账本按页串接、消费结束清读序号。跨入口晚读见 P1-H。取消预览后立即重开已复测，旧探测不再占完六个槽。 |
| #1660 | `a925b25c` | 20 | [键盘与单选](https://github.com/Yukk1No/kinshoko/pull/1660) | 输入法和重复按键受限，单选快速路径和完整列表计数接入。勾掉 A 后误操作 A 仍见 P1-C。 |
| #1661 | `a73b42c1` | 2 | [警告记录](https://github.com/Yukk1No/kinshoko/pull/1661) | 取错误字段、原型检查和转字符串异常时返回固定退路。诊断失败不应阻止原任务恢复。 |
| #1662 | `b51e41d4` | 31 | [Windows 更新、自启](https://github.com/Yukk1No/kinshoko/pull/1662) | 修复通道切换进度、关窗备份和安装暂存。对照锁定的依赖和有效安装模式，待真机交接验证。 |
| #1663 | `dddbcdcf` | 8 | [二字查找与分组](https://github.com/Yukk1No/kinshoko/pull/1663) | 写库同步建立二字索引，候选再精确复核。条件到标签的索引按对象缓存首项，和 #1637 的首次匹配规则一致。 |
| #1664 | `4ef4ff5f` | 6 | [订阅缓存与移图](https://github.com/Yukk1No/kinshoko/pull/1664) | 缓存跨版本可回读。覆盖索引通过第 12 步写入订阅账本，回退故障见 P1-D。 |
| #1665 | `d69ecc4f` | 8 | [打标与占位图](https://github.com/Yukk1No/kinshoko/pull/1665) | 按序号分批，写开时建打标失败索引。见 P1-G。修正夹具生命周期，见 P3-C。 |
| #1666 | `1b979e39` | 14 | [恢复、分享和拖动](https://github.com/Yukk1No/kinshoko/pull/1666) | 同步锁挡重复提交、旧取消失败不覆盖新任务。壳层改名后的取消与清理顺序未变。 |
| #1667 | `3f7026bd` | 12 | [双墙与查看器](https://github.com/Yukk1No/kinshoko/pull/1667) | 空墙预取、切墙保存、惯性与卸载后焦点已复验。拖动按指针增量更新最新偏移，原图重试成功清除同源错误。P1-C 仍在。 |
| #1668 | `213bb80d` | 6 | [界面文字](https://github.com/Yukk1No/kinshoko/pull/1668) | 中英文表述及 Windows 迁移提示变化。旧盘不可用时无法保证重启就能移回，见 P1-E。 |
| #1669 | `510b6197` | 1 | [基础样式](https://github.com/Yukk1No/kinshoko/pull/1669) | 删除被覆盖的行高，将背景和文字颜色移到后一条 body。最终 13px 字号和 20px 行高未变。 |
| #1670 | `87d68288` | 6 | [脚本与探针](https://github.com/Yukk1No/kinshoko/pull/1670) | 检查目录和差分路径，收拢性能脚本的临时目录清理。钉图探针区分取帧错误和未显示，四例通过，不进入生产入口。 |
| #1671 | `cb79e6fe` | 3 | [最近搜索](https://github.com/Yukk1No/kinshoko/pull/1671) | 清空失败返回空数组，调用方不再给成功提示。指针与 Delete 路径均有失败、重试及撤销测试。 |
| #1672 | `5db8ce2b` | 2 | [进度百分比](https://github.com/Yukk1No/kinshoko/pull/1672) | 无效或非正总量返回 0，未完成上限 99。大文件、最大安全整数都受测。实际进度条仍用 percentOf。 |
| #1673 | `3bd71550` | 10 | [AI 解析与会话](https://github.com/Yukk1No/kinshoko/pull/1673) | 多语言切分、偏好去重、取消和分块读取均在 core。未接入壳层，方向缺少原句的情况仍能复现。 |
| #1674 | `82152d2e` | 2 | [监听清理](https://github.com/Yukk1No/kinshoko/pull/1674) | 异步退订拒绝和同步异常都不会打断后续清理。先停交付，再释放每条监听。没有改变镜像话题或重试上限。 |
| #1675 | `3f3d3360` | 2 | [滚动位置](https://github.com/Yukk1No/kinshoko/pull/1675) | 非对象、缺字段与非法偏移不再引发追页，已用坏记录复验。有效但不可见的 ID 单列 P2-F。 |
| #1676 | `86a5b5cf` | 1 | [Windows 工作流审计](https://github.com/Yukk1No/kinshoko/pull/1676) | 只有文档。撤销失败乱序已复现。输入法问题经 #1643 修正，导入的目录遍历仍会漏报，见 P2-H。 |
| #1677 | `a1ea7613` | 18 | [启动、快捷键与退订](https://github.com/Yukk1No/kinshoko/pull/1677) | 首屏进度不倒退。退订和重试共用代次检查，语言写入按序提交。输入法确认期间不误关弹窗或提示。 |
