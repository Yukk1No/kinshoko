# 智能文件夹

规格定稿，2026-12-13。基线 `main` 提交 `7edbbd8e`。决定来源：[roadmap](../discovery/roadmap.md)“智能文件夹”行、alignment [第十三轮](../discovery/alignment/rounds-11-13.md#第十三轮已确认) Q84–Q96 与[第十五轮](../discovery/alignment/rounds-14-15.md#第十五轮已确认) Q112–Q123，存法见 [ADR-0022](../adr/0022-smart-folders-in-library-db.md)，术语见 [GLOSSARY](../../GLOSSARY.md)“智能文件夹”“查找条件”“收进时间”“未转换的条件”。总 issue 是 [#1184](https://github.com/Yukk1No/kinshoko/issues/1184)，各切片见第 9 节。

调研时只读代码，没有编译或运行；第 6 节的性能判断是推断，由 S3 实测。

## 1. 要做成什么

- 每个资料库可以有智能文件夹，放在侧栏这个图库的文件夹树下面，单独一组，显示张数。
- 智能文件夹保存一组查找条件；满足条件的图就在其中，没有单独放入或移出（不做单张例外，Q117）。
- 条件沿用基础检索（标签、文字、中文别名；同时满足、任一、排除），另加标签分组、所在文件夹、来源链接、收进时间，内容分级沿用已有的分级项。
- 可以嵌套：子智能文件夹只在上一级的结果里再筛（Q120）。
- 从 Eagle 迁入的智能文件夹，转换出能对应的部分并标“条件不全”，转不了的和范围有变化的逐条报告（Q87、Q119）。
- 备份、恢复自动带上；导出图库时带上，不带备注或来源链接时，用到它们的智能文件夹不带（Q121）。

## 2. 前置条件现状

### 2.1 基础检索：已完成

| 能力 | 现状 | 代码 |
|---|---|---|
| 条件模型 | `SearchInput{conditions: [ConditionInput{any: [TermInput], negate}], exact}`：条件之间同时满足，条件内任一，`negate` 排除 | `crates/kinshoko-core/src/search.rs` |
| 标签项 | 点选的标签（统一标签身份），近似查找展开相近标签，`dismissed` 记“只这次不带” | 同上，`search/similar.rs` |
| 文字项 | 名称或别名含这段文字的全部标签、名称含它的分级，以及原文件名、本库备注、来源备注、非本地来源位置（网址） | `library/filter.rs` |
| 分级项、打标未完成 | `Term::Rating`、`Term::TaggingUnfinished` | `search.rs` |
| 歧义候选（Q96） | 候选下拉列“作者：某某／角色：某某”，不选则都匹配 | `tests/search.rs` |
| 执行 | 条件树 → SQL；不含文字的整库条件走位图（`filter/compact.rs`） | |
| 跨库 | 工作区按统一标签身份解析，`local_tree` 换成各库的标签 id | `workspace/vocabulary.rs` |

智能文件夹还缺的（S1）：所在文件夹只能当浏览范围、不能当条件；来源链接只能靠自由文字（同时会匹配标签名和备注）；没有时间条件；查找框点标签分组时就展开成当时的标签列表（`src/search/TagGroupPicker.tsx`），保存后不会跟着分组变化。

### 2.2 作者命名空间：大体完成，三处缺口

已完成：`TagNamespace::Artist` 是标签身份的一部分；详情面板把作者、角色、作品单列（#518）；添加框可选类别；pixiv 订阅写入作者标签；有“全部作者”分组。

| 缺口 | 现状 | 切片 |
|---|---|---|
| Eagle 的作者标签 | Eagle 标签一律以一般标签迁入（`library/eagle/commit.rs`），没有解析前缀；迁入向导的“补对应”也改不了命名空间 | P1 |
| 打标模型的作者类别 | `tagging/models/mod.rs` 给 Danbooru 类别 1（作者）设了阈值，`tagging/interpret.rs` 把它映射成作者。词表里有这一类时就违背 Q93 | P2 |
| 点作者名看全部图（Q94） | 详情面板的作者标签没有跳到查找的动作 | P3 |

## 3. 现有接缝

- **浏览**：一次浏览是 `WorkspaceQuery{scope: WorkspaceScope, conditions: ConditionTree, …}`（`workspace/types.rs`）。前端的查找状态与浏览范围分开，`searchTreeMirror` 把 `SearchInput` 解析成条件树（`src/state/search.ts`）。结果缓存 `BrowseCache` 以修订号、范围与条件为键（`workspace/browse.rs`）。
- **侧栏**：`Workspace::directories` 一次给出全部图库的树，张数按安全模式从工作区快照现算（`workspace/directories.rs`）；快照里每张图的 `folders` 与 `imported_at` 都在内存中（`library/provider.rs`）。前端在 `src/library/FolderDirectory.tsx` 与 `WorkspacePane*.tsx`，规则见 `design/ui-system/window-frame-and-sidebar.md`“侧栏布局”。
- **元数据**：来源链接在 `image_source`；所在文件夹在 `folder_member`；内容分级是 `image.effective_rank`；收进时间是 `image.collected_at`（Eagle 图在导入记录时写入 Eagle 的 `btime`，见 `library/import/commit/record.rs`；为空时取 `imported_at`），没有索引，工作区快照里也还没有它。
- **Eagle**：登记来源时把整份 `metadata.json` 原样存进 `import_source.raw_library_json`（`library/eagle.rs`），重新迁入时有变化就整份覆盖，只留最新一份；`smartFolders` 没有解析。Eagle 文件夹对应表是 `eagle_folder`。
- **备份与导出**：备份用 SQLite Online Backup 快照整个资料库（`library/backup/snapshot.rs`），整理信息核对覆盖 `NOT_CURATION` 以外的所有表（`library/backup/curation.rs`）。分享包的 `library/content.json` 是显式结构 `ShareContent{images, folders}`，`CONTENT_VERSION = 1`（`library/share_package/mod.rs`）。
- **升级后的提示**：`src/library/LegacyNameNotice.tsx` 与 `LegacyNameMigrationPanel.tsx` 是“持续轻提示加逐条列表”的先例。

## 4. 数据与条件

### 4.1 存法（ADR-0022）

```sql
-- 资料库格式：智能文件夹。条件里的标签与文件夹都是本库的 id。
CREATE TABLE smart_folder (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    parent_id  TEXT REFERENCES smart_folder(id),
    ord        INTEGER NOT NULL,            -- 同一上级下的显示顺序，从 0 连续编号
    query      TEXT NOT NULL,               -- JSON：{version, conditions, exact}
    created_at INTEGER NOT NULL,
    edited_at  INTEGER,                     -- 画师改过：Eagle 重新迁入不再覆盖
    deleted_at INTEGER                      -- 画师删过：Eagle 重新迁入不再建回
);
-- S5a 另加（同样只加表）：
CREATE TABLE eagle_smart_folder (
    source_id       TEXT NOT NULL REFERENCES import_source(id) ON DELETE CASCADE,
    external_id     TEXT NOT NULL,
    smart_folder_id TEXT NOT NULL UNIQUE REFERENCES smart_folder(id),
    source_deleted  INTEGER NOT NULL DEFAULT 0 CHECK (source_deleted IN (0, 1)),
    source_query_hash TEXT NOT NULL,
    report          TEXT NOT NULL, -- JSON：范围有变化或转不了的规则
    PRIMARY KEY (source_id, external_id)
);
```

表的列名以 S2、S5a 的实现为准，但规则不变：只加表，`query` 存画师的输入而不是条件树，标签与文件夹用本库 id，带 `version`。

- 本库还没有某个标签时，先在本库登记一个没有图的标签，并写好它与统一标签身份的对应，再存本库 id（ADR-0022）。
- 条件引用的标签或文件夹被删掉后，那一项谁都不满足（沿用“`any` 为空的条件谁都不满足”），侧栏这一行显示提醒，编辑时能看出哪一项失效；不改写保存的条件。
- `exact` 与各项的 `dismissed` 都保存：它们属于这个智能文件夹，不写进个人近似对应表。
- 迁移随第一个包含它的正式版发布后就不能撤回，用过这个版本的图库旧版打不开；发布说明写明。迁移在 S2，不必等 S7。

### 4.2 条件模型

在现有 `TermInput`／`Term` 上加项，查找框与智能文件夹共用一套：

| 新项 | 含义 | 执行 |
|---|---|---|
| `Group { id }` | 标签分组里的任一标签，执行时展开，分组变了跟着变 | 解析时展开；分组修订算进缓存键 |
| `Folder { id }` | 在这个文件夹或它的任一子文件夹里（与侧栏“选文件夹总是连同子文件夹”一致） | SQL：`folder_member` 加子树；位图：工作区快照已有 `folders` 与子树 |
| `SourceLink { text }` | 某条来源链接含这段文字，只看来源链接 | SQL：`image_source`，不走位图 |
| `Collected { after?, before?, withinDays? }` | 收进时间在范围内 | 把 `collected_at` 加进提供方事实走位图，或加索引走 SQL，由 S1 定 |

- 不含文字的新项都要能走 `compact::plan`，都要在 `local_tree` 里正确换 id。
- 不做：智能文件夹引用另一个智能文件夹、正则、颜色、尺寸、文件类型、星级。正则属于高级检索，颜色属于按颜色找图。

### 4.3 解析与浏览

- 新增 `WorkspaceScope::SmartFolder { libraryId, id }`，放在工作区层。工作区每次读取都把保存的条件按当时的统一标签目录、近似对应表、安全模式与界面语言解析成条件树；有上级时，依次叠上各级的条件；再和查找框的条件同时满足，按这个资料库的全部执行。
- 前端不把保存的条件拼进 `SearchInput`，查找框保持空，画师可以在结果里再查（Q114）。
- 回收站里的图不算成员；安全模式先过滤，成员与张数都不透露被隐藏的图。

## 5. 界面

改界面前读 `design/ui-system/README.md` 与 `interface-text-rules.md`；文案进 `src/i18n/locales`。

- **侧栏（Q115）**：每个图库的托盘里，文件夹树下面单独一组；行高、字号、张数列与文件夹行相同；子智能文件夹缩进。图标用一个线框图标，不用 `Sparkles`（星星只留给模型给出的东西，`components.md`）。张数先空着，算好再填。
- **名称（Q116）**：界面照叫“智能文件夹”，作为名称 2–4 字规则的例外，S7 写进 `design/ui-system/interface-terms.md`。
- **新建（Q113）**：查找框有条件时，可以“存为智能文件夹”；侧栏图库的 `⋯` 菜单与右键菜单里的“新建智能文件夹”只把光标放进查找框。“存为”放在哪个位置由 S4 按 `design/ui-system` 定，优先放进已有的菜单，不另加常驻按钮。
- **编辑**：右键“编辑条件”把条件放进查找框，查找框旁出现“保存”“取消”。改名、移动、删除照文件夹；删除不先确认，轻提示带“撤销”。
- **拖放**：图片不能拖进智能文件夹；智能文件夹自己可以拖动排顺序和改上级。
- **导入**：在智能文件夹里导入时，保存目标预填这个图库的未归类（ADR-0016）。没有“从此文件夹移出”。
- **条件不全、引用失效**：行尾一个提醒图标，悬停提示说明。

## 6. 性能（推断，S3 实测）

- **打开智能文件夹**：等于在这个图库里做一次同样的查找，走现有的位图或 FTS 路径和 `BrowseCache`，瀑布流不用改。仓库里墙的性能基线是 5000 张，研究文档按 1 万到 20 万张估算。
- **侧栏张数是主要风险**：导入与后台打标期间工作区修订频繁变化，打标会改有效标签，N 个智能文件夹每次都要重算。做法：
  1. 张数不放进 `directories()`，另走一个镜像，先画行再填数；
  2. 缓存键含资料库与提供方修订、条件、统一标签目录与个人近似对应表修订、安全模式及其范围、界面语言、日期桶；
  3. 导入或打标进行中时限流刷新；
  4. 只算展开着的图库里的智能文件夹。
- **“最近 N 天”**：执行时按本地日期换成绝对起点，“今天的日期”进缓存键，过了午夜第一次读取就重算。
- S3 用合成的 1 万与 10 万张资料库、20 个智能文件夹测张数与打开时间，在 PR 里报告数字并提出预算。

## 7. Eagle 智能文件夹

规则和成员以仓库里的 [Eagle 4.0.0 样本](../../crates/kinshoko-core/tests/fixtures/eagle-4.0-smart-folders/README.md) 为准。样本有 44 个智能文件夹和 8 个条目，涵盖嵌套与群组。更早版本以及样本缺少的规则见样本说明。

`smartFolders` 的每项带 `id`、`name`、`conditions`、`children`。组内规则按 `match` 把各条连成全部或任一，`boolean: "FALSE"` 将整组取反，各组同时满足。继承关系从 `children` 读取，子智能文件夹在上一级的结果里再筛。界面写出的 `$$hashKey`、`parent`、`imageCount`、`depth`、日期显示文字 `import` 等字段忽略。

| Eagle 规则 | 转成 | 分类 |
|---|---|---|
| `tags` union | 一个条件，各标签任一 | 照原样（标签按 Eagle 原文找本库标签，ADR-0012） |
| `tags` intersection | 每个标签一个条件 | 照原样 |
| `tags` identity（都不含） | 一个排除条件 | 照原样 |
| `tags` 里的 `R-18` 及等价拼写 | 成人分级条件。`R-18G` 迁入时保留标签，这里仍按标签查 | 照原样 |
| `tags` equal、empty、not-empty | — | 转不了 |
| `folders` union、intersection、identity | `Folder` 项，经 `eagle_folder` 换成本库文件夹 | 范围有变化，Eagle 只查直接成员，Kinshoko 也查子文件夹 |
| `folders` equal、empty、not-empty | — | 转不了 |
| `url` contain、startWith | `SourceLink` | contain 照原样，startWith 范围有变化 |
| `annotation` contain、`name` contain 非空值 | 文字项 | 范围有变化，文字项还查标签、名称、备注及来源 |
| `name` contain `""`（新建时的默认规则） | 匹配零张的空条件，参与所在组的任一、全部与取反 | 照原样 |
| `btime` before、after、between、within、on | `Collected`，对应文件创建时间，图库收进时间优先取 `btime` | 照原样 |
| `createTime` before、after、between、within、on | `Collected`。Eagle 用 `modificationTime` 记添加日期，收进时间优先取 `btime` | 范围有变化 |
| 群组（`conditions: []`，样本 `icon: "grid"`） | 无条件，在上级范围内匹配全部 | 照原样 |
| `mtime`、`rating`（星级，不是内容分级）、`type`、`width`、`height`、`fileSize`、`shape`、`duration`、`bpm`、`color`、`folderName`、`comments` | — | 转不了 |
| 任一 `regex`、`uncontain`、`endWith`、`empty` 等方法 | — | 转不了 |
| 可选的 `orderBy`、`sortIncrease`、`coverId` | 忽略 | Kinshoko 的文件夹不存图片排序或封面 |

- 日期值用数组。`within` 存 `[天数]`，`before`、`after`、`on` 存 `[本地零点毫秒]`，`between` 存首尾两个零点。`before` 和 `between` 的结束日包含当天，`on` 覆盖当天。结束上界取次日本地零点。若当前时区无法把保存值读成本地零点，Eagle 文件也没有原时区，就从保存的时刻加 24 小时。
- **统一规则（Q119）**：每条规则分为照原样、范围有变化、转不了。转换出的查找使用精确查找。报告保留范围有变化或转不了的规则、原值、位置和原因，包括 `unit`、自定义形状宽高等残留值。侧栏据此标“条件不全”。整组都转不了时跳过该组。现有条件模型表达不了的组也按转不了报告，例如“没有蓝发或没有红发”。智能文件夹本身仍会建出。
- **时机**：开关打开后第一次启动时，对每个登记了 Eagle 来源的资料库转换一次。之后每次重新迁入都按 ADR-0001 的分层：画师没改过的跟随 Eagle；改过的不再覆盖；删过的不再建回；Eagle 里删掉的保留，并标“来源已删除”（同 Q80）。Eagle 条件没变时保留已保存的本库条件，失效引用继续按第 4.1 节处理。
- **报告**：照 `LegacyNameNotice` 做一条持续轻提示，点开逐条列出；报告存在 `eagle_smart_folder.report`。
- S5a 用第 28 版迁移新增这张表。发布正式版后保留迁移，使用过新版的图库由旧版拒绝打开。

## 8. 备份、恢复与导出

| 去向 | 做法 |
|---|---|
| 备份包、自动备份、恢复 | 新表在资料库数据库里，快照、恢复与整理信息核对自动带上；补往返测试 |
| 分享包（导出图库，Q121） | `content.json` 加 `smartFolders`（标签带可移植定义，文件夹用包内 id），按 ADR-0021 标为可选：旧版跳过并在预览里列出，图照常导入。不带备注或来源链接时，用到它们的智能文件夹整个不带，导出前的预览里写明。引用的标签分组（应用级，不进分享包）在导出时展开成当时的标签 |
| 偏好设置包、参考组包 | 无关 |

## 9. 切片

整个功能在 S7 合入前对画师不可见。挡板是一个前端常量（例如 `src/state/smartFolders.ts` 的 `SMART_FOLDERS_VISIBLE = false`），挡住侧栏分组、新建入口与转换报告。Eagle 转换只由前端在开关打开后调用的命令触发，开关关着时不建任何数据。`scripts/check-command-names.mjs` 要求注册的命令在前端出现：命令的 IPC 包装先写进 `src/ipc`，界面不挂。P1–P3 是独立改进，合入即可见。

| 片 | 做什么 | 依赖 | Rust | 合入即可见 | 建议 agent |
|---|---|---|---|---|---|
| P1（#1185） | Eagle 前缀标签（`artist:`、`作者:`、`画师:`、`绘师:`，不分大小写，全角冒号也算）迁入时认作作者，去掉前缀后的文字作为来源名称；已迁入的资料库升级时按 `raw_item_json` 重判（照 ADR-0012 的升级做法） | — | 是 | 是 | Codex |
| P2（#1186） | 核实 PixAI v1.0 词表有没有类别 1；有就去掉类别 1 的阈值（Q123），已有的模型作者结果按同一规则处理 | — | 是 | 是 | Codex |
| P3（#1187） | 详情面板点作者名，在全部图片里查这位作者（Q94） | — | 否 | 是 | Claude |
| S1（#1188） | 条件模型加 `Group`、`Folder`、`SourceLink`、`Collected`：解析、SQL、位图、`local_tree`、ts 绑定（`npm run bindings`） | — | 是 | 否 | Codex |
| S2（#1189） | 存储：`smart_folder` 迁移、增删改读与排序、本库标签登记、失效引用、命令登记；备份往返测试 | S1 | 是 | 否 | Codex |
| S3（#1190） | 工作区：`WorkspaceScope::SmartFolder`、嵌套叠加、张数镜像与缓存键、限流；基准测试并报告数字 | S2 | 是 | 否 | Codex |
| S4（#1191） | 前端：侧栏分组与行、选中进墙、新建两个入口、编辑条件、改名、移动、删除加撤销、拖放规则、保存目标预填、提醒标记、i18n；挡在开关后，测试里打开开关 | S3 | 否 | 否 | Claude |
| S5a（#1192） | Eagle 转换核心：解析 `smartFolders`、规则对照、三类分级、逐条报告、重新迁入分层、`eagle_smart_folder` 表和受开关保护的 IPC | S2、Eagle 4.0 样本 | 是 | 否 | Codex |
| S5b（#1193） | 转换报告界面与触发命令 | S4、S5a | 否 | 否 | Claude |
| S6（#1194） | 分享包：`smartFolders` 可选字段、导入换 id、不带备注或来源链接时整个不带并在预览里写明 | S2 | 是 | 否 | Codex |
| S7（#1195） | 打开开关；更新 `design/ui-system`（侧栏、术语）、roadmap、发布检查清单；README 文案先给维护者看草稿；截图给维护者认可后合并 | S4、S5b、S6、P1 | 否 | 是 | Claude |

可以并行：P1、P2、P3、S1 互不依赖；S2 之后 S3、S5a、S6 可以并行。

## 10. 风险

- Eagle 规则已核对 4.0 样本，其他版本可能写出不同字段。
- PixAI v1.0 词表是否含作者类别（P2 先核实）。
- 性能是推断，S3 必须给出实测数字。
- 后台打标期间，带标签条件的智能文件夹张数会不断变化；限流后仍显得“数字在跳”时，考虑打标进行中暂停刷新。
