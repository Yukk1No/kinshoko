# P4 · 十万张图的剩余性能瓶颈

审计基线为 `origin/main@c4b4cb0b27ad2cf9302c26cc109f110b93df9025`（#1622）。以合入后的代码为准，未把任务描述中的 52 个 PR 当作 52 个独立实验。本文只做诊断和拆单。下文 L、W、C、F、T 分别代指 `crates/kinshoko-core/src/library/`、`crates/kinshoko-core/src/workspace/`、`crates/kinshoko-core/src/`、`src/`、`src-tauri/src/`。行号均指此提交。

**先做短词查找、打标尾段和深墙翻页。** 前两处即使执行计划出现 SEARCH，也可能走完十万条记录。深墙的主要风险在追加时复制前缀和重建查看序列。单纯滚动已经按列二分，标签候选也有独立索引。订阅缓存超限有最大的单次停顿风险，但只影响受限缓存。

## 排序与证据口径

按一次可省时间、是否阻塞交互、重复频率及路径可达性综合排。同一场景优先看等结果实测，再看工作量。没有生产频率数据，名次是工程判断。**A** 为同一合成输入的局部 A/B，**B** 为现状实测及条件对照，**D** 为源码推导。倍数只覆盖指明的阶段。若该阶段占动作时间 20%，即使局部快 100 倍，整次也只有 1/(0.8+0.2/100) ≈ 1.25 倍。没有 Windows Release、真实图片、WebView2 帧追踪或用户库，不报整机提速倍数。

- Linux 云机，Python sqlite3 / SQLite 3.53.1，内存库，`temp_store=MEMORY`，未 ANALYZE，预热一次后五次取中位数，包含 fetchall 和 Python 行构造。Node 24.22.3 以 stripTypeScriptTypes 装入仓库纯函数，预热一次后七次中位数，KBP 为 21 次。部分轮次与仓库检查共享 CPU，微秒级仅判数量级。以下时间单位均为 ms。
- N=100,000 张单库全部在库，seq 1…N，id 和 SHA 为序号补零至 32/64 位十六进制。每图一条 pixiv:1 来源、一个文件夹（seq % 1000），标签样本同分布。顺序键利于局部性。详情页数、标签组成员数、订阅缓存条数、可见树节点数均单独给定，不能从图数直接推出。
- 进入墙面时 W/browse/page.rs:52–59 取快照及匹配，W/browse/matches.rs:118–130、320–333 命中复用，否则建序；W/browse/page.rs:113–141 切窗，180–212 在库分组读占位，79–92 复核后才缓存。F/wall/wallShared.ts:33 默认 500，F/wall/useWallPages.ts:279–306 深滚可能连取 2×1000。T/library/workspace.rs:205–227 支持两种响应，F/ipc/workspace.ts:81–83 主动要 packed。不能把一次翻页算成 SQL OFFSET 排序或十万卡 JSON。

## Top 15 · 每项可独立发 PR

### 1. 二字查找先缩小候选，再精确复核（B）

L/filter.rs:328–379、L/provider_text.rs:7,92–111。短于三个字符或含 NUL 绕过 trigram。全库首查扫全部在库图片及来源，已有的包含关系细化只保留 ≤512 个结果。两字“夏日”命中 100 张，等价字段用 instr 代替 Rust 折叠函数，18.704 → 0.081（约 231×，仅候选足够窄时）。对照仅为此语料建文件名前两字索引，核对 ID 集相同，不能直接用于任意子串。三字“夏日光”干净 FTS 0.092，十万 dirty 时 101.867；正常 writer 在事务里清理，后者只代表积压压力。

**写集** L/filter.rs、L/provider_text.rs、L/store.rs、新增 L/migrations/短词索引 SQL。先试可丢弃的按库二元组倒排，覆盖全部可查字段，保留原精查、dirty 并集、单字及旧库回退。验收中英混合、跨字段、NUL、删除、只读及写放大，常见高频词走扫描的分界点用实测选。

### 2. 打标取下一批别从最新一张重新找（B）

C/tagging/scheduler.rs:42、C/tagging/scheduler/worker.rs:306–320、L/tagging_state.rs:64–80。每批 16，已完成 seq>100 时原 SQL 45.841，已知安全前沿加 `i.seq<=100` 为 0.011，同样 16 个 ID。约四千倍是已知边界的尾批对照。无新增且按序完成，6250 批可能累计约 3.13 亿次历史探测，模型推理另计。

**写集** C/tagging/scheduler/worker.rs、L/tag_api.rs、L/tagging_state.rs。保存每库每模型的已验证前沿，区分本批完成和外部变化，新增、重试、解除移动占用、换源即重置，空批全域复核。验收不漏旧图且新图仍优先。

### 3. 大组“任一成员”消掉逐词 find（A）

