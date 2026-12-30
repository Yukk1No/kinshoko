# v1.3 域 2 体检 · 智能文件夹、标签与工作区查找

调研基线为 `v1.2.3`（025228eb）到 `v1.3.1`（bf21cfbd），建分支时 `origin/main` 同为 bf21cfbd。只交付调研，不改变程序、数据库、绑定或测试。下文的设计和数字预算供分片验证，不构成新的 ADR。

**先做三件事**。把一次查找用的标签映射与词表留下来，把同库多个智能文件夹的公共条件只算一次，让不同查询交替翻页时复用已经验证的成员集合。随后再做颜色扫描和前端收口。收益最大的场景是同一份数据反复用，不应承诺首次打开任意图库快百倍。

**实测优先级**。四库交替两种查询比反复打开同一查询慢约 35–58 倍，排序构建数却同为零。独立的 PR 3 可以直接先做，PR 1 → 2 共用一条实现路径。[基准与复现](#4-可复现实验) · [拆票清单](#5-可直接拆票的顺序)。

## 1. 分母与预算

按文件职责圈定 288 个有差异的手写文件。新增生产 **17,409**，删除 1,591，净增 **15,818**。新增测试 **18,849**，删除 244。目标把新增生产工作量压到 **8,700 行等价预算**，即再净删 8,709 行，含新增索引、迁移适配和缓存代码。相当于把这批文件的生产存量 **31,752 → 23,043**，比上版仍多 7,109。按新增量降 50.03%，按版本净增降 55.06%，按整文件存量降 27.43%。**没有证据可把 31,752 安全砍半。** 后面的 50% 是验证目标，尤其图形绘制、格式兼容和安全复核不能按配额硬删。

|语言|文件|生产旧|生产增 / 删|生产现存|测试旧|测试增 / 删|测试现存|
|---|---:|---:|---:|---:|---:|---:|---:|
|Rust|111|10,665|7,757 / 575|17,847|9,036|8,996 / 131|17,901|
|TS 与 TSX|177|5,269|9,652 / 1,016|13,905|4,679|9,853 / 113|14,419|
|合计|288|15,934|17,409 / 1,591|31,752|13,715|18,849 / 244|32,320|

按端点差异计算物理行，含空行、注释、移动及改写，非累计提交量。例子是 `search/terms.rs` 增 163 同时 `search.rs` 删 121。未变的 `approx.rs`、`search/index.rs`、`search/similar.rs` 仍在热路径，计增量为零。统计包含整套颜色查找交互与画笔，避免只挑易删逻辑。完整逐文件底账见附录。按文件归属可复算，无法把混合文件每行都唯一归给一个产品需求。

- X 单列 122 个跨域文件，生产 +8,221 / −3,067，测试 +8,805 / −737。包括 `LibraryWorkspace`、侧栏、标签聚合后的图集读取、共享事件、错误、权限、导入分享、Pixiv 请求与详情、色卡生成缓存等。数字为这些文件全部差异的外沿，不能整笔算本域，重构触及它们的净新增必须回记。Y 单列 40 个关联生成文件，+299 / −14。保留 ts-rs 和命令生成链。
- 不计文案、CSS、无关业务、示例、工具和数据。另有 4 份智能文件夹 SQL 迁移（0223 / 1184 / 1189 / 1192，共 +26），内置翻译 JSON +22,869 / −6。实读条目 2,996 → 25,859，终点表版本 7，general 15,117、work 2,443、character 8,299，别名 5,925。数据更新不算代码瘦身。订阅页远程搜索与最近记录不走 WorkspaceQuery。
- 施工按 `v1.3.1` 的文件清单加所有替代文件跟账。统一格式化后逐 PR 记录删旧、加新、跨域新增、测试变化。迁文件、把逻辑塞进生成器、删测试或折行均不兑现。先用小 PR 证明能删除哪些调用方知识，再复估预算。

### 模块账本

“先验收”是第一轮的留存预算，“冲刺”才是第二轮试验上限，均按增量口径。整文件目标 = 当前生产 − 新增生产 + 冲刺。每行有独立退出条件，不互相借用测试行。

|模块|文件|生产增 / 删|测试增 / 删|先验收|冲刺|生产现存 → 目标|
|---|---:|---:|---:|---:|---:|---:|
|A 库内规则、计数与常见标签|10|1831 / 0|2207 / 0|1470|960|1831 → 960|
|B Eagle、分享与报告|15|1698 / 0|1969 / 0|1460|1050|1698 → 1050|
|C 智能文件夹界面与镜像|27|2071 / 0|2702 / 0|1550|840|2071 → 840|
|D 翻译、身份、Pixiv 写入|37|1392 / 266|1674 / 128|1150|650|5896 → 5154|
|E 解析、分组与词表投影|22|834 / 168|992 / 2|700|410|2070 → 1646|
|F 过滤、浏览、分页与颜色位置|23|1062 / 141|436 / 1|900|520|5412 → 4870|
|G 色卡查询、会话与命令|12|1357 / 0|2213 / 0|1190|810|1357 → 810|
|H 颜色交互与绘制|38|3499 / 0|1167 / 0|3060|2120|3499 → 2120|
|I 查找栏、目录、返回与范围|45|2234 / 305|3078 / 24|1650|810|3401 → 1977|
|J 标签管理与候选入口|41|1043 / 497|1388 / 67|770|370|3397 → 2724|
|K 墙分页、结果与失效|18|388 / 214|1023 / 22|330|160|1120 → 892|
|合计|288|17409 / 1591|18849 / 244|14230|8700|31752 → 23043|


**如何审计冲刺差额。** 从第一轮再减 5,530 行，其中 C、H、I 合计 2,490 行，约占 45%。这三处的最大风险是把交互所需的状态当作冗余。先做一次删除试验，列出哪些调用点不再知道查询的字段、顺序、失效或回滚规则；仅把逻辑挪到另一个 hook 不算收益。例子是 `F/ipc/smartFolders.ts` 和 `F/ipc/colors.ts` 一共只有 124 行，即便全删也只占总目标 1.42%，必须下沉真正重复的行为。若 H 只能达到第一轮而其他全达标，最终新增等价 9,640 行，降幅约 44.6%。应接受这个可验证结果，不能拆走绘制文件改分母。

|失效事件|可复用|必须重新验证或放弃|
|---|---|---|
|仅更换 cursor / limit / 已知占位|同位置成员、排名|页窗口、占位缺口、原游标凭据|
|拖动只改位置、改名|经确认无语义变化的公共原子|目录、编辑令牌、目标是否仍可达；当前宽 data_version 键继续兜底|
|标签纠正、手动否决、个人近似或分组改变|未变的原始来源事实|原始与投影映射、成员、同名说明、保存链与计数|
|日期跨日、时区或语言改变|无日期和语言依赖的底层只读事实|相对时间、名称、依赖这些值的键；下次打开/计数重判，不能假定界面已有午夜定时刷新|
|切换安全模式又切回、同 ID 恢复另一份库|同一原图的不可变字节只在重新获准后使用|在途返回值、可见名称、封印集合、reader 身份及全部关联证明|
|补色发布|旧游标固定批次，未加色的基础位置|请求最新批次的池、分布、数量与排名；已固定查询等用户更新|

## 2. 施工图与必须留住的行为

采用 `codebase-design` 的删除检验。删掉后，调用方还得分别懂本库身份、目录修订、可见性和分页凭据，说明这层值得保留。删掉后只少了一次参数改名、JSON 往返或重复拼树，就可以收口。以下是四个真实的接缝，内部小文件可以继续存在。

```text
查找框 / 保存预览 / 目录跳转 / 侧栏 / 选色
    → 当前查找（前端） → 已有 mirror 和命令
    → 条件解析（核心） ← 标签身份与可见词表
    → 已解析位置（核心，保存范围链 + 临时条件 + 每库成员凭据）
      ├─ 同库张数 / 常见标签，只投影数量或少量卡片
      └─ 各库先匹配 → 原图归并或回收站副本 → 可选颜色排名
         → 叠摞 → 页 / 冻结选择 → 复核后发布
```

**接口只让调用方给出意图。** 复用已有 `SearchInput`（输入）、`ConditionTree`（解析结果）、`WorkspaceQuery`（浏览请求），三者的生命周期确实不同。分解后端的内部工作为 `resolve(input, context)`、`place(query, snapshot)`，在已验证位置做 `page`、`counts` 或 `preview` 投影。context 由会话构造，包含视角、语言、时钟、目录及归属策略。不要让前端构造 proof，也不要把 Arc、连接或锁带出核心。旧 IPC 作为适配器逐个迁移，保留命令登记、错误投影、verbs 和生成绑定。无第二种实现的地方用私有函数即可。

### A · 保存、范围与计数

- `library/smart_folders.rs` 476 行、`query.rs` 265、`scope.rs` 182、`share.rs` 189。让一次读事务产出原始行及已验证的依赖图。共用列解码、引用遍历、位置和范围核验，保留全量 ACTIVE 与单目标 ACTIVE_CHAIN 两条读取路径。写入只共享校验与事务收尾，改位置、改范围、改条件仍是三个显式操作。令工作区打开、批量计数共用 `live_input → resolve → local_folders` 与同一时刻，避免两处展开和克隆祖先。
- 按 [ADR-0022](../adr/0022-smart-folders-in-library-db.md) 及优先的 [ADR-0026](../adr/0026-smart-folder-scope.md)，位置与收图范围各自防环，移动不能改查询字节。新建默认全库，普通范围含子树，智能范围只继承保存条件。失效范围给空正析取即零张，保留原 ID，恢复自动生效。按原下标先删失效项，仅失效的 dismissed 只移出排除列表。保留版本 JSON、未识别版本、无图标签绑定、编辑令牌、撤销回执与事务回滚。以 `T/smart_folders.rs` 和 `C/workspace/smart_folders/tests.rs` 为验收面。

### B · 两种外部格式

- `smart_folders/share::stored` 与普通读取共享原始字段，`share_package/smart_folders::{needs,export,parse}` 用同一份依赖次序和 ID 重映射，预览与实际导出一起验证。Eagle 的 `rules::convert` 和 `storage::reconcile` 分别保留规则损失、来源哈希与再导入策略。稳定的规则类别、原因和报告字段只定义一次。只合并重复的图遍历和报告分派，拒绝把 Eagle 解析器和分享格式揉成通用解释器。
- 保住旧包按位置推断范围、私密条件不外泄、独立子节点上移、同源重导不覆盖手改、源删除提示、否定与组合展开上限、跨夏令时的本地日期。验证 `eagle_smart_folders/reimport`、`share_package/tests/smart_folders`、`App.eagle-smart-folders`，不能靠吞掉不支持的规则减少代码。

### C · 智能文件夹交互

- `SmartFolderDialog` 453、`SmartFolderOutcome` 382、`smartFolderTree` 397、`useSmartFolders` 232。把编辑草稿和提交回执作为一处状态转换，预览、自动命名、顶栏与悬停读同一查询摘要。把 `smartFolderScope` 28、`useSmartFolderScope` 23 与 `smartFolderMove` 19 中的目标查询及建议逻辑放在混合目录的私有实现。已有 `mixedTree` 双 WeakMap，给结果惰性附上目标表，免去 `SearchLead`、空墙再遍历。按 counts、reports 的引用派生 Map/Set，保留 `suggestScope` 的可见成员门槛和手动确认。
- `state/smartFolders` 的列表、计数、预览、常见标签保留各自的订阅周期与错误策略。把键的编码、读取、topic 选择、写成功后的失效放在同一模块。仅可证明库内的变化才限定失效范围，目录和安全变化仍跨库。保持开关关闭零请求、卸载后迟到结果无效、失败不清草稿、改名不丢位置、深树拖放与撤销焦点。验证 `App.smart-folders-*`、gate、scope guard 和状态测试。

### D · 译名与身份

- `tags.rs::named` 按命名空间精确反查，`tags/identity.rs::owner` 忽略空白和下划线并转小写，`automatic_owner` 另管多来源一致性。这三种判断必须分开。让同一翻译模块私有持有条目及两类反查，返回唯一、歧义、缺失。共享 `work_tags`、`upgrade`、Eagle 的查重和写入依据，来源策略保留差异。将事务内已查到的命名空间、外部对应和占用关系批量预取，按原顺序叠加本批刚写的事实，避免两个标签抢同一译名。大批按 SQLite 参数限额分块，禁止跨事务负缓存。
- Pixiv 的请求语言、`parse`、`WorkTag`、`displayTags` 到 `subscription_import/work_tags::resolve` 是一条链。空白、相同、非简中译名不作简中来源，热度标记不落标签。先匹配原文，再走唯一一般标签外部对应，否则独立创建。译名相同不足以合并。已有外部对应只加别名，否则刷新 pixiv-translation，保留人工偏好和其他来源。作品、角色、作者适用不同规则，见 [ADR-0024](../adr/0024-builtin-translation-covers-every-tagged-namespace.md)。只合并纯来源标签，合并来源去重，保护手工、已纠正及冲突外部对应。验证 `pixiv_tags/identity`、v29 分享迁移、`catalog_name_defaults`、`translations`、`tag_catalog/identity_reads`、Eagle 作者测试。

### E · 分组、近似与词表

- 将 `search_index::Resolver`、`vocabulary::{local_tree,library_candidates}` 的映射和统计放到快照拥有的可见词表。按库建 raw 与 projected 两条反查，保留旧条件指向原 ID 的能力。映射表存下标，避免自引用。共享 `slots/shared_ids/local_counts` 衍生数据，按需给同名候选附可见原名与库名。分组只加载所需成员，按目录修订复核。保留稠密聚合和集合对照两种真实实现。
- 目录管理、全局候选、本库编辑三种视角不能混用。未挂接预置可解析但不泄漏进候选。安全模式重新选可见代表，同图多别名、跨库同 SHA 分别按正确口径去重。个人正负近似覆盖内置，exact、dismissed、来源 of、同名跨命名空间、平分顺序不变。验收 `workspace_synonym_queries`、`workspace_tag_labels`、`workspace_image_sets/{aliases,projection}`、`search/tests`、`catalog_approx*`。

### F · 条件与分页

- `filter::condition` 与 `compact::plan` 都在展开 Tag、Group、similar。提炼私有条件编译，产出规范化的组内原子及是否支持稠密执行。SQL 与位图是两个适配器。保留单分级、排除失败和文本索引快路。把 `matching_rows`、`colored_rows`、冻结选择的键计算、游标解析、验证后置缓存收进位置模块，沿用已有 Place、PageProof、BrowseResult。公共字段相同才共享，保持历史游标兼容。
- 组间 AND、组内 OR、整组否定。明确空组是假，排除空组是真，空白输入与失效项分别测。时间左闭右开，最近天数按当地日期处理。文本、来源链接、稀疏序号继续走精确回退。多库必须在同一副本满足全部条件后再归并。验证 `compact_tests`、`workspace_folders/search_terms`、`workspace_paging/durable`、选择冻结和游标过期。

### G / H · 颜色核心与交互

- 核心共享 `ColorQuery` 校验、预编译范围、计数和排名的扫描入口。保留旧 `new` 色差权重与 `grouped` 面积算法，不能拿一个顶替另一个。TS 的 `colorFind`、`useColorSearch`、`useDraft`、`useWorkspaceColors` 用一次状态转换生成墙、单色、组合、移除后的过滤和计数键。让 `ipc/colors` 只做确有默认值或转换的适配。合并 Ruler 和 Trays 的重复指针、键盘、取色坐标处理。把绘制用像素、纹理、布局按实际共享的数据流收口。
- 组内排序可规范化，重复色仍有意义。最多六项，多 all 独占不同槽，单 all 和 any 可累计面积、共槽，any 取最大，两组平方根相乘。UI 的近色阈值 0.045 只关乎交互。保住空组、透明与 pending、分布、评分同分稳定、取色取消、精调焦点、补色批次。验证 `palette/query_tests`、`palette_query`、`App.colors`、FindRow、paint、rulerLayout。**风险最高的预算是 H**。仅 Ruler、mark、wash 已占 1,174 行，独有画笔和视觉表现没有删除依据。若共用绘制内核无法逐像素和交互验收，就保留并报告差额。

### I / J / K · 查找、挑选与刷新

- I 让查找模块接收“修改、跳转、返回、切视角”，一次产出输入、最后成功解析的树及归属键、颜色、可恢复锚点。把 `useSearchTree` 的 tree / treeSafe / treeKey 原子提交，`useFolderJump` 只管导航和焦点，`useSearchReturn` 只持一次快照。共用 `SearchBox`、`SearchLead`、`SmartFolderQuery` 的条件摘要与宽度测量，保留窄栏、折叠、IME、Esc 和悬停差异。验证 `App.folder-directory.*`、`App.topbar-fold`、`useSearchTree`、`SearchBox.summary`。切安全代次不能展示旧名称，清空同帧不发旧查询，返回不能先闪全库。
- J 统一标签面板、组选择、添加相近标签和别名编辑的候选状态与身份说明。保留文字查找可自由输入、编辑标签必须拿到成功结果的不同提交策略。当前 `useCandidates` 有 80 ms 输入防抖、默认 8 条，键含库、safe、generation、workspace、picking、文本，标签另含 limit、lang。按键共用在途请求，遵守 mirror 规范，清空再输入不得复用失败或空结果。验证 `candidateEntries.guard`、`TagPanel.candidates`、`TagGroupsPane.pick`、`AddSimilar` 和 `App.tag-search`。
- K 保留 `useBrowseResults` 的状态观察与 `useWallPages` 的分页职责，共享“当前查询 + 代次 + 页窗口”构造，删 reload / next 两处对象拼装。不可把跨页既有卡片、占位图、冻结选择全部复制进 mirror。验收 `Wall.workspace-anchor`、`Wall.readFailure`、`Wall.paging`、`useLibraryEvents`、`useBrowseResults`，覆盖晚回包、切库、重连和锚点在摞内。

## 3. 热点，按重复工作的层次排序

### 3.1 语言、标签与近似

**调用证据。** `C/library/tags.rs:206–309` 解析内置表一次，`prepare_bundled` 共享 Arc，精确反查与 `identity.rs` 的归属索引均惰性构建。不要再引入进程级缓存。区分首次载入、首次查别名与复用。现有 `tags/read.rs` 已按 256 个不同 ID 批查四类信息，10,000 个 ID 对应 160 次 statement run，测试还覆盖 0、255、256、257。Pixiv 重收才是另一条链。已有标签且收到新译名时，`work_tags.rs` 的两次写、has_external、tag_has_text、text_taken、刷新/插入、重判原文语言会依次发生，受分支短路影响。先用 statement run 按一次收录分段计数，再合并同批占用查询和可复用的 prepare_cached。升级与日常收录分开测。

**命中后仍慢的四处。**

1. `workspace/search_index.rs` 按快照、safe/full、builtin 缓存 candidate 与 resolve，未挂接预置为空时共用 Search。候选已有 exact、1–3 字前缀与包含桶、最短桶精验、上限堆。真正的全量路径在 `workspace/vocabulary.rs:435–510`，每次单库挑标签都投影、算 local_counts、必要时 presence 和 aggregate_by_sets、重建邻接再 scan。把按本库可见性构造的 Search 附于快照，首读一次性扫描，确认会复用才建索引。以 10 个不同前缀对比构建次数 10 → 1，测一次就走的输入是否回退。缓存条数与字节双限，先只保留最近使用的两库，安全视角分开。
2. `search.rs:268–347` 文本解析扫描所有 entries，Tag 用 position，`Resolver` 回退再找管理词表。复用 `similar::neighbours` 建过的 ID 下标思想，保留首个匹配的顺序约定。100 个末尾 ID 在 25,859 条中最多约 259 万次比较，变为建一次索引与 100 次查找。小词表不强制建。文字复用 gram 桶只能取**超集**，候选索引排除了零张，解析还需要预置和零张条目，另补这些条目后 NFKC、小写、完整 contains 精验和原序恢复。不能拿 top 8 当查询结果。
3. `similar.rs::similar` 在邻边内反复 primary.contains、dismissed.contains，宽文字命中 P 个主词、D 个忽略词、E 条边时，成员判断最坏 O(E(P+D))。大组改代次标记数组和 ID 集合，小组继续用切片，结果仍按 count 和显示名排序，个人近似优先，不能递归传递。仅同名候选才走 `vocabulary/candidates.rs` 二次扫描 mappings 和 local_counts，改成按可见代表查有序来源，严禁用全局未过滤的名字。
4. `vocabulary.rs:14–89` 的 LocalIds 已避免逐标签重扫，却每次本地化一棵含标签的树仍遍历全目录，投影不同时再 zip 一次。M=10 万映射、100 个计数树即 1,000 万至 2,000 万次映射访问。一次按库分桶可压到 10 万至 20 万次加实际命中，约百倍**遍历量**。用快照内行号和借用 ID，显示名仅在展示时复制。先在同一批计数内复用，测量 RSS 再决定跨请求保留。


**实际数据里的歧义。** 对终点 JSON 的 external、names.values 和 aliases.name 枚举去重，按 (namespace, 原文字面值) 得到 57,601 个键。一个键指向两个外部名，正是 general 的 `!?`，既是第 10 行的外部名，又是第 12,522 行 spoken_interrobang 的别名。把反查简化成最后写入覆盖会误并。另按逐字符小写、去空白和下划线、保留括号后的全表文字分组，56,814 种写法中有 172 种对应多个条目，其中 86 种在主名集合里就有冲突。按唯一一般正式名规则可消解 26 种，其余需继续表示歧义。这里是 Python 对数据文件的枚举，可用下面方法复查，运行时仍以 Rust 的 Unicode 实现为准。

```python
import json
from collections import defaultdict
rows=json.load(open('crates/kinshoko-core/data/builtin-translation-table.json'))['entries']
primary,owners,exact=(defaultdict(set) for _ in range(3))
def key(s):
    return ''.join(c.lower() for c in s if c!='_' and not c.isspace())
for i,r in enumerate(rows):
    names=[r['external'],*r['names'].values()]
    for s in names:
        primary[key(s)].add(i)
    for s in names+[a['name'] for a in r['aliases']]:
        owners[key(s)].add(i)
        exact[r.get('namespace','general'),s].add(i)
def collisions(mapping):
    return sum(len(v)>1 for v in mapping.values())
fixed=0
for k,ids in owners.items():
    if len(ids)<2 or len(primary[k])!=1:continue
    r=rows[next(iter(primary[k]))]
    if r.get('namespace','general')=='general':
        fixed+=any(key(s)==k and len(exact['general',s])==1 for s in r['names'].values())
print(len(exact),collisions(exact),len(owners),collisions(owners),collisions(primary),fixed)
```

[ADR-0025](../adr/0025-automatic-tag-aliases.md) 要求读时可撤销。订阅展示可按原序取首个原文，收图时必须保留全量。X 中 `workspace/image_read.rs:53–141` 的 image_set_tags 先遍历本库图片找出该摞全部可见页，再交集，最后才优先选每页都有的原始标签。不能用本次查找命中的页替代整摞。可按快照复用 set key → 页号和 PR 1 的映射，过滤删除与封印后再读成员，避免每次详情打开额外扫描全库和全目录。若 10 万张中该摞 10 页，定位候选从 10 万降至 10 条，建表、复核和成员读另计。

### 3.2 侧栏与预览

`F/state/smartFolders.ts` 已按展开库批读，计数/预览 1 秒 topic 节流，常见标签 3 秒，列表另订阅细主题。手工 refresh 仍全量 invalidate 后三类。核心 `workspace/smart_folders.rs:89–330` 命中最多 8 个 reader 条目中的一个也要复核。未命中才开独立 reader，`read_smart_folders` 一次读行，`ReferenceIds::load` 用 json_each 最多另查标签、普通夹各一次，统一 resolver 与时间。从这里往后才是乘法成本。

- F 个非空结果条件分别走 `chain → cloned → conditions_for → tracked_matches`。长度 100 的单链，共展开 5,050 次节点，末端都只改一项时实为 100 份自身条件。先迭代拓扑求值，`result[id] = result[scope] ∩ self[id]`，普通目标以子树开局，失效为零。位置边不参与求交。以库内**活图**和安全视角为全集，组内 OR、否定用 live 掩码，尾字无效位清零。计数按未叠摞可见图，不能套跨库的原图总数。
- `provider.rs:149` 每次拿 first reader，开事务查 data_version，锁住单条 match_cache，未命中再计算。全库稠密 `filter/compact.rs:64` 每个计划分别生成 live、读标签倒排、展开文件夹、扫描时间、数位、为成员求 proof。安全模式另外逐夹查 sealed 成员。100 个非空夹、1 万封印项会多 100 万次 contains。独立计数 reader 内一批共用稳定读事务、live、可见位图、公共原子和绑定语句。复用 `effective_tag_by_tag(tag_id,image_id)`，先去重 ID，再比较逐 ID covering seek 与 json_each 批查，不能预设大 IN 更快。只求数量的路径在同一快照和版本证明完备时直接 popcount，不生成用于翻页的成员列表。普通墙的指纹继续保留。
- N=10 万连续槽，1,563 个 u64 即 12,504 B/掩码，100 个约 1.19 MiB。按实际 span 分配，`rating_index.rs` 超过 max(4×len,64) 会回退。按最后消费者释放祖先，限制单批峰值，超限分块。文本、SourceLink、缺少稠密索引先走现有 SQL，按等价完整子树共享，不能把混合 OR 拆成两个 AND。长读事务要测 WAL 增长及写入 p95，分批跨版本就整批作废。
- `common_tags.rs` 用全库直方图或范围内共享计数排名，覆盖率大于 80% 放后。界面 limit=6，TRIES=4，最多尝试 24 个候选，每个有效尝试走一次 uncached 浏览和确认取 3 卡。先在同一位置算每个候选及相近词并集，顺墙序只留首 3，最后批量补占位。保留 covered 跳过重复、count 与点击后墙一致、提醒图不挤掉主墙。对话框另有 12 张预览，不能混为同一 limit。

### 3.3 多库分页、颜色与标签组合

`browse/matches.rs::resolve_place` 先限定在线来源、展开智能目标、算条件与成员凭据，再查 BrowseCache。普通全库或全部覆盖可复用原有墙和持久化顺序。稠密路径 `BrowseResult::from_order` 仍扫全局顺序，在每个 original 槽选择展示副本。非稠密走 `collect_rows`。每页只 materialize 窗口。**后续页不一定重排，也不等于免费。**

- 普通受跟踪查询，L 库每页解析与确认各 L 次 tracked_matches。4 库翻 40 页即 320 次调用，命中时仍有读事务和版本探测，不能当成 320 次重扫。每库只保留上一次 membership，而 BrowseCache 小、大各留 4 组。A/B 交替可能结果排序全中、成员全丢。第一步给同 reader、同 data_version 的完整 scope+tree 留两至四项小缓存，Arc 共享，超预算优先扔 Listed 大集。再考虑凭据只探版本，变化则重算并比较原指纹，无关提交不能无故废游标。重连同数值版本不可复用。避免持 cache mutex 跑 SQL，同时保证 reader 归属与结果发布顺序。
- `search_index.rs:50–95` 自由文件夹 ID 逐在线库调用 has_search_folder，L×U 次。8 库 100 个不同 ID 为 800 次，按库一次 json_each 能降到 8 次，另保留每库版本确认。共享 ID 在普通搜索有歧义必须丢弃。智能预览已知所属库，`F/state/search.ts:38–56` 却先普通解析再按下标删补 folder。把 owner 作为可选解析上下文交核心，校验库与目标后共用 local_folders，保留缺失项提示和原条件序号。测试同 ID 两库、无效项在前、条件被裁剪、否定、跨库复制。
- `session/colors.rs::settled` 先 read_place，`unread_palettes` 已建池即跳过逐图核对；随后 `colored_rows` 或 `color_pool` 再 resolve_place。ColorPlaces 保留 3 个位置，按版本建池，spread 有 OnceLock。冷池复制每个就绪的紧凑行及 u32 行号，10 万就绪约 8.4 MB，三个同规模位置约 25.2 MB，未含 base 和缓存表。比较连续复制扫描与共享只读分块加索引，后者可能丢缓存局部性。优先复用已验证位置和同批次池，避免全量克隆条件和 knownPlaceholders 后又清空。
- `count_colors` 一次 IPC，K 个非空过滤仍调用 K 次 scan。16×10 万 = 160 万行评分。先按排序后的 all、any、容差、位置和 paletteVersion 去重并还原次序。重复过滤命中缓存直接取数。不同过滤共用候选桶或分块读，分块只减少内存流量。现有 grouped 已有色相、明度粗筛和边缘精算。若要冲百倍，在池上建**保守**倒排，先 AND/OR 可搜槽的候选图，再用原算法验证完整槽分配和评分。只有候选 ≤1% 才可能少算百倍，宽范围退回线扫。不能漏灰阶、环绕色相、临界容差。空过滤取 base.len()，pending 不算彩色命中，Unknown 触发补读。
- 排名命中 H 行当前稳定排序 O(H log H)。相同筛选的预告到墙可按实际复用率缓存命中行号和分数。预览只取前 k 可以用含原序的堆，完整墙必须保证 total、叠摞最佳命中、冻结顺序及后页完整。先过滤每库，再归并，最新匹配决定位置、登记靠前匹配决定展示，回收站区分副本，颜色排序后才叠摞。普通游标 `key:offset`，颜色再固定批次，错误格式与过期分开。色卡后台更新不改变旧游标。

### 3.4 切库首屏与锁

1. `workspace/snapshot.rs:73` 即使热命中仍核登记、库可用性、reader、list/vocabulary、目录修订、顺序与安全范围。不可简单以 libraryId 或 revision 命中。会话顺序保持切换 → 可见性许可 → 登记表 → 统一标签目录 → 工作区，无锁跨 await。计数 prepare/finish 两次资源访问，中间独立读取，按需取目录；保留 reader 指针、data_version、workspace、safe、当地日期、时区和语言，以及交付前 lens 代次复核。
2. `session/browse.rs::browse_project` 锁内 browse_window，锁外 materialize、占位图和编码，再由许可和 confirm_page 复核。颜色 count 在锁外扫描，彩色墙未命中的 ranked 在窗口内。先把不可变池和 base 提出，锁外排名及叠摞，再在原证明成立时缓存。冷建池还持表锁，先量其占用。已有首屏饥饿重试，普通额外一次，颜色最多额外三次；后页过期不得偷偷换批。记录每次尝试，避免把重试之前的耗时误当纯锁等待。
3. `useWallPages.ts` 首次按视口，普通 PAGE=500，追读 1,000，常规 MAX_RELOAD=2,000，已知占位余量 100。深锚点可能越过常规上限，reload 先扫已显示卡片建 held，又扫描找锚点和分段 slice/filter/map。让卡片存储在追加时维护有界 ID/摞页位置和占位引用，切视角立即隔离。先测 2 万已加载卡片、锚点在第 15,001 张时的请求数；若补读支配首帧，再设计按已验证结果定位的窗口，保持选择、返回位置和失效重试。
4. 用运行日志的“浏览：等资源锁”“浏览：取快照”“浏览：排出结果”“浏览：读占位图”及前端 wallFirstPage 对齐同一次请求。另打点锁申请、进入、退出、SQLite run/VM step、索引构建、行数和 IPC 字节。耗时只报实测部分，下列核心基准不含 Tauri、React、GPU、并发锁等待或真实原图 I/O。

## 4. 可复现实验

均在 Linux x86_64 云机，CPU 配额 4 核，内存上限 16 GiB。前两轮与编译或测试共享机器，第三轮等全量与定向测试均已退出后串行运行三个驱动，短时调度噪声明显。以下以操作量和结果一致性为主，耗时只用于定位，非 Windows 真机承诺。代码在临时目录运行，仓库不增加基准依赖。

### 4.1 SQLite 与共享掩码

Python 3.12.14、SQLite 3.53.1，沿用 `1037_materialized_search.sql` 索引形状。在内存中顺序生成 10 万张、20 万条有效标签，每张各有一项十选一的 A 与 B，排除每八张中的一张。100 个不同组合逐项相等，计数和为 87,500。EXPLAIN 为 `SEARCH effective_tag_mat USING COVERING INDEX effective_tag_by_tag (tag_id=?)`。

|同一批 100 夹|索引查询|返回 ID|中位 ms|样本|
|---|---:|---:|---:|---:|
|每夹读两次|200|2,000,000|3714.88|5|
|批内每标签一次，含构建|20|200,000|395.86|11|
|已具备有效掩码，仅做交集计数|0|0|2.22|51|

冷批约 9.4 倍，热批约 1,673 倍。**这是 Python 取行和位运算内核对比**，刻意构造大量共享，未含目录、提交校验、查询变更和网络。现有整批计数缓存命中时甚至无需做交集。真正要验证的增益在查询变化、部分原子仍可复用或同批共用的场景。若 100 夹用 200 种不同标签，去重收益为零。若 100 夹共享同一标签，该标签的索引读取单独可降 100 倍。

<details>
<summary>Python 最小复现，直接运行</summary>

```python
import sqlite3, time, statistics
c = sqlite3.connect(':memory:')
c.executescript("""
CREATE TABLE effective_tag_mat(image_id TEXT,tag_id TEXT,PRIMARY KEY(image_id,tag_id)) WITHOUT ROWID;
CREATE INDEX effective_tag_by_tag ON effective_tag_mat(tag_id,image_id);
""")
N=100000
c.executemany('INSERT INTO effective_tag_mat VALUES (?,?)',
              ((str(i),str(t)) for i in range(N) for t in (i%10,10+i//10%10)))
sql='SELECT image_id FROM effective_tag_mat WHERE tag_id=?'
print(sqlite3.sqlite_version, list(c.execute('EXPLAIN QUERY PLAN '+sql,('1',))))
def read(t):
    data=bytearray(N//8)
    for (name,) in c.execute(sql,(str(t),)):
        i=int(name)
        data[i//8]|=1<<(i%8)
    return int.from_bytes(data,'little')
visible=int.from_bytes(bytes([0xfe])*(N//8),'little')
def batch(get):
    return [(get(a)&get(b)&visible).bit_count() for a in range(10) for b in range(10,20)]
def cold():
    d=list(map(read,range(20)))
    return batch(d.__getitem__)
d=list(map(read,range(20)))
for f,n in [(lambda:batch(read),5),(cold,11),(lambda:batch(d.__getitem__),51)]:
    assert f()==cold()
    dt=[]
    for _ in range(n):
        t=time.perf_counter()
        counts=f()
        dt.append(1e3*(time.perf_counter()-t))
    print(sum(counts),n,statistics.median(dt),min(dt),max(dt))
```

</details>

### 4.2 前端目标表

Node 24.22.3 直接导入仓库的 `scopeTargets`。同一棵不可变扁平树连读 200 次，模拟多个消费者反复取目标。每轮重新开 WeakMap，含首次构建，取 11 轮中位，前两轮预热。100 / 1,000 / 10,000 节点的原调用为 17.31 / 208.14 / 1,676.20 ms，复用后 0.067 / 0.861 / 6.258 ms。1,000 节点实测约 242 倍，遍历次数严格是 200 → 1。比值会随分配和 GC 波动。只读一次无此收益，只有两个消费者时最多省一次构建。它说明应把目标表挂到 mixedTree 的不可变结果上，不说明 React 一帧实际会调用 200 次。

<details>
<summary>仓库根目录执行 node --input-type=module，以下作为标准输入</summary>

```js
import {scopeTargets} from './src/library/smartFolderScope.ts'
import assert from 'node:assert/strict'
for(const n of [100,1000,10000]){
  const forest=Array.from({length:n},(_,i)=>({smart:true,id:String(i),name:'n'+i,children:[]}))
  function run(cached){
    const memo=new WeakMap()
    let sum=0
    const start=performance.now()
    for(let j=0;j<200;j++){
      let map=memo.get(forest)
      if(!map){
        map=scopeTargets(forest)
        if(cached)memo.set(forest,map)
      }
      sum+=map.get('smartFolder:'+j%n).path.length
    }
    return [performance.now()-start,sum]
  }
  const a=[],b=[]
  for(let k=0;k<13;k++){
    const [u,x]=run(false),[v,y]=run(true)
    assert.equal(x,y)
    if(k>1){a.push(u);b.push(v)}
  }
  const median=x=>x.sort((p,q)=>p-q)[5]
  console.log(n,median(a),median(b),median(a)/median(b))
}
```

</details>

### 4.3 智能文件夹核心实测

```sh
cargo run --release -p kinshoko-core --example smart_folder_workspace --locked
```

`crates/kinshoko-core/examples/smart_folder_workspace.rs` 固定 1 万、10 万图，4 个标签根，各带分级、普通夹、日期、链接四个范围依赖，安全开启，每页 120。冷计数 10 次，每次新建工作区，先取 status 再计时；热计数 50 次；每个夹首次打开和重复五次。自带断言检查 20 夹均非空且打开 total 等于计数。冷指工作区缓存，OS 页缓存未清。此例经 `Workspace` 直接调用，不能推导会话竞争。

Rust 1.100.1，release，实跑三轮，每轮重新生成库。下表除首次快照是单次外，均为 p50 / p95，单位 ms。冷计数只有 10 个样本，p95 即最大值。

|轮次与图数|首次快照|20 夹冷计数|20 夹热计数|首次打开|重复打开|
|---|---:|---:|---:|---:|---:|
|1 · 10000|1769.83|196.10 / 575.71|0.05 / 0.11|7.11 / 25.65|0.81 / 1.84|
|1 · 100000|4191.17|1656.39 / 2362.02|0.03 / 0.27|149.78 / 232.03|1.09 / 4.75|
|2 · 10000|667.32|153.06 / 757.69|0.05 / 0.55|15.69 / 63.26|1.90 / 7.14|
|2 · 100000|930.19|789.72 / 1133.62|0.05 / 0.10|79.19 / 208.42|0.73 / 5.43|
|3 · 10000|107.45|57.83 / 106.94|0.03 / 0.11|5.81 / 33.68|0.64 / 4.09|
|3 · 100000|854.76|744.87 / 870.88|0.03 / 0.09|80.86 / 96.74|0.89 / 2.23|

同一程序的冷热差说明结果复用有价值。不能用这个比值声称新方案的收益。首个快照还含初始化和同步，基准不是“点击到可见”的端到端时延。

### 4.4 多库交替访问的两层缓存

对同版本核心链接临时 Rust 驱动。4 库各 25,000 张，按例子 seed，序号是 5 的倍数时跨库共享 SHA，其余按库分开。开启安全模式。A、B 分别取 fixture-tag-0 和 fixture-tag-1 的 4 个候选作为组内任一，组间与一般分级求交，精确模式、不叠摞、每页 120。预热每组后重复 40 次，续页从 A 首屏的游标开始。builds 取 Workspace::browse_builds 差值，只统计重排，不能代替成员计算计数。

|请求|轮 1 p50 / p95 ms|轮 2 p50 / p95 ms|两轮各自重排次数|
|---|---:|---:|---:|
|A 连续后翻|0.80 / 2.69|0.76 / 2.55|未单列|
|重复 A 首屏|0.45 / 1.84|0.56 / 2.10|0 / 0|
|A/B 交替首屏|26.31 / 54.35|19.35 / 27.29|0 / 0|
|轮换 4 个单库|0.43 / 3.38|0.35 / 0.69|0 / 0|
|A 和 4 库轮换|36.29 / 72.29|29.71 / 46.98|40 / 40|

第三轮去掉并发测试后，A 续页 0.81 / 1.82 ms、重复 A 0.38 / 1.46 ms、A/B 交替 14.34 / 22.23 ms、四库轮换 0.24 / 0.62 ms、五位置轮换 24.47 / 32.45 ms，重排次数与前两轮相同。三轮首次 status 分别为 2.28、1.44、1.21 秒，A 均查到 21,916 张，首屏分别为 48.42、45.31、43.11 ms。三轮 A/B 的中位耗时是重复 A 的约 58、35、38 倍，重排均为零。结合每库单槽源码，优先做 PR 3 并加 membership_in 次数验证归因。还会有快照、版本和条件映射成本，不能把差值全部归于一个锁。五位置轮换则 40 次全部重排，符合大结果只留 4 项的逐出模式。先比较按字节限额保住最近主墙与按库窗口独立留存，再决定是否增容。

### 4.5 本版本翻译表、Search 和 ColorQuery

用表中 25,859 条构造词表，count=1+i%777，内置近似开启，无个人表。以下是两轮各自的中位数，单次初始化另标。模拟词表有意让每个条目都可见，不能视为用户图库分布。

|调用|第一轮|第二轮|
|---|---:|---:|
|首次 prepare_bundled，单次|95.27 ms|320.95 ms|
|再次获取共享表|0.030 µs|0.030 µs|
|Search::new，单次|49.77 ms|119.24 ms|
|首次“蓝发”候选含建索引，单次|108.15 ms|194.95 ms|
|热“蓝发”前 8 个候选|1.48 µs|1.64 µs|
|“蓝发”文本条件完整展开|3.82 ms|1.52 ms|
|对末 100 个 ID 逐个线性找下标|20.77 ms|25.90 ms|
|建一次 HashMap|3.36 ms|5.00 ms|
|同样 100 个 ID 查已建表|3.28 µs|3.42 µs|
|颜色 10 万行一次计数|4.76 ms|2.76 ms|
|同条件命中并稳定排序|5.07 ms|2.82 ms|
|相同颜色条件独立扫描 16 次|72.68 ms|65.93 ms|

第三轮微基准中，首次准备翻译表 220.36 ms、建 Search 67.72 ms、首候选 101.69 ms。热“蓝发”候选 1.07 µs，全文本解析 2.10 ms。100 项线性查找 33.75 ms，建表 4.60 ms 后查找 2.22 µs。颜色扫描 3.04 ms、排名 3.52 ms、16 次计数 58.74 ms。

ID 微基准对 VocabularyTag 做相同的 position 和查表，核对下标和。它隔离的是循环，非改造过的 Search。第一轮即使算上建表，整批也只有约 6 倍；跨请求复用才有百倍空间。候选与文字展开输出不同，不能相除当作优化。颜色输入为 64 张左右分色的 32×32 PNG 取色后循环到 10 万行，一项 all、一项 any、中等容差，命中 43,764，实测紧凑行 80 B。16 次同条件是评估去重上限的压力例，16 个不同条件不能照搬。

<details>
<summary>复跑 4.4 与 4.5 的 Rust 驱动</summary>

在临时检出的 v1.3.1 副本中运行。多库驱动沿用 examples/smart_folder_workspace.rs 中的 imports、seed 和 stats（可去掉 SmartFolderEdit、SmartFolderScope 和 BTreeMap 三个未使用的导入），只把从 fn run 起的部分替换为下面的 main，另存为 crates/kinshoko-core/examples/domain2_multi.rs。第二段单独另存为同目录 domain2_micro.rs。分别执行 `cargo run --release --locked -p kinshoko-core --example domain2_multi` 和 `cargo run --release --locked -p kinshoko-core --example domain2_micro`。实测在仓库外用 rustc 2024、opt-level 3、thin LTO 链接上述 cargo 构建的同一组 rlib。实际测量与此处格式化后的复现代码共用同一逻辑。

```rust
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let tmp = tempfile::tempdir()?;
    let app = tmp.path().join("app");
    let mut device = DeviceLibraries::open(&app)?;
    let mut catalog = TagCatalog::open(&app)?;
    let mut libs = vec![];
    for k in 0..4 {
        let root = tmp.path().join(format!("lib{k}"));
        let lib = device.create(&root, &format!("lib{k}"))?;
        let mut folders = vec![];
        for i in 0..4 {
            folders.push(lib.create_folder(&format!("f{i}"), None)?);
        }
        let db = root.join("library.sqlite");
        seed(&db, 25000, &folders)?;
        Connection::open(&db)?.execute(
            "UPDATE image SET sha256=printf('%064x',seq+?1) WHERE seq%5<>0",
            [k * 25000],
        )?;
        catalog.synchronize(&lib)?;
        libs.push(lib.info().id);
    }
    let mut w = Workspace::open(&app)?;
    let t = Instant::now();
    w.status(&device, &mut catalog, true)?;
    println!("status {:?}", t.elapsed());
    let builtin = kinshoko_core::approx::BuiltinApproxTable::bundled();
    let mut queries = vec![];
    for i in 0..2 {
        let name = format!("fixture-tag-{i}");
        let tags = w.candidates(&device, &mut catalog, &name, "en", 16, true, &builtin)?;
        let any = tags
            .iter()
            .map(|hit| TermInput::Tag {
                id: hit.tag.id.clone(),
                dismissed: vec![],
            })
            .collect::<Vec<_>>();
        println!("{} candidates", any.len());
        assert!(!any.is_empty());
        let x = SearchInput {
            conditions: vec![
                ConditionInput { any, negate: false },
                ConditionInput {
                    any: vec![TermInput::Rating {
                        ratings: vec![ContentRating::General],
                    }],
                    negate: false,
                },
            ],
            exact: true,
        };
        let tree = w.resolve(&device, &mut catalog, &x, "en", true, &builtin)?;
        queries.push(WorkspaceQuery {
            conditions: tree,
            limit: 120,
            ..Default::default()
        });
    }
    let mut q = queries[0].clone();
    let mut pages = vec![];
    let t = Instant::now();
    let first = w.browse(&device, &mut catalog, &q, true)?;
    println!("first {:?} total={}", t.elapsed(), first.total);
    q.cursor = first.next_cursor;
    for _ in 0..40 {
        assert!(q.cursor.is_some());
        let t = Instant::now();
        let p = w.browse(&device, &mut catalog, &q, true)?;
        pages.push(t.elapsed());
        q.cursor = p.next_cursor;
    }
    stats("paged", &mut pages);
    for lib in &libs {
        queries.push(WorkspaceQuery {
            scope: WorkspaceScope::Library {
                library_id: lib.clone(),
                scope: Default::default(),
            },
            limit: 120,
            ..Default::default()
        });
    }
    for (label, indices) in [
        ("A", &[0usize][..]),
        ("AB", &[0, 1]),
        ("libs", &[2, 3, 4, 5]),
        ("A+libs", &[0, 2, 3, 4, 5]),
    ] {
        for &i in indices {
            w.browse(&device, &mut catalog, &queries[i], true)?;
        }
        let before = w.browse_builds();
        let mut ts = vec![];
        for &i in indices.iter().cycle().take(40) {
            let t = Instant::now();
            let p = w.browse(&device, &mut catalog, &queries[i], true)?;
            ts.push(t.elapsed());
            assert_eq!(p.cards.len(), 120);
        }
        stats(label, &mut ts);
        println!("builds {}", w.browse_builds() - before);
    }
    Ok(())
}
```

```rust
use kinshoko_core::{approx::BuiltinApproxTable, library::*, search::*};
use std::{collections::HashMap, hint::black_box as bb, time::Instant};
fn measure<T>(label: &str, n: usize, mut f: impl FnMut() -> T) {
    drop(bb(f()));
    let mut us = Vec::new();
    for _ in 0..n {
        let t = Instant::now();
        drop(bb(f()));
        us.push(t.elapsed().as_nanos() as f64 / 1e3);
    }
    us.sort_by(f64::total_cmp);
    println!(
        "{label}: {:.3}/{:.3} us",
        us[(n - 1) / 2],
        us[(95 * n).div_ceil(100) - 1]
    );
}
fn main() {
    let t = Instant::now();
    let data = TagTranslations::prepare_bundled();
    println!("prepare {:?}, {} entries", t.elapsed(), data.entries.len());
    measure("prepare warm", 101, TagTranslations::prepare_bundled);
    let v = Vocabulary {
        revision: 1,
        safe_mode: false,
        safe_mode_scope: SafeModeScope::Sensitive,
        personal_approx: vec![],
        tags: data
            .entries
            .iter()
            .enumerate()
            .map(|(i, e)| VocabularyTag {
                id: format!("tag-{i:05}"),
                namespace: e.namespace,
                count: 1 + (i % 777) as u32,
                external: vec![e.external.clone()],
                aliases: e.aliases.clone(),
                source_names: vec![],
                names: e
                    .names
                    .iter()
                    .map(|(l, n)| LocalizedName {
                        lang: l.clone(),
                        name: n.clone(),
                    })
                    .collect(),
            })
            .collect(),
    };
    let approx = BuiltinApproxTable::bundled();
    let t = Instant::now();
    let s = Search::new(&v, &approx);
    println!("build {:?}", t.elapsed());
    let t = Instant::now();
    bb(s.candidates("蓝发", "zh-CN", 8));
    println!("first {:?}", t.elapsed());
    let input = |term| SearchInput {
        exact: false,
        conditions: vec![ConditionInput {
            any: vec![term],
            negate: false,
        }],
    };
    for w in ["蓝发", "蓝", "不存在的测试词"] {
        measure(w, 101, || s.candidates(bb(w), "zh-CN", 8));
        let x = input(TermInput::Text {
            text: w.into(),
            dismissed: vec![],
        });
        measure("text resolve", 51, || s.resolve(bb(&x), "zh-CN"));
    }
    let keys: Vec<_> = v
        .tags
        .iter()
        .rev()
        .take(100)
        .map(|e| e.id.clone())
        .collect();
    let x = input(TermInput::Tag {
        id: keys[0].clone(),
        dismissed: vec![],
    });
    measure("last resolve", 101, || s.resolve(bb(&x), "zh-CN"));
    let build = || {
        v.tags
            .iter()
            .enumerate()
            .map(|(i, e)| (e.id.as_str(), i))
            .collect::<HashMap<_, _>>()
    };
    measure("build map", 31, build);
    let m = build();
    let linear = || {
        keys.iter()
            .map(|id| v.tags.iter().position(|e| e.id == *bb(id)).unwrap())
            .sum::<usize>()
    };
    let indexed = || keys.iter().map(|id| m[bb(id.as_str())]).sum::<usize>();
    assert_eq!(linear(), indexed());
    measure("100 linear", 31, linear);
    measure("100 indexed", 101, indexed);
    let mut rows = vec![];
    for i in 0..64u8 {
        let mut buf = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_fn(32, 32, |x, _| {
            image::Rgb(if x < 16 {
                [220, 30, 40]
            } else {
                [i * 4, 80, 220]
            })
        })
        .write_to(&mut buf, image::ImageFormat::Png)
        .unwrap();
        rows.push(CompactPaletteRow::from(
            &extract_palette(buf.get_ref()).unwrap(),
        ));
    }
    let cards: Vec<_> = rows.into_iter().cycle().take(100000).collect();
    let q = ColorQuery::grouped(&[[220, 30, 40]], &[[0, 80, 220]], ColorTolerance::Medium).unwrap();
    println!(
        "row {} hits {}",
        std::mem::size_of::<CompactPaletteRow>(),
        q.scan(&cards).count()
    );
    measure("100k scan", 31, || q.scan(bb(&cards)).count());
    measure("100k rank", 31, || {
        let mut hits: Vec<_> = q.scan(bb(&cards)).collect();
        hits.sort_by(|(_, a), (_, b)| b.total_cmp(a));
        hits
    });
    measure("16 scans", 11, || {
        (0..16)
            .map(|_| bb(&q).scan(bb(&cards)).count())
            .sum::<usize>()
    });
}
```

</details>

## 5. 可直接拆票的顺序

每个 PR 在相同输入下先加能区分错误行为的测试，记录旧实现计数，再替换并删旧路径。只在过渡期做小样本双算，正式版本保留独立小数据对照测试，避免生产长期并行两套。以下门槛是提议值。

|PR 与依赖|一次交付|验收及退路|
|---|---|---|
|1 · 快照内标签反查，独立|在 `vocabulary::local_tree` 旁构建一次按库分桶的映射，分别给 scope 打开、counts、browse 使用。按需建，保留原始与投影 ID，增加构建计数|同一快照 100 个标签夹至多各建一次原始和可见映射。安全切换、合并后旧 ID、重连与零张预置逐项对齐。峰值过高则只做批内共享|
|2 · 同库计数，接 1|先让计数复用一个读事务、live 与可见掩码，再让共享祖先及标签只算一次。限密集、无文字条件，其他用既有匹配|100 个两标签组合只读 20 个不同倒排。与逐夹非叠摞 total 全等。并发改范围、禁用后再启用安全模式、跨日、替换同 ID reader 均拒旧值。超预算分块或退回逐树|
|3 · A/B 切换，独立|仅扩展 `provider::tracked_matches` 的单槽为有字节上限的两个槽，版本不变时复用成员与指纹，暂不改游标格式|4 库 A/B 交替 40 次，预热后 membership_in 零新增，PRAGMA 与最终确认保留。导入、无关写、换库同修订、离线再接入、游标失效符合旧行为。回退容量 1|
|4 · 单库挑标签，接 1|快照内复用可见词表和 Search，给重复输入建索引，复用已建立的 ID 下标|单库连输 10 次构建至多一次。与扫描逐项比 rank、via、count、名称、来源。一次性小表保持 scan。无净收益放弃索引部分|
|5 · 文件夹归属，独立|核心按库批查普通 ID，编辑时传显式 owner，迁移所有 searchTreeMirror 调用，删除 TS 删补条件|8×100 降至 8 次成员查库，普通歧义与编辑本库分别通过。先加可选字段和绑定，再迁调用，回退调用方即可|
|6 · 统一规则，接 2、5|抽一个条件组编译结果，SQL / compact 消费同组；独立将常见标签改为共用范围和候选首三张|随机树含空组、失效引用、取反、时区、稀疏 seq，比较 ID、指纹和次序。常见标签不足 6 个及相近重叠对齐。失败按组回退 SQL|
|7 · 颜色计数，独立|规范化同批 filters，聚合同位置并还原原序。试点池内保守倒排。单独一票将墙排名移到锁外|相同 16 项只评分一次。对 1–6 色、重复、宽窄、旧批次逐位比 score 和排名。高命中率回退顺扫，写入竞争下不得泄漏旧帧|
|8 · 范围与预览，接 5|同一混合树共享目标表，按键订阅、局部失效。随后把对话框与顶栏接同一条件摘要|同一 forest 200 次读建一次表，新引用立即重建，关闭功能零查询。对照同 ID 跨库、撤销、错误重试和焦点。可单撤 memo|
|9 · 查找返回，接 5、7|先归并 tree 状态与查询键，再统一墙首、续页参数及锚点查找。候选读取单独迁移|切视角迟到响应不可见，恢复不多发无条件页，取消不误写，分页不跳。按入口回退，保留 mirror 守卫|
|10 · 导入分享，接 5|按来源分票，先 Pixiv 占用预取，再共享保存行及分享依赖遍历，最后统一 Eagle 损失报告|复制旧库回放迁移，比较原始 JSON、名称优先级、来源、回执、隐私遗漏与导出再入。只改代码，不降 user_version|
|11 · 第二轮，接以上实测|按剩余差额逐项审查颜色绘制、查找布局、标签面板和目录交互，逐票算净行数|第一轮净减 3,179，距 50% 还差 5,530。无可替代的行为不删。真实窗口录制与交互回归通过才能兑现|

**验证矩阵**。1/4/8 库，1 万/10 万/100 万行，重复率 0/20/80%，20/100/500 个智能夹，链深 1/10/100。分别跑空、标签交并否、文本与链接、分组与色卡、回收站、叠摞、首屏与第 40 页。固定种子，冷启动、暖进程冷查询、稳定复用、切换与后台导入分开。每轮记录结果 ID 序列、来源、total/images、游标继续性、张数、峰值 RSS、SQL run/行数、等待及持锁 p50/p95/p99。短样本不报 p99。至少 30 个独立冷样本、200 个热样本再做门禁。建议同机 p95 回退超过 5% 或常驻内存上升超过 10% 先复测再合入。即使某段快 100 倍，若原来只占首帧 60%，整帧理论也只有 1/(0.4+0.6/100) ≈ 2.46 倍。

```sh
npm run check -- App.smart-folders App.search App.tag-search App.colors App.folder-directory Wall.paging
npm run check -- --rust-only --test integration smart_folders
npm run check -- --rust-only --test integration pixiv_tags
npm run check -- --rust-only --test integration palette_query
npm run check -- --rust
```

每次按改动选择对应过滤器并确认用例数大于零。涉及命令先重新生成 bindings，保留 command_registry、CommandError、errorText 与镜像守卫。跨入口执行 [清单](../agents/cross-entry-checklist.md)。界面改动需要 Windows WebView2 真机复核。以上为实施票的验证计划。

本次文档验证已复算附录、运行上述三轮 Rust 驱动并检查文档代码块。全量 `npm run check` 的 typecheck、命令名与 Biome 完成，Vitest 出现失败标记后因时限中断（130），无完整归因。单独运行 `npm run check -- App.folder-directory.return smartFolderScope.guard colorSearch.test useSearchTree.test --maxWorkers=1` 通过 43/43，不代表全套通过。

## 附录 · 可核对的路径清单

路径前缀 C/ = `crates/kinshoko-core/src/`，T/ = `crates/kinshoko-core/tests/`，R/ = `src-tauri/src/`，F/ = `src/`。每行依次是模块、路径、生产旧/增/删/现、测试旧/增/删/现。主账 159 个新文件（生产 +13,584、测试 +15,803），129 个既有文件（生产 +3,825、测试 +3,046）。X 与 Y 在尾部独立列出。对照文件还包括跨模块成组移动的测试和共享定义。

```sh
git diff --no-renames --diff-algorithm=myers --numstat v1.2.3 v1.3.1 -- '*.rs' '*.ts' '*.tsx'
git diff --no-renames --diff-algorithm=myers -U0 v1.2.3 v1.3.1 -- crates/kinshoko-core/src/library/tags/read.rs
```

复核时按清单选路径，`git show 标签:路径` 读两个端点。T、tests 目录、tests.rs、`*_tests.rs`、.test. 和 .fixtures. 整文件算测试。其余 Rust 按独立的 `#[cfg(test)]`、`#[test]` 到同缩进项的右花括号或分号标记测试，含声明与测试钩子，重叠只算一次。其余行归生产。按 -U0 每块的旧行号给删除归类、新行号给新增归类。逐行校验生产、测试各自“旧 + 增 − 删 = 现”，两类增删之和再与 numstat 对照。此法只适用于本清单中的写法。

<details>
<summary>展开 450 个路径的机器可读底账</summary>

```text
group path prod_old prod_add prod_del prod_now test_old test_add test_del test_now
A C/library/smart_folders.rs 0 476 0 476 0 0 0 0
A C/library/smart_folders/query.rs 0 265 0 265 0 0 0 0
A C/library/smart_folders/scope.rs 0 182 0 182 0 0 0 0
A C/library/smart_folders/share.rs 0 189 0 189 0 0 0 0
A C/workspace/browse/common_tags.rs 0 149 0 149 0 2 0 2
A C/workspace/browse/common_tags/tests.rs 0 0 0 0 0 430 0 430
A C/workspace/smart_folders.rs 0 378 0 378 0 4 0 4
A C/workspace/smart_folders/tests.rs 0 0 0 0 0 889 0 889
A R/library/smart_folders.rs 0 192 0 192 0 0 0 0
A T/smart_folders.rs 0 0 0 0 0 882 0 882
B C/library/eagle/smart_folders.rs 0 128 0 128 0 0 0 0
B C/library/eagle/smart_folders/rules.rs 0 446 0 446 0 29 0 29
B C/library/eagle/smart_folders/storage.rs 0 244 0 244 0 0 0 0
B C/library/share_package/smart_folders.rs 0 463 0 463 0 0 0 0
B C/library/share_package/tests/smart_folders.rs 0 0 0 0 0 782 0 782
B F/App.eagle-smart-folders.test.tsx 0 0 0 0 0 205 0 205
B F/library/EagleSmartFolderReport.test.tsx 0 0 0 0 0 214 0 214
B F/library/EagleSmartFolderReport.tsx 0 214 0 214 0 0 0 0
B F/library/eagleRuleText.test.ts 0 0 0 0 0 62 0 62
B F/library/eagleRuleText.ts 0 118 0 118 0 0 0 0
B F/library/useEagleReconversion.ts 0 18 0 18 0 0 0 0
B F/state/eagleSmartFolders.test.ts 0 0 0 0 0 14 0 14
B F/state/eagleSmartFolders.ts 0 67 0 67 0 0 0 0
B T/eagle_smart_folders.rs 0 0 0 0 0 462 0 462
B T/eagle_smart_folders/reimport.rs 0 0 0 0 0 201 0 201
C F/App.smart-folders-edit.test.tsx 0 0 0 0 0 328 0 328
C F/App.smart-folders-move.test.tsx 0 0 0 0 0 173 0 173
C F/App.smart-folders-new.test.tsx 0 0 0 0 0 568 0 568
C F/App.smart-folders-polish.test.tsx 0 0 0 0 0 233 0 233
C F/App.smart-folders-reveal.test.tsx 0 0 0 0 0 94 0 94
C F/App.smart-folders-strip.test.tsx 0 0 0 0 0 223 0 223
C F/App.smart-folders.fixtures.ts 0 0 0 0 0 247 0 247
C F/App.smart-folders.gate.test.tsx 0 0 0 0 0 51 0 51
C F/App.smart-folders.test.tsx 0 0 0 0 0 305 0 305
C F/ipc/smartFolders.ts 0 55 0 55 0 0 0 0
C F/library/SidebarMenus.smart.test.tsx 0 0 0 0 0 34 0 34
C F/library/SmartFolderDialog.tsx 0 453 0 453 0 0 0 0
C F/library/SmartFolderOutcome.test.tsx 0 0 0 0 0 133 0 133
C F/library/SmartFolderOutcome.tsx 0 382 0 382 0 0 0 0
C F/library/SmartFolderQuery.tsx 0 69 0 69 0 0 0 0
C F/library/SmartFolderRow.tsx 0 177 0 177 0 0 0 0
C F/library/smartFolderMove.ts 0 19 0 19 0 0 0 0
C F/library/smartFolderPolish.styles.test.ts 0 0 0 0 0 72 0 72
C F/library/smartFolderScope.guard.test.ts 0 0 0 0 0 44 0 44
C F/library/smartFolderScope.ts 0 28 0 28 0 0 0 0
C F/library/smartFolderStrip.styles.test.ts 0 0 0 0 0 121 0 121
C F/library/smartFolderTree.tsx 0 397 0 397 0 0 0 0
C F/library/useSmartFolderScope.ts 0 23 0 23 0 0 0 0
C F/state/smartFolders.test.ts 0 0 0 0 0 76 0 76
C F/state/smartFolders.ts 0 110 0 110 0 0 0 0
C F/workspace/SmartFolderTopbar.tsx 0 126 0 126 0 0 0 0
C F/workspace/useSmartFolders.ts 0 232 0 232 0 0 0 0
D C/library/eagle_tags.rs 445 26 26 445 0 0 0 0
D C/library/eagle_tags/artist.rs 0 173 0 173 0 0 0 0
D C/library/eagle_tags/vocabulary.rs 242 8 2 248 0 0 0 0
D C/library/source_names.rs 118 90 7 201 37 73 0 110
D C/library/subscription_import.rs 103 67 11 159 0 41 0 41
D C/library/subscription_import/upgrade.rs 0 170 0 170 0 0 0 0
D C/library/subscription_import/work_tags.rs 0 207 0 207 0 0 0 0
D C/library/tag_api.rs 294 20 11 303 0 16 0 16
D C/library/tag_definitions.rs 204 53 0 257 0 0 0 0
D C/library/tags.rs 383 106 33 456 0 0 0 0
D C/library/tags/identity.rs 0 138 0 138 0 0 0 0
D C/library/tags/names.rs 349 2 18 333 0 0 0 0
D C/library/tags/read.rs 397 113 42 468 67 62 0 129
D C/library/tags/write.rs 357 27 5 379 0 0 0 0
D C/subscription/pixiv/parse.rs 116 23 6 133 54 23 2 75
D C/tag_catalog.rs 412 2 1 413 0 0 0 0
D C/tag_catalog/names.rs 515 22 82 455 3 0 0 3
D C/tag_catalog/names/inspection.rs 0 71 0 71 0 0 0 0
D C/tag_catalog/portable.rs 174 33 13 194 0 0 0 0
D C/tag_catalog/preset.rs 116 2 2 116 0 0 0 0
D C/tag_catalog/sync.rs 281 2 2 281 2 0 0 2
D C/tag_catalog/views.rs 218 35 3 250 24 0 0 24
D C/tagging/interpret.rs 46 2 2 46 0 35 0 35
D T/catalog_name_defaults.rs 0 0 0 0 0 185 0 185
D T/catalog_source_names.rs 0 0 0 0 187 1 1 187
D T/eagle_source_names.rs 0 0 0 0 526 11 5 532
D T/eagle_source_names/artist.rs 0 0 0 0 0 206 0 206
D T/eagle_tag_collisions.rs 0 0 0 0 140 1 0 141
D T/eagle_tag_mapping.rs 0 0 0 0 338 31 0 369
D T/pixiv_tags.rs 0 0 0 0 0 502 0 502
D T/pixiv_tags/identity.rs 0 0 0 0 0 206 0 206
D T/tag_catalog.rs 0 0 0 0 643 4 113 534
D T/tag_catalog/identity_reads.rs 0 0 0 0 0 114 0 114
D T/tag_names/mod.rs 0 0 0 0 295 1 0 296
D T/tagging_commit/model_artists.rs 0 0 0 0 0 113 0 113
D T/tags.rs 0 0 0 0 577 1 0 578
D T/translations.rs 0 0 0 0 244 48 7 285
E C/search.rs 427 74 121 380 2 0 0 2
E C/search/terms.rs 0 163 0 163 0 0 0 0
E C/search/tests.rs 0 0 0 0 324 25 0 349
E C/workspace/search_index.rs 119 171 27 263 0 0 0 0
E C/workspace/snapshot/tag_facts.rs 207 10 2 215 0 0 0 0
E C/workspace/vocabulary.rs 363 167 18 512 2 0 0 2
E C/workspace/vocabulary/candidates.rs 0 87 0 87 0 0 0 0
E C/workspace/vocabulary/count.rs 288 47 0 335 6 0 0 6
E C/workspace/vocabulary/projection.rs 0 115 0 115 0 0 0 0
E C/workspace/vocabulary/tests/aggregation.rs 0 0 0 0 373 54 0 427
E T/approx_search.rs 0 0 0 0 270 2 2 270
E T/catalog_approx.rs 0 0 0 0 502 3 0 505
E T/catalog_approx_judgments.rs 0 0 0 0 246 1 0 247
E T/catalog_groups.rs 0 0 0 0 627 1 0 628
E T/catalog_visibility.rs 0 0 0 0 262 1 0 263
E T/search.rs 0 0 0 0 317 1 0 318
E T/workspace_folders/search_terms.rs 0 0 0 0 0 70 0 70
E T/workspace_image_sets.rs 0 0 0 0 250 139 0 389
E T/workspace_image_sets/aliases.rs 0 0 0 0 0 317 0 317
E T/workspace_image_sets/projection.rs 0 0 0 0 0 186 0 186
E T/workspace_synonym_queries.rs 0 0 0 0 191 85 0 276
E T/workspace_tag_labels.rs 0 0 0 0 130 107 0 237
F C/library/filter.rs 394 47 6 435 26 0 0 26
F C/library/filter/compact.rs 158 35 1 192 0 0 0 0
F C/library/filter/compact_tests.rs 0 0 0 0 314 92 0 406
F C/library/filter/rating_index.rs 288 27 10 305 0 0 0 0
F C/library/provider.rs 465 48 2 511 20 0 0 20
F C/library/provider/facts.rs 431 44 0 475 37 0 0 37
F C/library/provider/rows.rs 154 6 3 157 30 0 0 30
F C/library/types/browse.rs 227 19 11 235 0 0 0 0
F C/session/browse.rs 111 21 15 117 0 0 0 0
F C/workspace/browse.rs 355 77 15 417 0 0 0 0
F C/workspace/browse/colors.rs 0 315 0 315 0 0 0 0
F C/workspace/browse/matches.rs 286 98 47 337 0 0 0 0
F C/workspace/browse/pack.rs 121 1 0 122 53 6 1 58
F C/workspace/browse/page.rs 177 32 5 204 0 0 0 0
F C/workspace/browse/result.rs 344 107 15 436 0 0 0 0
F C/workspace/browse/result/frozen.rs 167 9 7 169 0 0 0 0
F C/workspace/types.rs 136 113 3 246 0 7 0 7
F C/workspace/wall_index/chunk.rs 147 3 0 150 2 0 0 2
F R/library/workspace.rs 530 60 1 589 6 0 0 6
F T/browse_cursor.rs 0 0 0 0 454 1 0 455
F T/workspace_folders.rs 0 0 0 0 503 34 0 537
F T/workspace_paging.rs 0 0 0 0 547 1 0 548
F T/workspace_paging/durable.rs 0 0 0 0 405 295 0 700
G C/library/palette/grouped.rs 0 237 0 237 0 0 0 0
G C/library/palette/mod.rs 0 190 0 190 0 2 0 2
G C/library/palette/oklab.rs 0 62 0 62 0 40 0 40
G C/library/palette/query.rs 0 391 0 391 0 3 0 3
G C/library/palette/query_tests.rs 0 0 0 0 0 725 0 725
G C/library/palette/spread.rs 0 64 0 64 0 0 0 0
G C/library/palette/tests.rs 0 0 0 0 0 317 0 317
G C/palette_table.rs 0 98 0 98 0 44 0 44
G C/session/colors.rs 0 199 0 199 0 0 0 0
G R/library/colors.rs 0 116 0 116 0 2 0 2
G R/library/colors/tests.rs 0 0 0 0 0 149 0 149
G T/palette_query.rs 0 0 0 0 0 931 0 931
H F/App.colors.test.tsx 0 0 0 0 0 329 0 329
H F/colors/ColorChips.tsx 0 88 0 88 0 0 0 0
H F/colors/ColorEmpty.tsx 0 39 0 39 0 0 0 0
H F/colors/ColorPanel.tsx 0 236 0 236 0 0 0 0
H F/colors/ColorStrip.tsx 0 97 0 97 0 0 0 0
H F/colors/ColorZone.tsx 0 82 0 82 0 0 0 0
H F/colors/Dab.tsx 0 62 0 62 0 0 0 0
H F/colors/DropTag.tsx 0 66 0 66 0 0 0 0
H F/colors/FindRow.test.tsx 0 0 0 0 0 229 0 229
H F/colors/FindRow.tsx 0 138 0 138 0 0 0 0
H F/colors/PaletteNotice.tsx 0 37 0 37 0 0 0 0
H F/colors/Ruler.tsx 0 416 0 416 0 0 0 0
H F/colors/Trays.tsx 0 169 0 169 0 0 0 0
H F/colors/colorFind.ts 0 16 0 16 0 0 0 0
H F/colors/colorSearch.test.ts 0 0 0 0 0 109 0 109
H F/colors/colorSearch.ts 0 120 0 120 0 0 0 0
H F/colors/colors.fixtures.ts 0 0 0 0 0 114 0 114
H F/colors/eyedrop.test.ts 0 0 0 0 0 50 0 50
H F/colors/eyedrop.ts 0 91 0 91 0 0 0 0
H F/colors/mark.ts 0 391 0 391 0 0 0 0
H F/colors/names.ts 0 14 0 14 0 0 0 0
H F/colors/naming.ts 0 78 0 78 0 0 0 0
H F/colors/oklab.ts 0 77 0 77 0 0 0 0
H F/colors/paint.test.ts 0 0 0 0 0 105 0 105
H F/colors/paper.ts 0 9 0 9 0 0 0 0
H F/colors/pixels.ts 0 109 0 109 0 0 0 0
H F/colors/reach.ts 0 53 0 53 0 0 0 0
H F/colors/rulerLayout.test.ts 0 0 0 0 0 147 0 147
H F/colors/rulerLayout.ts 0 172 0 172 0 0 0 0
H F/colors/useColorCounts.ts 0 81 0 81 0 0 0 0
H F/colors/useColorSearch.ts 0 54 0 54 0 0 0 0
H F/colors/useDraft.ts 0 39 0 39 0 0 0 0
H F/colors/useWallPick.tsx 0 102 0 102 0 0 0 0
H F/colors/wash.ts 0 367 0 367 0 0 0 0
H F/ipc/colors.test.ts 0 0 0 0 0 84 0 84
H F/ipc/colors.ts 0 69 0 69 0 0 0 0
H F/state/colors.ts 0 63 0 63 0 0 0 0
H F/workspace/useWorkspaceColors.ts 0 164 0 164 0 0 0 0
I F/App.folder-directory.fixtures.ts 0 0 0 0 0 120 0 120
I F/App.folder-directory.race.test.tsx 0 0 0 0 0 257 0 257
I F/App.folder-directory.residue.test.tsx 0 0 0 0 0 125 0 125
I F/App.folder-directory.return.test.tsx 0 0 0 0 0 449 0 449
I F/App.folder-directory.test.tsx 0 0 0 0 0 265 0 265
I F/App.folder-directory.workspace-update.test.tsx 0 0 0 0 0 79 0 79
I F/App.search.test.tsx 0 0 0 0 321 198 1 518
I F/App.topbar-fold.test.tsx 0 0 0 0 0 156 0 156
I F/library/FolderDirectory.tsx 0 100 0 100 0 0 0 0
I F/library/workspaceDirectoriesMirror.test.ts 0 0 0 0 66 106 2 170
I F/library/workspaceDirectoriesMirror.ts 44 106 8 142 0 0 0 0
I F/search/AddSimilar.test.tsx 0 0 0 0 0 113 0 113
I F/search/AddSimilar.tsx 81 7 5 83 0 0 0 0
I F/search/ScopeTermName.tsx 0 87 0 87 0 0 0 0
I F/search/SearchBox.narrow.test.tsx 0 0 0 0 104 37 0 141
I F/search/SearchBox.summary.test.tsx 0 0 0 0 0 320 0 320
I F/search/SearchBox.tsx 326 220 33 513 0 0 0 0
I F/search/SharedPersonalApproxSettings.tsx 181 14 34 161 0 0 0 0
I F/search/TagGroupPicker.test.tsx 0 0 0 0 223 5 1 227
I F/search/TagGroupPicker.tsx 162 48 51 159 0 0 0 0
I F/search/TermView.tsx 110 4 4 110 0 0 0 0
I F/search/candidateEntries.guard.test.ts 0 0 0 0 0 237 0 237
I F/search/fitChips.test.ts 0 0 0 0 21 59 2 78
I F/search/fitChips.ts 54 91 5 140 0 0 0 0
I F/search/fitLead.test.ts 0 0 0 0 0 46 0 46
I F/search/fitLead.ts 0 57 0 57 0 0 0 0
I F/search/tagOptions.tsx 23 42 0 65 0 0 0 0
I F/search/termResolution.test.ts 0 0 0 0 0 37 0 37
I F/search/termResolution.ts 29 12 0 41 0 0 0 0
I F/search/useCandidates.ts 117 47 72 92 0 0 0 0
I F/state/search.ts 44 26 3 67 0 0 0 0
I F/workspace/LibraryWorkspace.scope.test.ts 0 0 0 0 14 112 2 124
I F/workspace/SearchLead.test.tsx 0 0 0 0 0 157 0 157
I F/workspace/SearchLead.tsx 0 310 0 310 0 0 0 0
I F/workspace/WallEmptyAction.test.tsx 0 0 0 0 52 30 2 80
I F/workspace/WallEmptyAction.tsx 48 70 3 115 0 0 0 0
I F/workspace/WorkspaceTopbar.tsx 178 264 63 379 0 0 0 0
I F/workspace/useFoldedSearch.test.tsx 0 0 0 0 0 69 0 69
I F/workspace/useFoldedSearch.ts 0 115 0 115 0 0 0 0
I F/workspace/useFolderJump.ts 0 347 0 347 0 0 0 0
I F/workspace/useSearchReturn.ts 0 97 0 97 0 0 0 0
I F/workspace/useSearchTree.test.ts 0 0 0 0 113 101 14 200
I F/workspace/useSearchTree.ts 75 53 24 104 0 0 0 0
I F/workspace/useWorkspaceScope.ts 0 81 0 81 0 0 0 0
I F/workspace/useWorkspaceView.ts 0 36 0 36 0 0 0 0
J F/App.tag-search.test.tsx 0 0 0 0 0 309 0 309
J F/library/EagleTagStep.test.tsx 0 0 0 0 163 181 8 336
J F/library/EagleTagStep.tsx 204 55 32 227 0 0 0 0
J F/library/ImageSetTags.tsx 0 65 0 65 0 0 0 0
J F/library/PrimaryTags.tsx 0 50 0 50 0 0 0 0
J F/library/SharedTagGroupsSettings.tsx 64 8 56 16 0 0 0 0
J F/library/SharedTags.tsx 0 83 0 83 0 0 0 0
J F/library/TagAliasEditor.test.tsx 0 0 0 0 77 21 8 90
J F/library/TagAliasEditor.tsx 112 9 16 105 0 0 0 0
J F/library/TagGroupsPane.focus.test.tsx 0 0 0 0 98 18 0 116
J F/library/TagGroupsPane.pick.test.tsx 0 0 0 0 56 153 3 206
J F/library/TagGroupsPane.tsx 202 16 22 196 0 0 0 0
J F/library/TagGroupsRow.tsx 318 15 11 322 0 0 0 0
J F/library/TagGroupsRows.tsx 109 13 8 114 0 0 0 0
J F/library/TagIdentityPanel.test.tsx 0 0 0 0 390 70 6 454
J F/library/TagIdentityPanel.tsx 261 97 91 267 0 0 0 0
J F/library/TagNamePanel.test.tsx 0 0 0 0 263 111 1 373
J F/library/TagNamePanel.tsx 472 117 102 487 0 0 0 0
J F/library/TagOrganize.fixtures.tsx 0 0 0 0 372 10 1 381
J F/library/TagOrganize.groups.test.tsx 0 0 0 0 170 2 0 172
J F/library/TagPanel.candidates.test.tsx 0 0 0 0 161 135 6 290
J F/library/TagPanel.display.test.tsx 0 0 0 0 257 47 18 286
J F/library/TagPanel.fold.test.tsx 0 0 0 0 0 160 0 160
J F/library/TagPanel.rename.test.tsx 0 0 0 0 134 11 5 140
J F/library/TagPanel.tsx 451 204 94 561 0 0 0 0
J F/library/imageTagsMirror.ts 63 4 15 52 0 0 0 0
J F/library/tagCatalogMirrors.test.ts 0 0 0 0 258 44 1 301
J F/library/tagCatalogMirrors.ts 2 0 2 0 0 0 0 0
J F/library/tagFold.test.ts 0 0 0 0 0 36 0 36
J F/library/tagFold.ts 0 102 0 102 0 0 0 0
J F/library/tagPanelInput.ts 74 42 15 101 0 0 0 0
J F/library/tagPanelProjection.test.ts 0 0 0 0 0 39 0 39
J F/library/tagSearch.ts 0 21 0 21 0 0 0 0
J F/settings/TagDisplaySettings.test.tsx 0 0 0 0 185 9 9 185
J F/settings/TagDisplaySettings.tsx 124 2 2 124 0 0 0 0
J F/state/imageSetTags.test.ts 0 0 0 0 0 23 0 23
J F/state/tagCatalog.ts 186 19 26 179 0 0 0 0
J F/tags/TagChip.tsx 133 76 5 204 0 0 0 0
J F/tags/tagConfidence.test.ts 0 0 0 0 111 9 1 119
J F/tags/tagConfidence.ts 76 2 0 78 0 0 0 0
J F/tags/useExternalSuggestions.ts 0 43 0 43 0 0 0 0
K F/App.workspace-bootstrap.test.tsx 0 0 0 0 73 3 1 75
K F/App.workspace-revision-race.test.tsx 0 0 0 0 149 3 0 152
K F/ipc/workspaceBrowsePack.test.ts 0 0 0 0 89 3 0 92
K F/ipc/workspaceBrowsePack.ts 73 3 1 75 0 0 0 0
K F/wall/Wall.paging.test.tsx 0 0 0 0 291 67 6 352
K F/wall/Wall.readFailure.test.tsx 0 0 0 0 0 391 0 391
K F/wall/Wall.workspace-anchor.test.tsx 0 0 0 0 70 268 1 337
K F/wall/Wall.workspace.test.tsx 0 0 0 0 262 24 0 286
K F/wall/useWallPages.ts 291 173 116 348 0 0 0 0
K F/wall/wallResults.test.tsx 0 0 0 0 0 65 0 65
K F/wall/wallResults.ts 0 95 0 95 0 0 0 0
K F/workspace/browseResults.test.ts 0 0 0 0 136 6 14 128
K F/workspace/browseResults.ts 179 8 14 173 0 0 0 0
K F/workspace/invalidation.ts 154 4 0 158 0 0 0 0
K F/workspace/useBrowseResults.test.tsx 0 0 0 0 0 114 0 114
K F/workspace/useBrowseResults.ts 177 46 36 187 0 0 0 0
K F/workspace/useLibraryEvents.test.tsx 0 0 0 0 0 79 0 79
K F/workspace/useLibraryEvents.ts 72 59 47 84 0 0 0 0
X C/error_projection/convert.rs 335 59 10 384 11 0 0 11
X C/error_projection/family.rs 180 0 180 0 0 0 0 0
X C/error_projection/kind.rs 460 29 5 484 0 0 0 0
X C/error_projection/mod.rs 20 0 2 18 2 0 0 2
X C/error_projection/tests.rs 0 0 0 0 169 13 12 170
X C/library/backup/curation.rs 129 52 1 180 0 0 0 0
X C/library/eagle.rs 468 5 0 473 0 0 0 0
X C/library/eagle/commit.rs 233 41 28 246 0 0 0 0
X C/library/error.rs 281 35 13 303 0 0 0 0
X C/library/folders.rs 427 39 4 462 4 0 0 4
X C/library/folders/tests.rs 0 0 0 0 125 9 0 134
X C/library/mod.rs 505 58 92 471 2 0 0 2
X C/library/package.rs 299 149 134 314 0 0 0 0
X C/library/palette/codec.rs 0 182 0 182 0 3 0 3
X C/library/palette/codec_tests.rs 0 0 0 0 0 165 0 165
X C/library/palette/extract.rs 0 526 0 526 0 3 0 3
X C/library/palette/extract_tests.rs 0 0 0 0 0 524 0 524
X C/library/share_package/export.rs 229 112 48 293 0 0 0 0
X C/library/share_package/import.rs 184 83 27 240 0 0 0 0
X C/library/share_package/mod.rs 229 60 6 283 2 0 0 2
X C/library/share_package/tests.rs 0 0 0 0 231 431 1 661
X C/library/store.rs 460 70 9 521 2 0 0 2
X C/library/store/tests.rs 0 0 0 0 102 208 0 310
X C/library/subscription_move.rs 414 138 125 427 0 37 0 37
X C/palette_cache.rs 0 442 0 442 0 2 0 2
X C/palette_cache/tests.rs 0 0 0 0 0 713 0 713
X C/session/lens.rs 116 16 4 128 0 0 0 0
X C/session/palette_task.rs 0 226 0 226 0 0 0 0
X C/session/palettes.rs 0 637 0 637 0 0 0 0
X C/subscription/check/mod.rs 468 15 10 473 0 0 0 0
X C/subscription/pixiv/api.rs 327 41 3 365 200 1 148 53
X C/subscription/pixiv/api/tests.rs 0 0 0 0 0 146 0 146
X C/subscription/pixiv/browse.rs 398 59 19 438 2 0 0 2
X C/subscription/pixiv/browse/tests.rs 0 0 0 0 274 121 3 392
X C/workspace.rs 196 42 5 233 0 0 0 0
X C/workspace/directories.rs 110 19 22 107 0 0 0 0
X C/workspace/gate.rs 271 67 16 322 41 72 0 113
X C/workspace/image_read.rs 174 190 11 353 0 0 0 0
X C/workspace/selection.rs 402 18 4 416 2 0 0 2
X C/workspace/selection/deferred.rs 71 1 1 71 0 0 0 0
X C/workspace/selection/projection.rs 463 21 13 471 42 0 0 42
X C/workspace/selection/request.rs 134 1 0 135 127 0 0 127
X C/workspace/selection/tests.rs 0 0 0 0 592 75 0 667
X C/workspace/selection_overview.rs 0 212 0 212 0 0 0 0
X C/workspace/snapshot.rs 409 59 36 432 2 0 0 2
X C/workspace/snapshot/tests.rs 0 0 0 0 261 1 0 262
X F/App.error-boundary.test.tsx 0 0 0 0 0 383 0 383
X F/App.fixtures.tsx 0 0 0 0 449 66 22 493
X F/App.organize.test.tsx 0 0 0 0 397 189 28 558
X F/App.tsx 428 237 166 499 0 0 0 0
X F/ipc.ts 252 40 1 291 0 0 0 0
X F/ipc/backendMirror.test.ts 0 0 0 0 375 232 0 607
X F/ipc/backendMirror.ts 251 78 41 288 0 0 0 0
X F/ipc/commandError.test.ts 0 0 0 0 218 169 11 376
X F/ipc/commandError.ts 212 340 41 511 0 0 0 0
X F/ipc/sharePackage.ts 58 2 1 59 0 0 0 0
X F/ipc/stateEvents.test.ts 0 0 0 0 177 229 57 349
X F/ipc/stateEvents.ts 191 107 86 212 0 0 0 0
X F/ipc/workspace.ts 335 48 5 378 0 0 0 0
X F/library/FolderRow.tsx 0 173 0 173 0 0 0 0
X F/library/ImportMenu.control.test.tsx 0 0 0 0 89 27 2 114
X F/library/ImportMenu.prefill.test.tsx 0 0 0 0 158 67 9 216
X F/library/ImportMenu.test.tsx 0 0 0 0 407 232 25 614
X F/library/ImportMenu.tsx 209 77 38 248 0 0 0 0
X F/library/LibraryMaintenance.test.tsx 0 0 0 0 0 269 0 269
X F/library/LibraryMaintenance.tsx 0 161 0 161 0 0 0 0
X F/library/ShareExportDialog.test.tsx 0 0 0 0 0 186 0 186
X F/library/ShareExportDialog.tsx 173 53 100 126 0 0 0 0
X F/library/ShareImportDialog.test.tsx 0 0 0 0 0 236 0 236
X F/library/ShareImportDialog.tsx 195 66 143 118 0 0 0 0
X F/library/SidebarMenus.fixtures.tsx 0 0 0 0 122 19 12 129
X F/library/SidebarPane.tsx 387 249 166 470 0 0 0 0
X F/library/TrashControls.test.tsx 0 0 0 0 0 248 0 248
X F/library/TrashControls.tsx 0 137 0 137 0 0 0 0
X F/library/WorkspacePane.draft.test.tsx 0 0 0 0 0 36 0 36
X F/library/WorkspacePane.fixtures.tsx 0 0 0 0 74 2 1 75
X F/library/WorkspacePane.fold.test.tsx 0 0 0 0 73 71 1 143
X F/library/WorkspacePane.frozen-drop.test.tsx 0 0 0 0 0 138 0 138
X F/library/WorkspacePane.motion.test.tsx 0 0 0 0 44 186 6 224
X F/library/WorkspacePane.scope.test.tsx 0 0 0 0 172 80 22 230
X F/library/WorkspacePane.test.tsx 0 0 0 0 331 136 12 455
X F/library/WorkspacePane.tsx 381 105 165 321 0 0 0 0
X F/library/WorkspacePaneRows.tsx 136 53 16 173 0 0 0 0
X F/library/WorkspaceProviderSection.tsx 245 72 40 277 0 0 0 0
X F/library/folderMove.test.ts 0 0 0 0 53 67 1 119
X F/library/folderMove.ts 104 86 15 175 0 0 0 0
X F/library/savePrefill.test.ts 0 0 0 0 126 16 0 142
X F/library/savePrefill.ts 79 6 2 83 0 0 0 0
X F/library/trashScope.ts 0 6 0 6 0 0 0 0
X F/pixiv/PixivInspectorDetails.test.tsx 0 0 0 0 0 388 0 388
X F/pixiv/PixivInspectorDetails.tsx 399 617 329 687 0 0 0 0
X F/settings/SettingsPanel.tsx 331 236 189 378 0 0 0 0
X F/state/library.ts 121 78 1 198 0 0 0 0
X F/state/sharePackage.ts 0 9 0 9 0 0 0 0
X F/wall/Wall.tsx 522 177 134 565 0 0 0 0
X F/wall/useWallSelectAll.ts 240 17 5 252 0 0 0 0
X F/wall/wallInteractions.ts 106 11 15 102 0 0 0 0
X F/wall/wallShared.ts 172 46 15 203 0 0 0 0
X F/workspace/InspectorIdle.tsx 0 121 0 121 0 0 0 0
X F/workspace/LibraryWorkspace.tsx 486 411 244 653 0 0 0 0
X F/workspace/WorkspacePanes.tsx 0 116 0 116 0 0 0 0
X F/workspace/WorkspaceSidebar.tsx 119 50 68 101 0 0 0 0
X F/workspace/useWallChoice.ts 77 24 1 100 0 0 0 0
X F/workspace/useWallHost.test.ts 0 0 0 0 0 18 0 18
X F/workspace/useWallHost.ts 27 32 13 46 0 0 0 0
X F/workspace/workspaceProps.ts 55 13 8 60 0 0 0 0
X R/command_registry.rs 263 35 2 296 0 0 0 0
X R/library.rs 332 54 15 371 41 6 2 45
X R/library/access.rs 284 100 23 361 0 0 0 0
X R/library/share_package.rs 409 260 150 519 0 0 0 0
X R/library/verbs.rs 202 14 1 215 314 132 279 167
X T/folder_move.rs 0 0 0 0 0 128 0 128
X T/integration.rs 0 0 0 0 246 28 0 274
X T/legacy_name_migration.rs 0 0 0 0 589 3 81 511
X T/legacy_name_migration/large_batch.rs 0 0 0 0 0 83 0 83
X T/library_maintenance.rs 0 0 0 0 0 586 0 586
X T/palette_fill.rs 0 0 0 0 0 801 0 801
X T/palette_task.rs 0 0 0 0 0 331 0 331
X T/subscription/relocate.rs 0 0 0 0 335 66 2 399
X T/workspace_gate.rs 0 0 0 0 151 27 0 178
X T/workspace_selection_overview.rs 0 0 0 0 0 271 0 271
X T/workspace_source_identity.rs 0 0 0 0 237 129 0 366
Y F/bindings/Candidate.ts 15 1 1 15 0 0 0 0
Y F/bindings/ColorCounts.ts 0 7 0 7 0 0 0 0
Y F/bindings/ColorFilter.ts 0 10 0 10 0 0 0 0
Y F/bindings/ColorPreview.ts 0 8 0 8 0 0 0 0
Y F/bindings/ColorSpread.ts 0 16 0 16 0 0 0 0
Y F/bindings/ColorTolerance.ts 0 6 0 6 0 0 0 0
Y F/bindings/CommonTag.ts 0 9 0 9 0 0 0 0
Y F/bindings/DeletedFolders.ts 11 1 1 11 0 0 0 0
Y F/bindings/DeletedSmartFolder.ts 0 3 0 3 0 0 0 0
Y F/bindings/EagleSmartFolderReport.ts 0 4 0 4 0 0 0 0
Y F/bindings/EagleSmartFolderRuleIssue.ts 0 13 0 13 0 0 0 0
Y F/bindings/EagleSmartFolderRuleLoss.ts 0 3 0 3 0 0 0 0
Y F/bindings/EagleSmartFolderRuleReason.ts 0 3 0 3 0 0 0 0
Y F/bindings/FolderMove.ts 0 7 0 7 0 0 0 0
Y F/bindings/FolderPlace.ts 0 6 0 6 0 0 0 0
Y F/bindings/PaletteCoverage.ts 0 14 0 14 0 0 0 0
Y F/bindings/PaletteFillState.ts 0 3 0 3 0 0 0 0
Y F/bindings/PaletteFillStatus.ts 0 13 0 13 0 0 0 0
Y F/bindings/PixivWork.ts 41 4 3 42 0 0 0 0
Y F/bindings/SharePackagePreview.ts 10 7 2 15 0 0 0 0
Y F/bindings/SmartFolder.ts 0 7 0 7 0 0 0 0
Y F/bindings/SmartFolderBase.ts 0 3 0 3 0 0 0 0
Y F/bindings/SmartFolderCount.ts 0 3 0 3 0 0 0 0
Y F/bindings/SmartFolderEdit.ts 0 9 0 9 0 0 0 0
Y F/bindings/SmartFolderNeeds.ts 0 6 0 6 0 0 0 0
Y F/bindings/SmartFolderReference.ts 0 4 0 4 0 0 0 0
Y F/bindings/SmartFolderReferenceKind.ts 0 3 0 3 0 0 0 0
Y F/bindings/SmartFolderScope.ts 0 3 0 3 0 0 0 0
Y F/bindings/Term.ts 25 1 1 25 0 0 0 0
Y F/bindings/TermInput.ts 15 1 1 15 0 0 0 0
Y F/bindings/WorkTag.ts 0 14 0 14 0 0 0 0
Y F/bindings/WorkspaceCard.ts 23 1 1 23 0 0 0 0
Y F/bindings/WorkspacePage.ts 13 6 1 18 0 0 0 0
Y F/bindings/WorkspaceQuery.ts 13 11 1 23 0 0 0 0
Y F/bindings/WorkspaceScope.ts 4 1 1 4 0 0 0 0
Y F/bindings/commands/colors.ts 0 29 0 29 0 0 0 0
Y F/bindings/commands/imports.ts 47 5 0 52 0 0 0 0
Y F/bindings/commands/sharePackage.ts 29 1 1 29 0 0 0 0
Y F/bindings/commands/smartFolders.ts 0 39 0 39 0 0 0 0
Y F/bindings/commands/workspace.ts 83 14 0 97 0 0 0 0
```

</details>

<details>
<summary>从报告清单与 Git 对象复算，仓库根目录运行 Python 3</summary>

```python
# Run from repository root with Python 3.
import re, subprocess as sp
from pathlib import Path
doc=Path('docs/v1.3.2/v13-slim-perf-domain2-smart-search.md').read_text()
rows=doc.split('test_del test_now\n')[-1].split(chr(96)*3)[0].splitlines()
base,end='v1.2.3','v1.3.1'
prefix=dict(C='crates/kinshoko-core/src',T='crates/kinshoko-core/tests',R='src-tauri/src',F='src')
diff=sp.check_output(['git','diff','--no-renames','--diff-algorithm=myers','-U0',base,end,
                      '--','*.rs','*.ts','*.tsx']).decode()
blocks={s.split(' b/')[0][2:]:s for s in diff.split('diff --git ')[1:]}
def mask(lines,p):
    if re.search(r'^T/|/tests/|(?:/|_)tests\.rs$|\.(?:test|fixtures)\.',p):
        return [1]*len(lines)
    m=[0]*len(lines)
    if p.endswith('.rs'):
        for i,line in enumerate(lines):
            if line.strip() not in ('#[cfg(test)]','#[test]'):continue
            indent=line[:len(line)-len(line.lstrip())]
            for j in range(i,len(lines)):
                m[j]=1
                if j==i:continue
                z=lines[j]
                if z==indent+'}' or (z.startswith(indent) and z[len(indent):][:1].strip() and z.endswith(';')):
                    break
    return m
cat=sp.Popen(['git','cat-file','--batch'],stdin=sp.PIPE,stdout=sp.PIPE)
def load(ref,path):
    cat.stdin.write(f'{ref}:{path}\n'.encode())
    cat.stdin.flush()
    h=cat.stdout.readline().split()
    if h[-1]==b'missing':return []
    data=cat.stdout.read(int(h[-1]))
    assert cat.stdout.read(1)==b'\n'
    return data.decode().splitlines()
seen=set()
totals=[0]*8
for row in rows:
    group,p,*expected=row.split()
    path=prefix[p[0]]+p[1:]
    assert path not in seen
    seen.add(path)
    old,new=(mask(load(r,path),p) for r in (base,end))
    delta=[0]*4
    for line in blocks[path].splitlines()[1:]:
        if line.startswith('@@'):
            pos=[int(n)-1 for n in re.match(r'@@ -(\d+)(?:,\d+)? \+(\d+)',line).groups()]
        elif line.startswith(('+++ ','--- ','\\')):continue
        elif line.startswith(('+','-')):
            i=int(line[0]=='+')
            delta[1-i+2*(old,new)[i][pos[i]]]+=1
            pos[i]+=1
    actual=[len(old)-sum(old),*delta[:2],len(new)-sum(new),sum(old),*delta[2:],sum(new)]
    assert actual==list(map(int,expected)),p
    if group<'X':totals=[x+y for x,y in zip(totals,actual)]
cat.stdin.close()
assert cat.wait()==0
print(len(seen),totals)
```

</details>