F/search/TagGroupPicker.tsx:62–67 展开全部成员，F/search/SearchBox.tsx:157–171,292–293 在摘要和标签渲染中逐项调用 F/search/termResolution.ts:14–28。5000 个同序唯一标签一次匹配 12,502,500 次比较，真实 resolvedTerm 77.364 → 含建 Map 的 0.836，约 93×。不含 DOM。

**写集** F/search/termResolution.ts、F/search/SearchBox.tsx。按条件对象建首项优先的 tag.id 索引，摘要和正文共享，异类项沿用原匹配。测重复、缺失、否定及树刷新。

### 4. 查看器关闭时也在展开全部已加载卡（B）

F/workspace/LibraryWorkspace.tsx:225–231 无条件调用 F/workspace/useViewerStep.ts:24–37，F/wall/imageSets.ts:31–33 按 loadedCards 引用变化 flatMap。十万普通卡 7.523，一次产生十万个单元素数组及结果槽。按 500 一批累计 1005 万次访问，按 2000 一批约 255 万。连续步进已有 cursor 快路，随机跳转才可能 findIndex。

**写集** F/workspace/useViewerStep.ts、F/wall/imageSets.ts、F/workspace/LibraryWorkspace.tsx。普通卡直接复用原序列，图集用分页前缀页数定位，未打开仅维护总数。测跨页、删除最后一张、等待期间关闭、重排及隐藏页。

### 5. 订阅图片缓存超限时避免循环全排（A）

C/subscription/image_cache.rs:10,89–101 持锁传 Some(cap)，L/thumbnail/media_cache_pack.rs:186–189,252–282 每次删一条到 90%。L/thumbnail/pack_index.rs:13–18 只有 used。十万 entry 实测 SCAN entry + TEMP ORDER BY，连续取删 100 条 835.72 → 2.37，约 353×，不含文件及压实调度。L/thumbnail/derivative.rs:249 本地派生图传 None，不受此淘汰循环影响。

**写集** L/thumbnail/pack_index.rs、L/thumbnail/media_cache_pack.rs、L/thumbnail/pack_tests.rs。改用 (used,key) 覆盖顺序，注意 pack_index.rs:155–175 旧库 cookie 快路需显式升级。测同时间戳、重启旧包、实际删除顺序及触摸写入代价。

### 6. 打标状态失效时分开算失败和待处理（A/B）

C/tagging/scheduler/worker.rs:15–45 有版本缓存。失效后 L/tagging_state.rs:84–105,125–175 两次计数，99,900 done、零失败样本分别 28.867 和 30.923。只加失败部分索引仍为 30.478，改由失败侧驱动并加 `(source,image_id,failure) WHERE status='failed'` 为 0.001（空集特例）。只消去失败扫描，合计上限约 2.1×。

**写集** L/tagging_state.rs、L/store.rs、新增 L/migrations/失败计数索引 SQL。先固定稀疏失败的驱动表，保留 live 过滤和旧库路径，测 0/1/50% 失败、重试和外部写。与第 2 项按函数拆分。

### 7. 冷启动补占位图改为按 seq 流式查缺（A）

L/thumbnail/fill.rs:11–48 先收全 Vec 才每 32 张写，L/store.rs:129–136 已有 SHA 唯一约束。按 SHA 分组再按 MAX(seq) 排序会建临时树。改为按 seq 倒序、关联 NOT EXISTS 匹配 SHA 和管线，全部缺时 112.384 → 67.226（1.67×），只缺最新 100 张时 56.684 → 35.234（1.61×）。全部缺的第一批 LIMIT 32 为 0.021，后续生成图的成本仍在。

**写集** L/thumbnail/fill.rs 及其模块内测试。用上批末 seq 续查，释放读连接后再生成，失败也推进。检查旧管线、关闭库、全命中和并发导入。32 项代替 10 万项待办，最多减少 3125× 在途条数。

### 8. 首次完整库存避免反复识别不变图集（B）

L/provider.rs:426–438,483–502、L/provider/rows.rs:26–62,87–136。完整 read_sets 按来源行序扫描并逐行按图片 ID 回表，十万来源原 SQL 116.673。可能与主读并行，不能把它全加到首屏。现有增量已按 provider_change 缩小范围，目标是进程重启或完整重建。若识别输入只变 1%，且具备可信版本，需重新识别的记录可由十万降至千条。

**写集** L/provider/rows.rs、L/provider.rs、W/snapshot.rs。用已有离线事实里的 set 作为候选，必须核对库身份、来源和名称变化、识别版本及日志连续性。缺证明仍全读。回归订阅优先、URL 次序、恢复旧备份和并发更新。

### 9. 消除深滚时多层前缀复制（B）

F/wall/useWallPages.ts:296–310、F/wall/Wall.tsx:373、F/wall/core/wallPages.ts:11–15,25–28,54–81、F/wall/core/layout.ts:180–191。追加证明已经省去旧项映射，但卡、映射项、ids、input、boxes 和各列仍复制旧槽。98k+2k，单次 appendPage 0.904，复用布局 14.284，全排 62.244，现有复用约 4.36×。后两者是已有路径对比。固定块 B 的单层累计复制约 N²/(2B)，B=2000 时约 245 万个旧槽。

**写集** 先限 F/wall/core/layout.ts、F/wall/core/layout.test.ts。把列和盒按块共享，保留只读随机访问，严禁修改旧渲染的快照。用 50 次连续追加、切列、托盘和锚点对照全排坐标，另外监测 F/wall/core/layout.ts:376 的可见区二分是否回退。

### 10. 目录计数按快照复用（D）

F/state/library.ts:120–139 两个镜像分别失效，W/directories.rs:12–33,40–102 两个入口都能走 directory_sidebar。先读结构再扫所有图、按直接文件夹插 BTreeSet、递归小集合并入大集合。已有小并大。假设 10 万图每图 3 个目录，一次 10 万次可见判断和最多 30 万次直接插入，另加祖先去重。相同快照双入口命中可省第二遍，最多约 2× 该构造段。

**写集** W/directories.rs、W/snapshot.rs。按快照、库、目录修订及安全视角缓存最终计数，保留 reader 和 revision 复核，限制保留版本。测同图跨子树、他库封印、重命名、回收站、离线。

### 11. 深墙占位图按可见范围保留（A/B）

L/thumbnail.rs:184–193 先转 data URL，W/browse/page.rs:180–212 又将 found 中字符串克隆进卡。F/wall/useWallPages.ts:166–201 已复用重载附近的占位，向下翻页仍累积。每千张一来源，合成 512 字节占位时 KBP 655,062 B、解码 2.741；去掉占位 136,062 B、0.592，分别差 4.81× 和 4.63×。去掉是上界，不应牺牲首屏。

**写集** F/wall/useWallPages.ts、F/ipc/workspace.ts、W/browse/page.rs。首屏照旧，远端页只留有界占位缓存，分离“已有”和“无需”语义；先测回滚闪白和重复读取，再决定是否扩展协议。复核状态和封印后才交付。

### 12. 分组面板避免每个按钮遍历所有条件（A）

F/search/TagGroupPicker.tsx:37–54,94–116。5000 个按钮对应一个 5000 项条件，逐项 some 51.803 → 建 Set 加查询 0.513（约 101×，仅成员判断）。真实 UI 还要取否定状态，单纯 Set 不够。每组 isAny 也重建集合。

**写集** F/search/TagGroupPicker.tsx 及同名测试。按 input 建首次命中条件 Map 和各条件去重集，保持重复和否定规则，折起时不创建按钮。用变化前后 aria-pressed 和按钮状态验收。

### 13. 侧栏展开大树只更新变化分支（D）

F/library/SidebarPane.tsx:111–112,330–358,383–430。折叠且关闭动画完成的分支已跳过。展开的节点在父组件执行时逐个 map 并重新创建事件闭包。5000 行展开、悬停状态每秒变 10 次的压力情景为 5 万次行构造/秒，不能等同实际 DOM 更新数。

**写集** F/library/SidebarPane.tsx、F/library/SmartFolderRow.tsx。提取按分支 memo 的子树，传稳定事件和节点局部状态。用 React Profiler 检查未变兄弟行，验收键盘移动、拖入弹开、焦点和折叠动画。

### 14. 大标签组推迟传输与标签格式化（D）

F/state/search.ts:28–31、F/search/TagGroupPicker.tsx:37–40、T/library/workspace.rs:542–558、W/catalog_views.rs:30–40、C/tag_catalog/groups.rs:220–264。镜像启用时返回完整 Vec，命名空间组过滤词表并排序，成员逐个生成 TagLabel。假设 2 万个成员出现次数、每项 JSON 140 B，约 2.67 MiB；首批 200 项约 27 KiB（成员字节 100×）。与第 12 项的按钮计算分开。

**写集** 先只改 F/search/TagGroupPicker.tsx、F/state/search.ts，面板有打开意图才激活完整镜像，保留同视角热数据及错误处理。若首开仍慢，再拆分页命令 PR，涉及 T/library/workspace.rs、T/command_registry.rs、C/tag_catalog/groups.rs、F/ipc/workspace.ts 及生成绑定。测语言切换、安全模式和零计数成员。

### 15. 订阅迁移按库和图片双键查占用（A）

C/subscription/relocate.rs:276,330–331,432 调用 C/subscription/store/moved.rs:12,121–145。每库 899 个 ID 一批。十万单页记录、同库 899 个命中，原表只按 library_id 搜索，再建 DISTINCT 临时树，9.501 → 0.664（14.3×）。一次迁移十万候选需 112 批，若每批近似，约 1.06 秒 → 74 ms。迁移并非日常翻页，故后排。

**写集** C/subscription/store/mod.rs、C/subscription/store/tests.rs、新增 C/subscription/migrations/收图占用索引 SQL。加 received_page(library_id,image_id)，测重复页、跨库同 ID、写放大和升级。按作品查重的 moved.rs:170–172 已用 received_page_by_work，仍有小范围 DISTINCT。

## IPC 的另一处边界 · 图集内页（第 11 项的后续拆单）

W/browse/page.rs:121–129 限外层卡数，W/browse/result.rs:270–324 为整摞生成全部页并克隆封面，W/types.rs:179 限的是占位页。W/browse/pack.rs:8–25,84–119 递归编码，F/ipc/workspaceBrowsePack.ts:38–69 递归还原。500 摞×20 页等于 10,500 条卡记录，单来源无占位每条 34 B，行区至少 357,000 B，尚有字典、组键和计数。仅按外层估算会低估 21 倍。

**后续写集** W/browse/page.rs、W/browse/result.rs、F/wall/useWallPages.ts。先按累计内页数提前结束外层页，允许单个超大摞独占一页，next_cursor 按实际消费推进。验证查看器逐页、冻结选择、跨页无重漏、总图数和重载；单摞继续拆分需另行设计。

## SQLite 执行计划台账

附录按出现位置提取 L 与 C/subscription/store 下以 SELECT 起头的字符串，另手工展开动态查询和目录、调色板、墙索引等独立库。**264 条可编译，136 条带 SCAN，55 条带 TEMP B-TREE，两组可重叠**。扫描计数含常量行、虚表、覆盖索引、测试模块外残留测试和维护任务。25 条有动态占位，初轮缺表的 5 条已补齐 import_undo、withdrawal_paths、tagging_revision 和 catalog_input_revision 后复测。没有生产 SQL trace，不能声称覆盖所有运行时组合或确定调用频次。下表按交互路径核对热点；PK 表示主键，T 表示临时 B 树。

| 路径与源码 | 实测计划或限制 | 判断 |
|---|---|---|
| W/wall_index.rs:22–39,111–113,290；L/provider.rs:385,476 | chunk 走 (library_id,bucket) 前缀，slot 走 INTEGER PK；变更 seq 范围 SEARCH + DISTINCT T | 每 1024 seq 一块。100 条变更去重 0.028，优先保留增量 |
| L/provider/rows.rs:30–32,99–123 | 全读 SCAN 来源并 SEARCH image.id；文件夹全量无 WHERE；增量用 image_id/图片唯一索引，ORDER BY rowid 或 seq 见 T | 100 条增量来源 0.104，图片 ID 投影 0.087。勿用全量结果估计每次写入 |
| L/provider/facts.rs:318–355,414–417；L/provider/tags.rs:89 | tag_usage 全读；缺统计才 SCAN effective_tag_mat，按 PK 无 T；按标签聚合走 effective_tag_by_tag + image.id + GROUP BY T | 10 万对回退 40.001，单标签 100 个 ID 0.024，单标签分组 0.080 |
| L/filter.rs:194–195,308,355–375；L/filter/compact.rs:91,133 | failed_tagging_image 部分覆盖扫描 + image_scope_id + DISTINCT T；tag_id 走反向覆盖，image_id 走正向 PK；FTS 虚表 M5 + dirty SCAN | MATCH 的 SCAN 字样不等于扫描所有文档。精查来源按 image_id SEARCH |
| L/filter/orientation.rs:31–42,75–77、L/rating.rs:379–380、L/lens.rs:65–80 | 横图算式只按 image_scope_id 限 live，全正方形返回零仍 10.377；批量分级 json_each → image.id + ORDER BY T；安全模式独占标签 EXCEPT 两侧展开 effective_tag，扫事实与决定并临时排序 | 后两者用简化分级投影或谓词看计划。不得改变 98% 阈值和安全语义 |
| L/filter/rating_index.rs:111–125,234–297 | min/max/count 合算 SCAN image_rank 5.095；三个标量子查询 0.010；live 全读 image_scope_id 63.009 | 已有库存播种和增量修补。仅重建时考虑拆聚合，仍须读 live，整个读取段上限约 1.08× |
| L/types/browse.rs:129–152,221–230 | 简化 live 和回收站 keyset 走 image_deleted，分级等值用 image_rank；未归类反查 folder_member_image | 单库接口，非主墙。全有归类时返回空仍耗 41.835。小目录按 seq 限 500 走 live 顺扫 23.737，改用候选再排（seq+0 实验）0.158，说明小 T 可能更快 |
| L/sidebar.rs:25–35、L/folders.rs:387–398 | all/trash 覆盖扫 2.807；image_scope_id → folder_member_image → GROUP BY T 53.228；结构 SCAN folder + ORDER BY T 0.692 | 工作区走结构及 Rust 计数，第 10 项。单库 GROUP BY 不能算到每次工作区刷新 |
| W/smart_folders.rs:259–315、L/filter/compact.rs:246–325 | 缓存命中直接取值，未命中扫描可见集合，支持的条件复用位图，混合文本或稀疏序列按链回 SQL | 100 个不共享的短词回退有 100×N 候选风险。掩码缓存有 16 MiB 预算，不能把每条规则都算成全扫 |
| L/edit.rs:290–292,491–521；L/image_api.rs:201 | image_previous 按单图找后继无排序；folder_member_image 和来源复合 PK 按图过滤后有排序 T | 一条成员 0.003，来源按 URL 0.002。先看单图扇出 |
| L/tags/read.rs:16–22,425–453、L/tags/groups.rs:11–13；C/tag_catalog/groups.rs:134–136 | 批量标签名按键；外部名及来源次序见 T；全读名称按 lang 有 T；组全扫排序，成员用 group_id 前缀再排序 | 组定义逐组读，G 组有 G 次成员语句风险，测大组后再定 (group_id,ord,catalog_id) |
| L/thumbnail.rs:185–193、L/thumbnail/media_cache_pack.rs:80,155,271,287 | placeholder PK + json_each，按 key 读 entry 与 segment.id；淘汰和同 level 按 size 合并有 ORDER BY T | 只为大表循环优先补序，不为少量 segment 盲加索引 |
| C/palette_cache.rs:181–184,416–417,440 | 点读走 sha PK，过期清理用 palette_expiry 覆盖顺序 | W/browse/colors.rs:39,64–69 的排序在 Rust，H 个命中稳定排序 O(H log H)，下一页必须保持次序 |
| L/tagging_state.rs:71–92,217–218 | image_deleted / image_scope_id，关联 tagging_state 复合 PK 及 capture_move_reserved_image；单图最新失败按 at 有 T | 批量和计数见第 2、6 项，不能只看索引名字 |
| C/subscription/store/collection.rs:17–26,451–457；receipts.rs:145,171（同目录） | 预览扫 received_work_preview_by_subscription，页查 PK / received_page_by_work，无额外排序；recent 和两条收据排序有 T | recent 十万单页作品取 100 为 122.503，加 received_page(received_at DESC,work_id DESC,page) 后 0.229 |
| C/tag_catalog.rs:408、C/tag_catalog/migration.rs:95 | 简化映射表保留 PK 和 catalog_id 索引，按库前缀查一条 13.151，加 (library_id,catalog_id,local_tag_id) 0.003 | 与上一行 recent 一样，未在应用壳和 core 找到明确生产直调，暂不列入 Top 15 |

## 内存峰值与 IPC 边界

- **Rust 常驻下界**。L/provider.rs:48–74,84–92 的两串按 96 B 内容、两个 String 和一个 Vec 头按常见 64 位各 24 B，仅这些字段十万条就约 16.0 MiB。每图一个 32 字节文件夹 ID 再加约 5.34 MiB，未计 capacity、set、分级、HashMap、标签和分配器。L/provider/rows.rs:96–106,123–136 的中间表会逐项 remove，不能把全部成员深拷贝算两次。完整快照替换时若旧 Arc 还被读者持有，需另计旧版本，复用 provider 则不重复计。
- **跨进程瞬态**。KBP 用 JSON 字典头加二进制行，编码时 rows 与 out 短暂共存。单来源是 1+6×4+1+2×4=34 B，有占位再加 4 B 和字典内容。千张无占位帧 136,062 B，对应解码对象再 JSON.stringify 为 327,054 个 ASCII 字符；512 B 占位时分别为 655,062 和 856,054。后者只是对照，未测 Rust serde 及 Tauri 传输耗时。F/ipc/workspace.ts:82 的 number[] 回退还会复制一次。T/library/workspace.rs:340–350 虽可返回 Vec，F/wall/useWallSelectAll.ts:147–179 正常大选择走 freeze，不据此假设全选必发十万卡。
- **JS 实测**。独立 Node 进程依次构造、解码并持有 100×1000 张不同 ID 的 512 B 占位帧。每帧结束采样，heapUsed 最大增量 140.42 MiB，强制 GC 后增量 99.51 MiB，进程 maxRSS 311,696 KiB。含合成编码、Buffer、运行时，采样会错过帧内尖峰。F/wall/core/layout.ts:191,255–262 另有每项三枚 Float64，十万项约 2.29 MiB，尚未算 boxes、索引及旧布局。这几组数来自不同生命周期，不能相加当应用峰值。
- **验证顺序**。Windows Release 同一份脱敏库做冷启动、热查找、深滚、切侧栏、连续翻图、打标尾段和缓存超限。分别记录提交到首屏、下一帧、IPC 字节、SQL VM_STEP/FULLSCAN_STEP/SORT、Rust 私有字节及 WebView2 堆，比较中位和 P95。固定安全模式、版本、图集开关、显示密度与占位命中率，交替 A/B。对照 ID 顺序、计数、焦点、撤销和封印。每个 PR 只改变一项，收益消失或写入退化就撤回对应改动。

## 可复现实验

复跑时 SQL 计划计数一致。短词第二组完整对照为 20.881 → 0.137，取删 100 条另一轮为 715.37 → 2.66。前端第二轮 resolve 为 152.339 → 1.084，布局复用 5.672、全排 71.497，pagesOf 12.136。波动足以影响是否超过 16.7 ms，优先看趋势、访问量和等结果断言。所有实验只在内存创建合成数据。

<details>
<summary>SQLite 扫描、短词、取删、打标和占位图 A/B</summary>

从仓库根目录执行。抽取 BASELINE 与相关迁移，空分级用 NULL 视图替代，独立库的表放进同一个内存连接以便编译计划。省去无关写入钩子及真实外键数据，参数化静态扫描以 NULL 占位。脚本输出所有带 SCAN 或临时树的文件、行号和计划。脚本只适用于本次源码结构。

```bash
cd crates/kinshoko-core/src
python3 - <<'PY'
import sqlite3 as s,re,time,statistics,pathlib as p
d=s.connect(':memory:')
d.execute('pragma temp_store=memory');print(s.sqlite_version)
f=lambda x:p.Path(x).read_text()
t=f('library/store.rs').split('const BASELINE:')[1].split('/// 数据库是最新')[0]
d.executescript(t.split('"')[1])
for x in re.findall('include_str!\\("([^"]+)',t):d.executescript(f('library/'+x))
d.executescript("""create view rank_from_facts as select id,null rank from image;
WITH RECURSIVE x(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM x WHERE i<100000)
insert into image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
select i,printf('%032x',i),printf('%064x',i),1,'jpg','a',100,100,1,case when i%1000=0 then '夏日光' else 'winter.jpg' end,i from x;
insert into image_source(image_id,source,location,recorded_at,url) select id,'pixiv:1','loc',seq,'url' from image;
insert into folder_member select seq%1000,id,seq from image;
""")
for x in ['1037','1072']:d.executescript(next(p.Path('library/migrations').glob(x+'*')).read_text())
def q(sql,n=5):
 print(sql[:35],*[r[3] for r in d.execute('explain query plan '+sql)],sep=' | ')
 times=[]
 for i in range(n+1):
  a=time.perf_counter();rows=d.execute(sql).fetchall();times.append((time.perf_counter()-a)*1000)
 print(len(rows),round(statistics.median(times[1:]),3))
d.executescript(next(p.Path('library/migrations').glob('1038*')).read_text())
for x in ['capture_move/mod','placement']:d.executescript(f('library/'+x+'.rs').split('const SCHEMA: &str = "')[1].split('"')[0])
d.executescript("""
insert into tagging_state(image_id,source,status,at) select id,'a','done',0 from image where seq>100;
insert into provider_change(image_id) select id from image limit 100;
insert into folder select distinct folder_id,'f',null,0,0 from folder_member;
insert into effective_tag_mat select id,seq%1000 from image;
""")

d.executescript(f('library/tags/counts.sql'))
d.executescript(f('library/thumbnail/pack_index.rs').split('const SCHEMA: &str = "')[1].split('"')[0])
for x in re.findall('include_str!\\(\\s*"../(migrations/[^"]+)',f('subscription/store/mod.rs')):d.executescript(f('subscription/'+x))
for x in re.findall('"(CREATE TABLE IF NOT EXISTS (?:provider_fact_chunk|wall_index)[^"]+)"',f('workspace/wall_index.rs')):d.executescript(x)
for x in re.findall('"(CREATE (?:TABLE palette|INDEX palette_expiry)[^"]+)"',f('palette_cache.rs')):d.executescript(x)
d.executescript('create table library_tag_mapping(library_id text,local_tag_id text,catalog_id text,primary key(library_id,local_tag_id));create index library_mapping_catalog on library_tag_mapping(catalog_id);')
d.executescript(f('library/import_undo.rs').split('"CREATE TEMP TABLE IF NOT EXISTS import_active')[1].split('"')[0].split(';',1)[1])
d.executescript("""
CREATE TEMP TABLE withdrawal_paths(rel_path TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TEMP TABLE tagging_revision(value INTEGER NOT NULL);
CREATE TABLE catalog_input_revision(only INTEGER PRIMARY KEY, token INTEGER NOT NULL);
""")
import collections
counts=collections.Counter()
for file in sorted(p.Path('library').rglob('*.rs'))+sorted(p.Path('subscription/store').rglob('*.rs')):
 if 'test' in str(file): continue
 for m in re.finditer(r'"(SELECT\s[^"]+)"',file.read_text().split('#[cfg(test)]\nmod tests')[0],re.I):
  sql=m[1].replace('{LIVE}','image.deleted_at IS NULL').replace('{lens}','1').replace('{COLLECTED_AT}','coalesce(image.collected_at,image.imported_at)').replace('\\\n',' ')
  if '{' in sql:counts['dynamic']+=1;continue
  sql=re.sub(r'\?\d*','NULL',sql)
  try: plan=' '.join(x[3] for x in d.execute('explain query plan '+sql))
  except s.Error:counts['other']+=1;continue
  counts['ok']+=1
  if 'SCAN ' in plan:counts['scan']+=1
  if 'TEMP B-TREE' in plan:counts['temp']+=1
  if 'TEMP B-TREE' in plan or 'SCAN ' in plan:
   print(file, file.read_text()[:m.start()].count('\n')+1, plan)
print(counts)

q("select coalesce(min(seq),0),coalesce(max(seq),0),count(*) from image")
q("select (select coalesce(min(seq),0) from image),(select coalesce(max(seq),0) from image),(select count(*) from image)")
d.executescript("create table pairs(pair text, seq integer,primary key(pair,seq)) without rowid;insert into pairs select substr(original_name,1,2),seq from image;")
base="select image.id from image where deleted_at is null and "
a="(instr(original_name,'夏日') or (note_manual is not null and instr(note_manual,'夏日')) or id in (select image_id from image_source where (note is not null and instr(note,'夏日')) or (url is not null and instr(url,'夏日')) or (source<>'file' and instr(location,'夏日'))))"
b="seq in(select seq from pairs where pair='夏日') and "+a.replace("id in (select image_id from image_source where ","exists (select 1 from image_source s where s.image_id=image.id and (")+")"
q(base+a);q(base+b)
assert set(d.execute(base+a))==set(d.execute(base+b))
d.execute("insert into entry select id,'a',seq,1,seq from image")
x='select key,generation,bytes from entry order by used,key limit 1'
def run():
 times=[]
 for _ in range(6):
  d.execute('savepoint sample');a=time.perf_counter()
  for i in range(100):
   key=d.execute(x).fetchone()[0]
   d.execute('delete from entry where key=?',(key,))
  times.append(1000*(time.perf_counter()-a));d.execute('rollback to sample');d.execute('release sample')
 print(times,statistics.median(times[1:]))
run();d.execute('create index new_use on entry(used,key)');run()

pick = re.search(r'"(SELECT i.id FROM image i[^"]+)"', f('library/tagging_state.rs'))[1]
pick = pick.replace('?1', "'a'").replace('?2','16')
seek = pick.replace('WHERE i.deleted_at', 'WHERE i.seq<=100 AND i.deleted_at')
assert list(d.execute(pick)) == list(d.execute(seek))
q(pick)
q(seek)
failed = f('library/tagging_state.rs').split('const FAILED: &str = "')[1].split('"')[0].replace('?1',"'a'")
q(failed)
d.execute("create index failure_source on tagging_state(source,image_id,failure) where status='failed'")
q(failed.replace('JOIN image','CROSS JOIN image'))
fill = re.search(r'"(SELECT sha256, rel_path[^"]+)"', f('library/thumbnail/fill.rs'))[1].replace('?1',"'p'")
anti = """select sha256,rel_path,width,height from image i
 where not exists(select 1 from placeholder p where p.sha256=i.sha256 and pipeline='p')
 order by seq desc"""
for k in [0,99900]:
 d.execute("insert into placeholder select sha256,'p','m',zeroblob(64) from image where seq<=?",(k,))
 assert list(d.execute(fill)) == list(d.execute(anti))
 q(fill)
 q(anti)
 q(anti+' limit 32')

d.executescript("""
insert into received_work(library_id,source,work_id,subscription_id,outcome,explicit,received_at)
 select 'l','pixiv',id,'s','collected',0,seq from image;
insert into received_page(library_id,source,work_id,page,image_id,received_at)
 select 'l','pixiv',id,0,id,seq from image;
""")
m = "select distinct image_id from received_page where library_id='l' and image_id in (" + ','.join("'%032x'" % i for i in range(1,900)) + ")"
before = set(d.execute(m))
q(m)
d.execute("create index rp on received_page(library_id,image_id)")
q(m)
assert before == set(d.execute(m))
PY
```

</details>

<details>
<summary>Node 纯函数、KBP 帧生成与解码</summary>

从仓库根目录另开 shell 执行。布局宽 1400、目标列宽 200、间距和边距 8。合成帧只提供解码所需的最小状态，使用等长 ASCII 占位串。循环里的堆差受上一轮对象回收影响，独立峰值用下面的替换段。

```bash
node --expose-gc --input-type=module <<'JS'
import fs from "node:fs";
import { stripTypeScriptTypes as ts } from "node:module";
const read = (f) => fs.readFileSync("src/" + f + ".ts", "utf8");
const mod = async (s) =>
  import(
    "data:text/javascript;base64," + Buffer.from(ts(s.replace(/^(import |export \{).*$/gm, ""))).toString("base64")
  );
const { appendPage, masonry } = await mod(read("wall/core/wallPages") + "\n" + read("wall/core/layout"));
const { resolvedTerm } = await mod(read("search/termResolution"));
const { pagesOf } = await mod(read("wall/imageSets").match(/export function pagesOf[^]*?\n}/)[0]);
function b(name, fn, n = 7) {
  let a = [];
  for (let i = 0; i <= n; i++) {
    let t = performance.now();
    globalThis.result = fn();
    if (i) a.push(performance.now() - t);
  }
  console.log(name, a.sort((x, y) => x - y)[n >> 1].toFixed(3));
}
const cards = Array.from({ length: 100000 }, (_, i) => ({ id: String(i), w: 500, h: 500 + (i % 300) }));
let prev = cards.slice(0, 98000),
  opts = { width: 1400, target: 200, gap: 8, pad: 8 },
  layout = masonry(prev, opts),
  next = appendPage(prev, cards.slice(98000));
b("masonry", () => masonry(next, opts, null, layout));
b("full", () => masonry(next, opts));
b("flat", () => pagesOf(cards));
b("map", () => cards.map((c) => c.id));
b("concat", () => appendPage(prev, cards.slice(98000)));
let inputs = cards.slice(0, 5000).map(({ id }) => ({ kind: "tag", id })),
  cond = { any: inputs.map((tag) => ({ kind: "tag", tag })) };
b("resolve", () => inputs.map((x) => resolvedTerm(cond, x)));
b("map resolve", () => {
  let m = new Map(cond.any.map((x) => [x.tag.id, x]));
  return inputs.map((x) => m.get(x.id));
});
b("used", () => inputs.map((x) => inputs.some((y) => y.id === x.id)));
b("set", () => {
  let m = new Set(inputs.map((x) => x.id));
  return inputs.map((x) => m.has(x.id));
});
const { decodeWorkspaceBrowsePack: decode } = await mod(read("ipc/workspaceBrowsePack"));
function frame(n, p, offset = 0) {
  let strings = ["lib", "library"],
    rows = Buffer.alloc(4 + n * (34 + (p ? 4 : 0))),
    k = 0,
    w = (x) => {
      rows.writeUInt32LE(x, k);
      k += 4;
    };
  w(n);
  for (let i = 0; i < n; i++) {
    let j = strings.length;
    strings.push((i + offset).toString(16).padStart(64, "0"), (i + offset).toString(16).padStart(32, "0"));
    rows[k++] = p ? 2 : 0;
    w(j);
    w(500);
    w(600);
    w(0);
    w(j + 1);
    if (p) {
      w(j + 2);
      strings.push(String(i + offset).padStart(p, "x"));
    }
    w(1);
    rows[k++] = 1;
    w(0);
    w(j + 1);
  }
  let h = Buffer.from(JSON.stringify([{}, null, n, null, strings, [[0, 1]], null])),
    pre = Buffer.alloc(8);
  pre.writeUInt32LE(0x0150424b);
  pre.writeUInt32LE(h.length, 4);
  return Buffer.concat([pre, h, rows]).buffer;
}
for (let p of [0, 512]) {
  const buf = frame(1000, p);
  let a = [];
  for (let i = 0; i < 22; i++) {
    let t = performance.now();
    let r = decode(buf);
    a.push(performance.now() - t);
    if (r.cards.length !== 1000) throw Error();
  }
  global.gc();
  let start = process.memoryUsage().heapUsed,
    all = [];
  for (let i = 0; i < 100; i++) all.push(decode(frame(1000, p, i * 1000)));
  global.gc();
  console.log(
    p,
    buf.byteLength,
    a.slice(1).sort((a, b) => a - b)[10],
    process.memoryUsage().heapUsed - start,
    all.length,
    JSON.stringify(all[0]).length,
  );
}
JS
```

单测内存时只留导入、read、mod、decode 和 frame，去掉其他基准及最后的循环，改用以下片段。

```js
global.gc();
const base = process.memoryUsage().heapUsed;
let peak = base;
const all = [];
for (let i = 0; i < 100; i++) {
  all.push(decode(frame(1000, 512, i * 1000)));
  peak = Math.max(peak, process.memoryUsage().heapUsed);
}
global.gc();
console.log(peak - base, process.memoryUsage().heapUsed - base, process.resourceUsage().maxRSS, all.length);
```

</details>
