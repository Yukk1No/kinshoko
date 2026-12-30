# Kinshoko V1.4 一句话找图与 Decisions API

> 拆单基线为 [origin/main · bf21cfbd](https://github.com/Yukk1No/kinshoko/tree/bf21cfbdbdcf808db641a5ac17eb41a2a843ff1b)（合入 v1.3.1 的 #1570）。下文 `C/` 代表 `crates/kinshoko-core/src/`，行号均相对此提交。标有“新增”“建议”的名称和数字是实现契约或初始预算，未表示已经实现或测得。本文只交付设计。

**拆单导航**　[外发规则](#outbound)　[协议证据](#protocol)　[查询执行](#query)　[原型交接](#prototype)　[五个 PR](#slices)　[验收矩阵](#acceptance)

```text
画师明确提交 → BYOK 理解 → 意图草案 → 本机标签消歧 → 画师编辑和确认
                                                       ↓
                           既有查询 + 画幅 + 颜色 + 优先项 → 本机图片墙
                                                       ↓ 另行授权
                   本机冻结前 N 格 → 脱敏摘要 → 原生判定 → 只换合格格子的顺序
```

## 1. 验收从画师的一次操作开始

1. 画师在设置里为“理解”选一个模型并保存自己的 Key，可另选“判定”的端点、模型与 Key。两个通道可分别停用。普通查找保持原样，输入、联想、打开图库、恢复设置均不触发网络。没有 Key 时不弹窗、不试连、不要求登录。
2. 在主窗口顶栏主动选择一句话找图，输入“逆光蓝调、双人背对背、不要Q版、竖图”。看到接收方和将发送的文字后提交。只向选定的理解端点发一次请求。返回一份**可改的草案**。例如“逆光”“双人”“背对背”三组须同时满足，排除“Q版”，蓝色以可改色块表示，画幅为竖图。把“逆光”改为优先项后，缺少这个标签的图也能进入结果。
3. 画师核对、消歧、应用，沿用当前资料库范围和手工条件，在本机得到图片墙。可以单独去掉一种条件或撤回整次应用。未找到“Q版”时明确标出排除尚未生效，禁止无提示放宽。一次正常找图到这里已经完整。
4. 如需按描述排序，画师另行选择对前 N 格进行原生判定，确认接收方、文字及候选摘要。返回后只重排已有结果。未配判定、拒答或超时都能继续使用本机顺序。视觉是另一次授权，初始关闭。
5. **V1.4 发布门槛**为真实 BYOK 端到端转换、编辑、本机执行，以及至少一个真实原生 Decisions 后端的元数据重排。只接假模型、让生成模型自填概率、只做本地解析均不能验收。四类理解适配器各自过契约和真机烟测，判定对 Jev、OpenAI 与 Gemini 分别实现原生适配、并行核验。未核验的选项不标支持。视觉可保持关闭，绝不能为赶发布放开授权门。

**职责划分。** Owner 已排除本地分词、规则、词典猜意图和断网时的同类替代。只有 LLM 读口语。本机只处理结构校验、已有标签身份解析、布尔执行和确定性打分。`GLOSSARY.md:46,72-73,104-123` 将查找条件、近似查找和语义搜索分开，故转换在画师确认后才改条件，语义排序自身不增删条件、不改标签。`docs/adr/0003-tag-identity-and-approximate-search.md:5,18` 的近似来源仍独立，不能借它把整库标签送出。首版不建向量库、不做后台批量评分、自动整理或写回模型结论。建议 S1 将持久决定整理为 ADR，本文不另改 ADR 或词汇表。

## 2. 已有实现与必须补的地方

| 基线证据 | 复用与缺口 |
| --- | --- |
| `C/search/terms.rs:11-75,81-132,146-163`，`C/library/tags.rs:33-43`，`C/library/filter.rs:248-284,329-370` | `SearchInput` 是可编辑输入，`ConditionTree` 是解析结果。组间 AND，组内 OR，`negate` 否定整组。一般、作者、角色、作品是 `General/Artist/Character/Work` 四个命名空间。文字可能同时命中标签、分级、参考图文字等，不可把未认出的作者改作泛文字。分级、标签分组、文件夹、来源链接、收进时间和未完成打标已有表示，首版保留手工项，不给模型生成这些权限。 |
| `C/workspace/search_index.rs:44-56,117-133`，`C/search/index.rs:124-161,186-201`，`src-tauri/src/library/workspace.rs:352-388` | 现有候选按文字查标签，`resolve` 处理近似展开等。候选排序解决“选哪个标签”，图片墙还缺多词相关度排序。候选有截断，不可将首条当唯一身份。 |
| `C/workspace/types.rs:15-28,48-108,135-176,190-204`，`C/workspace/smart_folders.rs:125-155` | `WorkspaceQuery` 已有 `scope/conditions/cursor/limit/known_placeholders/stack_sets/colors/palette_version`。智能文件夹先组合上级和已存条件，再追加临时条件。卡片含来源库名、ID、占位图、图集，不能作为外发对象。缺画幅和排序句柄。 |
| `C/library/migrations/0001_library.sql:20-22`，`C/fidelity/inspect.rs:46-55`，`C/library/provider.rs:33-66` | `image.width/height/orientation` 已有。检查图片时已按旋转交换宽高，工作区有宽高和有效分级。按显示尺寸比大小即可，无需迁表或重复转 EXIF。 |
| `C/library/palette/query.rs:42-51,189-220`，`C/workspace/browse/colors.rs:62-65,114-122,190-239,243-279` | v1.3.1 工作区走 `ColorQuery::grouped`。`all` 每色必有，非空 `any` 至少一种，sRGB 两组合计最多 6，容差 tight / medium（默认）/ broad。色卡未就绪不参加匹配，有覆盖数与版本。`color_place` 重建查询时只拷范围和条件，新增画幅很容易在这里丢。 |
| `C/workspace/browse.rs:232-269,298-354,390-416`，`C/workspace/browse/matches.rs:78-87,168-215,243-299,302-335` | 各来源先独立匹配，按字节身份合并，显示来源与最新加入来源可不同。普通顺序按加入键，有紧凑索引、全匹配和落盘快路。只改一条 SQL、只改慢路或只改游标都可能返回另一面墙。 |
| `C/workspace/browse/page.rs:31-76,89-123`，`C/workspace/browse.rs:69-96`，`C/workspace/selection.rs:210-249,339-379` | 先有完整有序行，再分页。冻结选择也走 `matching_rows`，安全模式变更会重投影。必须共用顺序，不可前端只排当前页。 |

## 3. 本机账户与密钥

### 3.1 为什么单独存

- `C/settings/mod.rs:32-43,83-85,163-211,493-519` 中 `AppSettings` 写 `settings.json`，未知字段通过 `flatten` 保留。`complete_portable()` 克隆快照，`with_portable_from` 决定恢复取哪些字段。**恢复忽略某字段不能保证导出不含它。** `C/application_settings_backup.rs:124-129,243-262` 直接序列化偏好和目录快照。不能把 Key、密文、端点或授权塞进快照及其 unknown。
- `crates/kinshoko-dpapi/src/lib.rs:1-4,51-102,121-145` 已是当前 Windows 用户 DPAPI，额外熵取 MachineGuid，禁止弹系统 UI，非 Windows 返回 Unsupported。`C/subscription/pixiv/account.rs:443-450` 有凭据保护先例，`crates/kinshoko-core/Cargo.toml:88` 已依赖该 crate。遵循 [ADR 0009](../adr/0009-portable-data-root.md) 和 [ADR 0017](../adr/0017-pixiv-credential-dpapi.md)。
- 新增独立 `ByokStore`，由启动时的 `DataDirs::device()` 注入，默认 `data/byok/profiles.v1.dpapi`（`C/data_dirs.rs:1-5,29-55,63-66`）。不在资料库、工作区 DB、WebView 缓存或环境变量存 Key。普通设置只提供导航入口。整个文件只有固定格式标记、版本和 DPAPI 密文，配置和密钥同一原子事务，避免替换端点后旧 Key 被送到新地址。

### 3.2 存储草图与操作语义

```text
VaultV1 { purpose: "kinshoko.byok.v1", revision, profiles: [Profile], routes: Routes }
Profile { id: random UUID, protocol, canonicalBase, secret: SecretBytes,
          models: { understand?: ModelId, decide?: ModelId }, visionEnabled: bool }
Routes  { understand?: ProfileId, decide?: ProfileId }   // 缺省皆空
ProfileView { id, protocol, displayOrigin, models, keyState, capabilities, visionEnabled }
ByokView { revision, profiles: [ProfileView], routes }   // 无密钥、无密文、无密钥片段
Mutation = Add(profileSpec, newSecret) | Rotate(id, newSecret)
         | EditModels(id, models) | Route(channel, id?) | SetVision(id, enabled) | Remove(id) | Reset
```

1. 写配置只接受期望版本和一种变更。后端生成 ID，最多 16 份。模型、协议、base 前缀分别校验，能力表由内置适配器及验证证据决定，拒绝前端声明“支持视觉”。同一配置可明确绑定两通道。换地址、路径前缀或协议必须新建、重输 Key、重新选择，不能复制旧凭据或暗中跨厂商转发。保存和试连分开，测试只用固定无私密内容的样例，明确可能计费。
2. 单写者串行校验版本，内存编码后 `protect`，**只对密文**调用 `C/atomic_file.rs:12-25,38-49` 的 `replace`，预建受当前用户访问控制的专用目录，防止链接重定向。保存成功再发布新视图。失败保留旧文件和路线。更新时先暂停相关发送、撤销旧租约，磁盘处理不持会话锁。移除同时清路线，最后一份删除时先落空状态，再清残留。重启清同名密文 `.tmp`，不从残留自动恢复。
3. 文件缺失为未配置。损坏、版本超前、换机或解密失败为锁定，禁止静默覆盖，需用户确认清除后重配。非 Windows 只报告不支持，测试用内存适配器，生产不降级为明文。真正卸载即使保留偏好也定点清密文和临时文件，升级保留，覆盖迁移暂存与旧根，参照 `src-tauri/installer-hooks.nsh:371-412`。删除本机 Key 不撤销厂商侧 Key。
4. UI 仅允许一次写入的密码框，不回显、不经全局状态、历史、表单恢复或诊断，提交后清空。后端只在内部受限操作中解密，用完清零自有缓冲区，避免派生 `Debug/Clone/Serialize` 给明文秘密类型，私有编码器例外限在加密前。不得返回明文读取命令。JS/IPC、系统分配和 TLS 内存无法保证全量擦除，DPAPI 也不抵御同用户恶意进程或完整系统克隆。

### 3.3 导出、备份和恢复矩阵

| 路径 | 强制规则 |
| --- | --- |
| `.ksk` 分享包、参考组包 | 不含 BYOK 文件、密文、配置、授权、请求、草案或排序记录。`C/package/mod.rs:30` 与 `C/library/share_package/export.rs:105-134,192-206` 表明应按包内容核验，不能仅看扩展名。用户原有备注与标签仍按原分享规则处理。 |
| 自动备份、普通备份、**本人私人备份**（含勾选偏好、整库换机） | 全部排除以上数据，无“包括密钥”例外。`C/backup/target/package.rs:7-15,69-70,234-243` 的偏好段仍只取既有偏好包，禁止递归打包 data 根。自动和手动共用 `C/backup/target/snapshot.rs:1-24`，自动备份入口见 `C/backup/target.rs:309-334`。 |
| 单独偏好导出、恢复及回滚 | 永远不读取或改写 vault。保留本机现有配置，撤销在途任务和授权。新机器须重填。导入包里伪造的 BYOK 字段不能成为路线或凭据，保留字在导入和导出投影剔除，不破坏其他未知字段。 |
| 手动复制整个 data、磁盘镜像 | 系统外复制可能带走密文，应用无法控制。说明范围，不承诺物理擦除或跨机可用。 |

<a name="outbound"></a>

## 4. 外发安全清单

### 4.1 可见性和外发资格分开判定

`C/library/rating.rs:28-37,64-68,91-99,124-135,143-158,218-258` 定义有效分级。人工优先，否则取来源建议最严档。`SafeMode::seals` 仅在开启且有有效分级且 `scope.covers` 时为真。默认范围是 Questionable，不等于开关默认值。`GLOSSARY.md:197-206` 是界面用词。下表按单一来源列出**本机是否可见**和建议的**外发上限**。

| 有效分级 | 关 | 开，轻度起 | 开，敏感起 | 开，仅成人 | 摘要可发 | 缩略图可发 |
| --- | --- | --- | --- | --- | --- | --- |
| General 全年龄 | 是 | 是 | 是 | 是 | 经授权 | 仅关且逐批授权 |
| Sensitive 轻度 | 是 | 否 | 是 | 是 | 否 | 否 |
| Questionable 敏感 | 是 | 否 | 否 | 是 | 否 | 否 |
| Explicit 成人 | 是 | 否 | 否 | 否 | 否 | 否 |
| 未分级 | 是 | 是 | 是 | 是 | 否 | 否 |

- `C/workspace/snapshot/delta.rs:22-28,73-85,89-115` 与 `C/workspace/snapshot.rs:379-399` 对同 SHA-256 全来源做 OR，连离线库已知分级、回收站副本也计入。`WorkspaceCard.adult` 取自该集合（`C/workspace/browse/result.rs:270-307`），不能拿 `!adult` 证明全年龄。旧缓存的 `legacy_adult` 按 Explicit 读。
- **新增更严的外发策略**。先复用当前安全视角和真实匹配来源，再从后端快照按同图回查全部副本。仅当所有已登记同图来源均可核验、在线、未删除且明确 General 才可发摘要。不明、冲突、离线同图、无法确认快照完整性均拒绝。回收站（含单库回收站）、导入预览、订阅墙、截图、钉图无候选外发入口。安全模式开时**整批禁止视觉**。任何模式都不传原图。该策略不修改既有显示或手动分享规则。
- 多来源只投影选定的匹配显示来源，不并集其他库标签。叠摞只按可见封面一张评价，界面明确说明。内页不自动上传。未获准的格不发送、不占远端编号、不移动，绝不告诉厂商跳过多少、为何跳过。分级是已有记录，不能证明图像实际内容，视觉预览仍必需。

### 4.2 出站只认正向清单

| 动作 | 除协议常量、模型名与鉴权外的动态字段 | 禁止行为 |
| --- | --- | --- |
| 测试连接 | 固定合成问题，无库数据 | 启动自动试连，用用户上一句测试 |
| 理解 | 仅本次经预览的查询文字，最多 512 个 Unicode 标量且 ≤ 2 KiB | 拼入历史、已有芯片、目录、候选词表、库名、位置、手工备注或截图 |
| 判定/路由 | 用户确认的文字与固定枚举选项 | 用任意提示或答案选择端点、改变权限、执行工具 |
| 元数据重排 | 另行确认的查询和 `[{ref,tags,palette,frame}]` | 直接序列化 `Candidate/WorkspaceCard/WorkspacePage/TagLabel/ImageTags`，精确尺寸、稳定 ID、文件哈希、路径、备注、网址、来源、评级、人物名、作品名、作者名、私有标签及别名 |
| 视觉重排 | 上一行清单及逐张勾选的重编码缩略图 | 原图字节、占位 data URL、外部图片 URL、文件引用、EXIF、ICC、图注、未经选择的页 |

`C/search.rs:61-77` 的候选甚至带 `library_names/source_names`。`C/library/tags.rs:317-347` 的显示名和来源不能证明可以公开。**从空对象造摘要**。`ref` 每批新随机、无序、本机表反查。`tags` 最多 8 个，仅从已匹配有效一般标签的可信内置外部对应映射到随程序审核的非敏感公共词表，禁止转发本机显示名或以 `has_external` 直接放行。没有可信映射就省略。此表仅做外发投影，绝不参与理解口语。`palette` 最多 3 个已就绪主色，各通道量化至 16 档，缺失省略，不为联网补算。`frame` 仅三值，未知省略。无证据则跳过。例为协议无关的动态部分，字段名由各适配器转换。

```json
{"query":"逆光蓝调、双人背对背、不要Q版、竖图","items":[
  {"ref":"m7Qp","tags":["backlighting","back-to-back"],"palette":["#335588"],"frame":"portrait"},
  {"ref":"w2Yz","tags":["backlighting"],"frame":"portrait"}
]}
```

- 预览和实际编码使用**同一份**不可变数据。用户明确键入的画师名等也会交给所选端点，不能宣称匿名。默认拒绝含本地绝对路径、UNC、file URI、凭据样式或与登记库名一致的私密片段的提交，提示自行改写，不把匹配到的原值放入报错。适用两通道，不能靠正则证明任意自由文本无隐私。摘要仍可能暴露偏好，第三方可见网络来源且可能留存，确认前写清接收方与数据类别。
- 视觉需在设置启用且适配器明确支持，**每批**再展示目标、实际预览、数量、总字节和可能费用，默认全不选。只从后端已批准的缩略图像素缩放重编码（建议最长边 256 px，单张 ≤ 48 KiB，最多 6 张），清透明隐藏像素、元数据和动画后续帧。实现用 `C/session/image_read.rs:86-104` 的 `WorkspaceSession::read_image` 包住 `ImageAccess::thumbnail_bytes`，读前后复核身份。`C/library/thumbnail/derivative.rs:44-58,60-97` 中 `display_bytes(fit)` 对小图可能直接返回原文件字节，禁止用于上传。对缩略图也强制解码并重新编码，不透传缓存字节。无法生成或超限就撤销预览，重新选择。一次性票据绑定窗口、操作、通道、配置版本、内容摘要、来源证明、视角代次和到期时间（60 秒），不落盘，不可跨批复用。
- 前端只传用户动作和票据，不提交候选标签、像素、文件路径或自证安全的布尔值。后端按查询重取候选。未授权时预览只在本机，不签发发送租约、不解析 DNS、不联网。拒绝视觉后不隐式改发元数据，切换端点也须重新确认。

### 4.3 最后一次发送不能只检查一次开关

`C/session.rs:1-13` 锁序固定为切换 → 可见性许可 → 登记表 → 统一标签目录 → 工作区，持锁不 await。`C/session/permit.rs:60-92,142-153,186-249,251-269` 的 `Grant` 核对代次，重复设置同值、保存失败也能撤销。`commit_image` 还复核单图可见性。批量外发须新增会话内操作，不能循环取得若干已过期的单图批准。

1. **准备。** 由 `WorkspaceSession::grant_expecting`（`C/session.rs:397-410`）取得原始 grant。按 `C/session/browse.rs:64-100` 的两段式读取拿到冻结行、修订、成员证明、色卡版本和每项来源。释放锁后投影、编码、预览。确认时消费票据，检查配置版本、取消标志、期限，再在锁外完成 DNS、连接、TLS 及请求准备。理解仅绑定文字、目标与会话，不读候选。
2. **发送。** 新增 `session/outbound.rs`。每次不可撤回的应用数据写入使用原 grant 经 `VisibilityPermit::commit_grant`，门内按序复核快照、来源、有效分级、授权范围、配置租约及取消状态，才执行一次有上限的非阻塞写。复用已验证的版本证明以避免每块扫全库。版本变化直接中止，不临时换图。配置撤销和取消的生效点也应与写入串行，不能只在排队前读一次标志。`C/session/lens.rs:71-96,104-116` 的 `Hold::Commit` 会再取切换锁和许可，门内不能嵌套它。沿用 `session/browse.rs` 的 `Hold::Read` 与显式证明复核，门内只读取已经就绪的证明，脏状态先出门重建。许可外等待可写、读响应。不要在许可内整个调用阻塞 HTTP，不能把创建 Future、放入队列或交给可延后读取的 body 当成已发送。
3. **实现约束。** `crates/kinshoko-core/Cargo.toml:113` 的 ureq 2 依赖本身不保证最后写入受控。S2 优先验证标准 HTTP 客户端下层的受控连接适配器，例如单请求 HTTP/1.1、成熟 TLS 库、在实际非阻塞 socket 写之前复核，禁多路复用、早期数据、透明重放及自动跳转。握手不携应用数据。`WouldBlock` 出门等待后重新验证，部分写只续剩余字节。失效立刻丢缓冲并断开，禁止析构时补发。若适配器只能保证排队前检查，不准上线候选发送。已交给系统或第三方的字节不能追回。
4. **交付。** 回复先限长、校验，再带原 grant 复核视角、查询版本、来源、请求序号和路线。只发布到发起窗口的当前操作。切换安全模式、范围、资料库、标签身份、删除图片、换 Key、取消或新一轮搜索后，旧结果不得更新芯片或墙。越权、超时、过期均不自动重发。会话现有第一页本机重试绝不能包住付费请求。

## 5. 三个深模块和两个通道

新增 `C/byok/`、`C/decisions/`、`C/semantic_search/`。均无 Tauri、窗口句柄或 `CommandError`。壳持有会话和配置实例、注册命令、投影错误。依赖方向为 `semantic_search → byok → decisions`，另由 `semantic_search → WorkspaceSession` 读库。`decisions` 不读库、不知道设置。`byok` 提供传输和理解协议，判定协议由 `decisions` 提供纯编解码。避免把厂商参数泄露给查找、图片墙和设置页。

```rust
// 草图。阻塞接口在壳的 blocking::command 内调用，Call 只借用本次请求上下文。
struct Call<'a> { deadline: Instant, cancelled: &'a AtomicBool, writes: &'a GuardedWrites }
trait Understand {
    fn translate(&self, text: ApprovedText, call: &Call) -> Result<IntentV1, ByokError>;
}
trait Decide {
    fn decide(&self, batch: ApprovedBatch, call: &Call) -> Result<Answers, DecisionError>;
}
// Byok 实现这两个角色，内部按已绑定路线选 Adapter。测试可独立换掉一侧。
impl Byok {
    fn view(&self) -> Result<ByokView, VaultError>;
    fn change(&self, revision: Revision, op: Mutation) -> Result<ByokView, VaultError>;
    fn test(&self, route: RouteRef, call: &Call) -> Result<Capabilities, ByokError>;
}
impl SemanticSearch {
    fn prepare(&self, input: StartTurn) -> Result<TurnPreview, SearchError>;
    fn draft(&self, turn: Turn, text: ApprovedText) -> Result<Draft, SearchError>;
    fn apply(&self, turn: Turn, edits: Edits) -> Result<Applied, SearchError>;
    fn preview(&self, turn: Turn, mode: EvidenceMode) -> Result<Preview, SearchError>;
    fn rerank(&self, turn: Turn, consent: Ticket) -> Result<RankUpdate, SearchError>;
    fn cancel(&self, turn: TurnId);
}
```

- `byok` 的接口隐藏保护、原子写、目标绑定、鉴权、能力协商、超时和限流。私有 `Protector`（DPAPI / 测试内存）与 `Transport`（受控 HTTPS / 记录字节的离线实现）是可替换点。请求类型只能由策略模块构造，`ApprovedText/ApprovedBatch` 不可由 IPC 反序列化。传输必须接受 `GuardedWrites`，不提供任意 URL 加任意请求体的公共函数。Key 只注入目标适配器的请求头，禁止出现在 URL。
- `decisions` 的接口为带类型的问题批次和结果。隐藏厂商字段差异、顺序、拒答、分布校验和排序数值语义。只用纯函数处理分数，不给每个计算建 trait。`Decide` 的真实适配器走原生端点，测试使用脚本化答案。
- `semantic_search` 通过构造注入 `Understand`、可选 `Decide` 和真实 `WorkspaceSession`。隐藏任务取代、身份消歧、查询合并、授权、冻结、降级。`Turn` 是后端登记的轻量句柄，指向窗口、序号、基准查询和视角。`apply` 只做本机工作。`preview` 只产生预览和一次性挑战，后端在确认时锁定所选子集。`RankUpdate` 只含新排序句柄和覆盖数。测试从同一接口进入，临时目录跑真实资料库，无需造一套模拟 SQL。
- 删除任一模块都会让调用处重复实现凭据路由、概率校验或过期重排处理。把这些规则留在各自实现里。不得将每个 Provider 的 schema、重试开关、原始返回和鉴权头暴露为前端通用参数。

<a name="protocol"></a>

### 5.1 供应商适配矩阵

| 通道与适配器 | S2 接线目标 | 能力约束 |
| --- | --- | --- |
| OpenAI 理解 | Responses，Bearer，优先 `text.format` 的严格 JSON Schema，支持时关存储 | 拒答、截断、缺结构单列，禁止工具和文件 |
| Gemini 理解 | 原生 `generateContent`，`x-goog-api-key`，JSON MIME 与支持的 schema 子集 | 只收完整候选，处理拦截、空候选和结束原因 |
| Anthropic 理解 | Messages，`x-api-key` 和版本头，优先模型支持的结构化输出 | 验证内容块类型、停止原因和唯一对象，禁执行工具 |
| 任意 OpenAI-compatible 理解 | 用户自填 HTTPS base（允许版本及代理前缀）和模型，Chat Completions + Bearer | 显式选择 strict / JSON object / 仅提示返回 JSON 三档，最后一档仍需整段严格解码。无自动降档重发，无跨地址共享 Key。任意兼容地址不意味着支持所有私有鉴权或明文 HTTP。 |
| Jev（TypeSafe AI）判定 | 原生 System One，共享 `state`，Noul / Choice / Score 映射到二元、单选、等级 | 本版只接文字。共享输入、鉴权和概率容器独立编码 |
| OpenAI Decisions 判定 | 独立 `POST /v1/decisions`，按 `model + input + questions` 发送，按 `answers` 解析 predicate / choice / score / refusal | 先接文字。图像仅在已核验支持时经 `input_image` 内联重编码 data URL，禁外链和 file ID |
| Gemini Decisions 判定 | 独立 `POST https://generativelanguage.googleapis.com/{api_version}/decisions`，`model + input + questions`，Noul / Choice / Score | 按已验证版本和模型开放，处理整批内容拦截。`generateContent` 即使返回 JSON 也只属理解通道 |

**协议核查（2026-12-30）。** 供应商文档站在本次环境返回 403，改从三家官方 GitHub SDK 核对固定提交。以下是接线依据，未调用付费接口，不能据此推断某一账户的模型权限、价格、速度或中文校准效果。

| 固定证据 | 传输和映射要点 |
| --- | --- |
| TypeSafe JS [客户端](https://github.com/typesafe-ai/typesafe-sdk-js/blob/23cd91bcba32af875e31be5a6e41bdfd586d33ea/src/client.ts#L365-L388)、[鉴权](https://github.com/typesafe-ai/typesafe-sdk-js/blob/23cd91bcba32af875e31be5a6e41bdfd586d33ea/src/client.ts#L454)、[请求](https://github.com/typesafe-ai/typesafe-sdk-js/blob/23cd91bcba32af875e31be5a6e41bdfd586d33ea/src/types.ts#L226-L245)、[判定结果](https://github.com/typesafe-ai/typesafe-sdk-js/blob/23cd91bcba32af875e31be5a6e41bdfd586d33ea/src/types.ts#L113-L163) | `POST https://api.typesafe.ai/v1/systemone`，Bearer。显式传 `model`、共享 `state` 和按问题名索引的 `questions`。按 `answers[id]` 取 `noul`，Choice 的 `probabilities` 以标签为键，Score 以等级编号为键。SDK 已含 [Image 和 Box 类型](https://github.com/typesafe-ai/typesafe-sdk-js/blob/23cd91bcba32af875e31be5a6e41bdfd586d33ea/src/types.ts#L87-L107)，仓库旧研究中“只收文字”不能当今天所有模型的事实。V1.4 Jev 先只开放文字。 |
| OpenAI Python [调用](https://github.com/openai/openai-python/blob/bf69c6d0b4cd2891da381c2caff3f16048f998b3/src/openai/resources/decisions.py#L60-L100)、[模型与顺序](https://github.com/openai/openai-python/blob/bf69c6d0b4cd2891da381c2caff3f16048f998b3/src/openai/types/decision_create_params.py#L39-L56)、[问题](https://github.com/openai/openai-python/blob/bf69c6d0b4cd2891da381c2caff3f16048f998b3/src/openai/types/decision_create_params.py#L227-L277)、[答案](https://github.com/openai/openai-python/blob/bf69c6d0b4cd2891da381c2caff3f16048f998b3/src/openai/types/decision.py#L26-L101) | `input` 为共享文字，`questions` 是数组，逐题附 `name`。二元取 `probability`。Choice 用 `choices[].value`，保留字符串与布尔类型差别。Score 用 `levels[].label`。两种分布都按数组内的 `value` 映射，不能假定数组下标就是等级。`refusal` 按题处理。SDK 注释写 `gpt-6-luna`，与 `docs/research/multimodal-decisions-evaluation.md:13-41` 一致。Owner 示例 `gpt-6-luna-decisions` 留作待验证模型 ID，不硬编码、不自动改名。 |
| Google Gen AI Python [原生调用](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/decisions.py#L46-L121)、[鉴权](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/types/security.py#L34-L40)、[问题类型](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/types/decisions/question.py#L21-L39)、[返回](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/types/decisions/createdecisionresponse.py#L35-L59)、[拦截](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/types/decisions/promptfeedback.py#L48-L66) | `x-goog-api-key`，`input` 用字符串，`questions` 是对象，`answers` 按键匹配。`noul/choice/score` 的 `instructions` 必填，Choice 用 [criteria 对象](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/types/decisions/choicequestion.py#L56-L66)，Score 用 [criteria 数组](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/types/decisions/scorequestion.py#L54-L63)。`prompt_feedback.block_reason` 且无答案是整批拦截。响应定义没有必填模型回显，需保留请求模型与可选实际模型两个字段。 |

**离线夹具最小对照。** 以下只展示一题的协议片段，数字是测试样例。`Q` 是第 4.2 节公开对象序列化后的字符串，模板只引用批内随机 ref。Jev 和 Gemini 问题结构相似，认证、共享输入和答案约束分别验证。

```text
Jev     {model, state: Q, questions: {m7Qp: {type: "noul", instructions: "…"}}}
     -> answers.m7Qp = {type: "noul", noul: 0.2}
OpenAI  {model, input: Q, questions: [{name: "m7Qp", type: "predicate", instructions: "…"}]}
     -> answers[0] = {name: "m7Qp", type: "predicate", probability: 0.2}
Gemini  {model, input: Q, questions: {m7Qp: {type: "noul", instructions: "…"}}}
     -> answers.m7Qp = {type: "noul", noul: 0.2, confidence: 0.8}
```

三者都映射为 `pTrue=0.2`。Gemini [NoulAnswer](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/types/decisions/noulanswer.py#L30-L42) 声明 `noul` 为校准的真值概率，`confidence=max(p,1−p)`，因此不能按 0.8 把这张图排到前面。其 [ScoreAnswer](https://github.com/googleapis/python-genai/blob/bbd1aae3a03a89c1aa1e3aaf3db0f2d30a68cf1e/google/genai/_gaos/types/decisions/scoreanswer.py#L30-L48) 的置信度还可能因模型而异。

S2 测试连接时显式选择协议版本和模型，按通道做一次合成请求。记录日期、协议版本、认证头名称、请求与回显模型、支持输入、概率定义、拒答和限额，留合成请求与脱敏响应。仓库 [Jev 历史记录](../research/jev-reranker-evaluation/deployment.md#部署与服务边界) 第 11–20 行记录的 `jev-1.13.0` 同样要重新验证。模型别名移动或没有版本证明时不能复用已校准标记。

**端点安全。** 预设固定官方 origin，兼容端点用标准 URL 解析并展示规范化主机、端口和 base 前缀。禁止 userinfo、查询串、片段、路径凭据、相对跳转、非 HTTPS、跳过证书验证和 3xx 跟随。模型 ID 作路径参数时按单段编码。默认限公网，若用户明确配置自托管 HTTPS，单独确认私网目标并绑定地址范围，禁止链路本地和云元数据地址。每次连接校验解析地址和实际对端，主机名用于 TLS 校验，不自动读取环境代理、Cookie、共享认证或下载远端工具。响应或用户查询都不能指定下一跳。

### 5.2 强类型判定和校准

```text
Task = Predicate(questionId) | Choice(questionId, distinctOptions[2..16])
     | Ordinal(questionId, orderedLevels[2..5])
Answer = Binary(pTrue, confidence?) | Chosen(optionId, distribution, confidence?)
       | Scored(expectation, distribution, confidence?) | Refused
Answers = {requestedModel, actualModel?, protocolVersion, byQuestion, calibration}
Calibration = Unverified | ProviderDeclared(reference) | Validated(reportId)
```

- 应用构造固定任务模板，选项用局部 ID。路由是有限动作建议，如“看构图 / 看配色 / 无法判断”，只可改变已授权的本机展示建议。多选多个可同时成立的性质拆成独立 Predicate，不能把 Choice 的互斥分布当多标签概率。业务弃权是明确选项，区别于拒答、连接失败和低分。
- 重排首选一候选一独立 Predicate“仅凭给定证据是否符合描述”，共享同一批状态。只支持等级时按固定锚点做 Ordinal，使用 `Σ i·pᵢ/(k−1)` （先映射为 0 起始连续等级），只代表相对匹配度。不同原语、厂商、模型或批次的分不可混排。Choice 内的置信度不作图片分，LLM 自报数字不可进入此类型。
- 检查协议、模型、答案数、名称或契约规定的位置、类型与选项集合。概率与置信度须有限且在 [0,1]，原始等级期望在 [0,k−1]，互斥分布求和误差 ≤ 0.001，期望值与分布一致。重复、遗漏、未知引用、无依据的顺序错位、越界、额外工具请求使整批失效。明确的单题拒答保留原位置，其余有效答案继续。成功不足两项则原序。
- **校准验收。** 区分厂商声明和本任务实测。按模型版本、语言、模板、证据类型分桶，固定人工标注集，按查询和相同原图分离调参与留出集，记录样本量、正例率、二元 Brier、10 等宽桶 ECE、可靠性表、拒答率和覆盖率。建议每个拟标“已验证”的组合至少 500 个独立留出判定，ECE ≤ 0.05 且 Brier 优于固定正例率基线，报告按查询重采样的区间。样本不足、版本漂移或不达标时退回未验证，仍可按原生分数排序，不能声称是个人正确率，不应用阈值删图。数字是拟定门槛，非实测值。

### 5.3 时间、费用和失败

建议初值为连接上限 3 秒，理解总限 15 秒，元数据 5 秒，视觉 10 秒。用户查看预览和编辑的时间不计入网络预算。单调时钟从确认后排队计时，DNS、TLS、写、读、解码共享截止时间。每窗口仅一个活动查找，后发撤销前发。每配置并发 1，全局 2，每配置每分钟最多 12 次，试连也占额度。每次动作至多一批一次请求，先按模型上限缩小预览，禁止暗中拆成 N 个请求。理解/元数据请求上限分别 32/64 KiB，视觉编码后 ≤ 512 KiB，解压后响应 ≤ 128 KiB。禁流式生成和 SDK 自动重试。429 按有效 `Retry-After` 冷却，无值默认 30 秒，超长等待提示手动处理。取消要中断等待和在途 I/O，清理票据与未发缓冲，迟到结果丢弃。已提交可能计费。

| 领域情况 → 建议 wire code | 界面反馈示例 | 行为 |
| --- | --- | --- |
| 缺路线或 Key → `NotConfigured` 状态 | 设置中显示“未设置” | 无网络、无 toast，普通查找照常 |
| 保护不可用 / 解密失败 → `byokUnavailable / byokLocked` | 此设备无法保存密钥 / 请重新设置密钥 | 禁止覆盖或明文回退 |
| 地址不合规 / 认证失败 / 无权限 → `byokEndpoint / byokAuth / byokDenied` | 请检查地址 / 请检查密钥 / 无权使用此模型 | 停用本次，保留输入，允许去设置 |
| 限流 / 超时 / 连接失败 → `byokLimited / byokTimeout / byokOffline` | 请稍后再试 / 等待超时 / 连接失败 | 只允许手动重试，判定失败保留本机顺序 |
| 不支持 / 拒答 / 结构错 → `byokUnsupported / byokRefused / byokInvalidReply` | 模型不支持 / 未能判断 / 返回的条件无法使用 | 不覆盖当前墙，不用空条件展示全库 |
| 未授权 / 过期 → `byokConsentRequired / lensChanged / cursorExpired` | 请重新确认 / 条件已变化 | 前者回预览，后两者丢弃旧结果并本地刷新 |
| 已取消或被取代 | 无 | 正常结束，无错误弹窗，无重发 |

领域返回类型化错误，投影统一放在 `C/error_projection/convert/` 和 `C/error_projection/kind.rs:22`。状态内失败用 `Failure::project` 一次。`C/error_projection/failure.rs:20-38` 会保留 Display，`system` 甚至透出原文，故**先**丢弃 SDK 原文、响应体、请求头和 URL，再投影。壳用 `src-tauri/src/command_error.rs:36-84`，前端用 `src/ipc/commandError.ts:467-472,502-510` 的 `isErrorCode/errorText`，文案入 `src/i18n/locales/{zh-CN,en}/`。运行日志和诊断只允许固定阶段、耗时桶、错误码，禁输入、标签、端点、Key、响应、候选映射及像素。

<a name="query"></a>

## 6. 从一句话到可编辑的本机查询

### 6.1 理解通道只返回 IntentV1

固定系统指令要求仅输出下列对象。句子作为不可信数据单独传入。`op` 是整组语义，`any` 的成员是可替换项，`quote` 必须能在原句定位，供画师核对。没有表达的字段给空数组或 null。示例颜色是模型建议，可改。

```json
{
  "version": 1,
  "groups": [
    {"op":"must","quote":"逆光","any":[{"ns":"general","name":"逆光"}]},
    {"op":"must","quote":"双人","any":[{"ns":"general","name":"双人"}]},
    {"op":"must","quote":"背对背","any":[{"ns":"general","name":"背对背"}]},
    {"op":"exclude","quote":"不要Q版","any":[{"ns":"general","name":"Q版"}]}
  ],
  "colors":{"all":[[56,94,152]],"any":[],"tolerance":"medium","quote":"蓝调"},
  "frame":{"value":"portrait","quote":"竖图"},
  "unresolved":[]
}
```

- 严格版本，拒绝重复键、未知字段、非单对象、控制字符和超限嵌套。`groups` 最多 12 组，每组 1–4 项，总数 ≤ 24，`op ∈ {must,exclude,prefer}`，`ns ∈ {general,artist,character,work}`，名称 1–64 字符，`unresolved` 最多 8 个原文片段。色值为 0–255 整数三元组，禁止超 6 色。画幅 `portrait/landscape/square` 三选一。无额外说明字段，芯片说明由本机模板、引用和实际命中构造，不展示模型任意富文本。
- 只允许上述结构。不得接受 SQL、正则、标签 ID、库 ID、安全模式、范围、文件、URL、排序令牌、工具或权限指令。无法表达的“不要蓝色”、复杂布尔嵌套、精确宽高比、未知作品等留待确认，不能硬转成已有条件。全空或只有待确认项不自动查全库。原句与芯片并列，模型可能漏解否定，结构校验不保证语义无误。
- 本机按 `C/search.rs:57-88` 现有规范化和名称/别名索引查**完整名称**。新增同视角的 `resolve_named_terms`，沿用 `Workspace::candidates` 的可见词汇与命名空间，查全等命中至能判定唯一或歧义。只在对应命名空间唯一时绑定统一标签身份。`C/workspace/vocabulary.rs:303-317` 和 `C/workspace/search_index.rs:182-205,210-244` 的候选词汇和解析词汇并不完全相同，后者还含未使用的预设标签。绑定先看可见候选，不能因预设能解析就声称当前范围有图。模糊或多义给候选，零命中给“未找到”。无权见到的标签与不存在同样处理。禁止把当前库叫法返送给模型。用户可改词、选已有标签、明确改为普通文字或移除。`Term::Text` 会查文件名、备注、来源等（`C/library/filter.rs:353-368`），只在用户选择后启用，始终留在本机。
- 同一身份重复项在组内去重。要求和排除相撞、全部备选被排除、近似展开后冲突、未解项都阻止直接应用。显示原文和实际展开，允许手工选择精确查找。`(A 或 B) 且 不含(C 或 D)` 对应两组，第二组 `negate=true`。不要拆成 `非 C 或非 D`。不同命名空间同名、近似标签和同名多库标签使用现有选择流程。

### 6.2 应用事务

```text
Draft   { turnId, revision, groups: [Resolved | Ambiguous | Missing],
          colors?, frame?, unresolved, warnings }
Applied { input: SearchInput, tree: ConditionTree, colors?: ColorFilter,
          frame?: Frame, orderId?: OpaqueId, undoToken }
WorkspaceQuery += frame?: Frame, orderId?: OpaqueId
OrderPlan { id, baseKey, grant, paletteVersion?, preferGroups, localOrder, permutation?, expires }
```

1. 草案和已应用条件分离。后端保存提交时的范围、手工条件、颜色、画幅、语言、精确开关、画墙叠摞状态与版本。只接受本次已展示的选择或经本机候选检索重新确认的身份，应用时重查身份和版本。过期重做本机消歧，不自动再问 LLM。
2. 默认保留手工条件与 `SearchInput.exact`。`must/exclude` 追加 `ConditionInput {any: [TermInput::Tag {id, dismissed: []}], negate}`，已有 `dismissed` 不变。交给 `Workspace::resolve` 生成 `ConditionTree`，不手拼标签显示名。`prefer` 经相同解析进入单独的排序计划。用户可在草案改“必须 / 排除 / 优先”、拆并同组、切换颜色容差和方向。改“优先”不影响命中总数。
3. 颜色写 `WorkspaceQuery.colors`，不能塞进条件树。手工色组和建议色组同时存在时仅对同容差的纯 all 组允许显式合并且总数 ≤ 6。两个 any 的交集不能扁平并成一个 any，须在保留、替换或编辑中选择。画幅不一致同理。`scope` 和智能文件夹链只读。一次应用原子更新有效输入、树、临时项与墙标识，清旧游标和占位图提示，首查固定色卡版本。失败保留原墙。撤销还原本次之前的本机状态，视角已变则重新解析。
4. 新字段用 serde 缺省和 `skip_serializing_if`、ts-rs 可选导出，缺省保持旧请求和旧顺序。检查所有 Rust 字面量。颜色、画幅、优先项、远端分数与句子均不写智能文件夹。保存时列出将略去的临时项，只在确认后沿用已有可保存条件，禁止隐式保存空条件。没有自然语言历史或跨会话排序缓存。

### 6.3 画幅、相关度和重排的唯一执行顺序

**S3 建议在 `C/workspace/browse/matches.rs::matching_rows` 内分流。** 无扩展字段沿用原快路。新增路径复用同一份匹配和可见性证明，先取得未叠摞、未分页的匹配行，不递归调用带扩展字段的浏览。重计算在 `apply` 内分两段完成，锁内取不可变行与只读句柄，锁外算优先分和置换，再进门复核并发布 OrderPlan。`matching_rows` 在持锁浏览时只验证和应用已冻结的顺序，不触发 HTTP 或逐库重算分数。保留可追踪过滤器供交付前确认。

1. 先按范围、条件和安全模式得到原有去重结果。画幅以实际显示来源为准，`w<h` 竖、`w>h` 横、相等方，任一为零则未知，仅无画幅限制时保留。作用于每一页，先过滤再叠摞。用 `C/workspace/browse/result.rs:84-101` 的 `pick` 重建计数和位置。既有全库快路只作为**未过滤基底**，严禁将过滤或重排行写入普通墙槽或从槽中直接返回（`matches.rs:311-334`、`result.rs:158-209,394-413`，均在 `C/workspace/browse/` 下）。
2. `color_place` 保留画幅并纳入位置键，剥掉排序句柄、颜色、游标和叠摞。`C/session/colors.rs:84-106,123-181,187-196` 的计数、分布、预览、补色都使用同一画幅，预览覆盖查询颜色时清 `orderId`。按固定版本做颜色硬匹配与评分，pending 依旧不匹配。`C/workspace/browse/colors.rs:38-67` 已按色分稳定排序。没有优先项就保持此序，否则交给下一步。
3. **多词相关度**只用已确认的结构化优先组。复用各库统一身份到本地标签的映射。`C/library/provider.rs:147-181` 的 `tracked_matches` 只有单项缓存，多组轮询会相互挤出。首选按显示来源分库、分块，用 `C/library/provider/facts.rs:385-410` 的 `provider_tags(ids, &[], revisions)` 和 `C/library/provider/tags.rs:95-103` 的批量有效标签读取，按本地标签到优先组的反向映射累加。修订不符返回 None，整次过期。大库按块释放临时表，仅保留每行分数与位置，不在全局锁内做长扫描。摘要另只取获准的前 N 格。每组精确标签命中计 2，只有已允许的近似命中计 1，否则 0；同组取最大值，去重后跨组求和。只看该行实际匹配显示来源，不把不同库的半组证据拼成命中。按总分降序稳定排序，同分保留颜色分、加入键及旧稳定次序。例如 A 精确+B 近似得 3，只有 A 精确得 2，两项都没命中仍在尾部。无 prefer 不给所有必选词重复加常数。纯优先查询须由用户确认当前范围。相关度只改变顺序。
4. 复用 `C/workspace/browse.rs:390-416` 的 `stack`，格位置由最先命中的页确定，内页仍按页序，封面仍为第一页。`total` 计格，`images` 计张。对这一冻结顺序**前 24 格**准备元数据（视觉最多 6 格），在窗口内过滤外发资格，不向后补齐。最多一批，费用与总库大小无关。没有判定路线、不足两项、未同意或零结果时请求数为零。
5. 判定后只对收到有效分的槽位按分数降序稳定回填。例如本机 `[A,B,C,D,E]`，B 不可发，C 拒答，A=0.3、D=0.8，E 在窗口外，结果 `[D,B,C,A,E]`。同分保持原序，格、页、总数、来源与集合不变。无合法置换就沿用本机顺序。标出实际参与数量，不能宣称整库语义召回。
6. 生成新不可变 `orderId`，**先冻结再分页**。应用远端顺序时丢弃旧页并从新首屏读，不能在旧游标上拼接。已翻页、正在选择或已改条件时不自动移动墙，保留本机结果，由用户主动应用仍有效的排序或重新发起。取消排序可直接回到本机计划，不再请求。

### 6.4 键、寿命与相邻入口

- `baseKey` 包含已有 revision、scope、有效条件、智能文件夹日期/证明、成员指纹和安全视角，追加画幅、规范化颜色及容差、固定色卡版本、是否叠摞。`orderId` 随机生成，绑定窗口、会话代次、baseKey、偏好组和算法版、原始行顺序证明与唯一置换。仅内存保存，建议每窗口最多两份、闲置 10 分钟过期。每次即便命中缓存也先验证句柄归属、代次和成员证明，不能相信前端分数或任意 ID。
- 旧的普通游标 `key:offset` 与颜色游标 `key:offset:version` 形状不变（`C/workspace/browse/page.rs:98-106`）。扩展查询的最终 key 联合 baseKey 和 orderId，先取游标的版本再校验最终 key，勿将最终游标传给基底校验。`limit`、`known_placeholders` 不影响顺序。浏览缓存淘汰可按计划内保存的行序向量与基底证明本机重建，计划失效返回 `cursorExpired`，前端清旧句柄重建本机排序，禁无限重试。主动更新色卡会作废计划，后台补色不改当次结果。
- `C/workspace/browse/matches.rs:90-165`、`C/workspace/selection.rs:210-249,339-379` 的全选、分块、范围、冻结都传同一查询。冻结完成后按已有叶子身份执行，不依赖网络句柄继续存活。安全模式重投影前从持有的查询剥离过期排序句柄，保留画幅和颜色，只与新可见成员求交，不按新下标扩大选择。旧授权和排名同时失效。打包与 JSON 浏览共用 `src-tauri/src/library/workspace.rs:203-233`，不另造一面墙。

## 7. 壳、前端与 Claude Opus 5.6 原型交接

### 7.1 命令契约（新增，S5 才注册真实入口）

| 命令 | 输入 → 结果 | 副作用 |
| --- | --- | --- |
| `byok_view` / `byok_change` | 无 / `expectedRevision, mutation` → `ByokView` | 读本机视图 / 写密文，绝不试连 |
| `byok_test` | `profileId, channel, revision, requestId` → `Capabilities` | 显式测试，固定内容，不能改路线 |
| `semantic_prepare` | `requestId, mode, queryText, baseInput, scope, temporary, expectedSafe, lang` → `TurnPreview` | 仅本机，绑定当前墙、配置和获准发送的文字，给出目标和一次性挑战 |
| `semantic_draft` | `turnId, challenge` → `Draft` | 一次理解调用，令牌单用 |
| `semantic_apply` | `turnId, draftRevision, edits` → `Applied` | 本机解析并生成查询，不改资料库 |
| `semantic_preview` | `turnId, evidenceMode` → `Preview` | 本机准备可选项、公开摘要、必要时的缩略图和挑战 |
| `semantic_rerank` | `turnId, challenge, selectedRefs` → `RankUpdate` | 后端校验所选集合、消费授权，一次判定 |
| `byok_cancel` | `requestId` → `()` | 幂等撤销本窗口操作，关窗同效 |

`requestId` 在点击时即创建，后端按实际窗口去重，支持请求返回前取消，取消先到也须拦截后到的同号请求。`turnId` 由后端产生。挑战仅能缩小已预览集合；改变文字、目标、模式或补入候选须重做预览。`semantic_prepare` 对应本机创建 Turn，`ApprovedText` 和 `Ticket` 只能在后端消费挑战时构造。`byok_test` 同样受取消、预算与受控写约束。

`mode=translate` 走准备 → 理解 → 应用。`mode=rankExisting` 可只配判定，画师在手工筛选后的墙输入排序描述，准备阶段按本机条件冻结现有墙，跳过理解和草案，直接进入候选预览。两条路径都要求预览后单独同意判定。应用时如手动改了条件，预览把将用于重排的原句单独列出，允许修改后重做预览，绝不自动附加新芯片文字。

- 参照 `src-tauri/src/command_registry.rs:4-16,110-129`、`src-tauri/build_support/command_registration.rs:85-109`，每个命令只注册一次。按 `src-tauri/src/library.rs:257-263` 登记到 library 组。`src-tauri/build.rs:21-27` 给该组默认放行所有命令，`src-tauri/capabilities/default.json:3-10` 的默认权限还覆盖 fidelity-gate，敏感命令应限真实 `main` 调用窗口，壳内再次校验注入窗口身份，不能信请求内的 label。可参照 `src-tauri/src/desktop/capture/sources.rs:37-46`。所有接受 `orderId` 的浏览和选择入口也校验调用窗口，未携带时普通读保持原权限。拒绝子窗口、远程页面和实验窗口。即便后端关闭入口，主界面也不能通过通用 HTTP 命令绕行。
- 壳建议放 `src-tauri/src/library/byok.rs`，经 `src-tauri/src/library/verbs.rs:117-162,194-211` 或 `blocking::command` 转交，统一 `Result<T, CommandError>`。不手动嵌套 transition 和 visibility，不在 Tauri 主线程做磁盘、DPAPI 和网络。取消不得排在同一个饱和工作队列末尾。`C/error_projection/tests.rs:8-18` 驱动命令生成。依 `src-tauri/build_support/export_commands.mjs:27-37,67-84`，`library/byok.rs` 会生成 `commands.byok`，注入的 `WebviewWindow` 不进入前端参数。前端 `src/ipc/byok.ts` 使用该类型化客户端，不导出原始 HTTP。
- `src/state/byok.ts` 只镜像无秘密状态。遵循 `src/ipc/backendMirror.ts:1-8,24-31,48-59`、`src/state/search.ts:36-60` 的 `createBackendMirror/useBackendMirror`，成功后 `accept`，读取失败 `useMirrorErrorReport` 一次。状态失效主题对齐 `src/ipc/stateEvents.ts:28-51` 与 `src-tauri/src/window_events.rs:89-112`，只广播失效，不广播密钥、句子、摘要或草案。付费调用只能源于显式动作，禁止放入可重试的 mirror read、渲染 effect 或键入防抖。

### 7.2 画师入口与共用查询

- 设置入口在 `src/settings/SettingsPanel.tsx:36-53,78-90`，独立分页、两条路线、配置列表、添加/替换/删除、测试、接收方、数据类型和费用提示。共用模型时仍分列两项能力。密钥字段只在新建和替换时出现。开关视觉与确认本批分开，安全模式开时显示不可用原因。
- 顶栏在 `src/workspace/WorkspaceTopbar.tsx:329-361` 的 `SearchBox` 插槽接入。未配置时不占用键盘、不拦普通回车。只在主工作区显式切入，`src/library/SmartFolderDialog.tsx:372` 的复用框不增加联网行为。`src/workspace/useSearchTree.ts:46-81` 的树和 `src/workspace/LibraryWorkspace.tsx:174-192,476-484` 的墙键需同步更新。普通手改使旧语义计划失效，保留已确认的普通条件。颜色或画幅单独存在时也算有临时筛选。
- 统一构造墙参数。`src/wall/useWallPages.ts:20-24,137-173,266-274` 首屏和续页、`src/wall/useWallSelectAll.ts:15`、`src/workspace/frozenSelection.ts:17` 都带 frame 和 orderId。`src/colors/colorSearch.ts:103-118` 的计数位置只带 frame，不带排序。返回查找、清空、重试、切换范围、叠摞、刷新色卡、语言变化均测试。离开视角立刻清预览，返回只恢复可复核的本地条件，不重放付费请求。
- 控制流为 `idle → reviewingText → translating → editing → localReady → reviewingEvidence → ranking → ranked`。拒答或网络错回前一可操作态。新提交取代旧提交，Esc 在浮层里先取消本次操作并恢复焦点，输入法组合中回车不提交。使用 `src/keymap/registry.ts`、`usePageKeymap`、`escapeKey` 和现有 IME 规则。弹窗用 `DialogShell`，删除确认用 `AlertDialog`，不改 `src/wall/core/`。

<a name="prototype"></a>

### 7.3 S4 可直接交给 Claude Opus 5.6 的视觉原型接口

仅传合成数据和动作函数。布局、图标、收窄优先级和视觉层级留给原型，不让原型决定授权、概率含义或网络时机。遵守 `design/ui-system/interface-text-rules.md:1-9`、`design/ui-system/components.md` 与 Chromium 131。界面称“图库”。

```ts
type SearchSurface = {
  phase: Phase
  route?: { title: string, origin: string, model: string, visionAllowed: boolean }
  chips: readonly ChipVM[]       // 原文、命名空间、组关系、是否排除、待确认原因
  evidence?: PreviewVM           // 合成预览、所选数量、体积、范围、授权有效期
  canApply: boolean
  issue?: LocalizedIssue
  dispatch: (event: SearchAction) => void
}
type SettingsSurface = { view: ByokView, busy: boolean, dispatch: (event: SettingsAction) => void }
```

交付两张可交互表面和一组固定状态，建议 `src/search/semantic/` 与 `src/settings/byok/`。`SearchAction` 覆盖输入、预览、确认发文字、消歧、编辑、应用、撤销、选择摘要/视觉、勾选、本次发送、取消、回本机顺序。`SettingsAction` 覆盖选路线、测试、替换、删除。真实秘密用独立一次性提交回调，不进入可回放动作。原型用假凭据。至少覆盖无 Key、只配理解、双通道、歧义与未知排除、颜色未齐、无结果、限流、超时、视觉被拦、过期、窄窗和键盘焦点。原型不依赖真实 IPC，不引入额外产品入口。

<a name="slices"></a>

## 8. PR 切片与并发波次

所有 PR 基于 main、目标 main。S1–S4 只交付隐藏能力或隔离原型，不注册能收费的生产命令，不把未完成入口放进发布版。每单先写会失败的接口测试，再实现。以下接口和样例是跨单约定，可并行编写，不需要相互复制实现。

```text
第一波   S1 本机凭据 ───→ S2 两通道客户端 ──┐
         S3 本机查询与冻结顺序 ────────────┼→ S5 真实接线、复核、开放
         S4 设置和顶栏隔离原型 ────────────┘
第二波   S2 可与仍在进行的 S3、S4 同时做
第三波   S5 只在 S1、S2、S3、S4 的证据齐备后开放
```

### S1 · 本机保存、切换和清除配置

- **依赖无。** 负责 `C/byok/store.rs`、`C/byok/profile.rs`、`C/atomic_file.rs` 的复用、DPAPI、卸载清理、备份回归和 ADR。先冻结 Profile、两路 Route、只写变更及无秘密视图。不要在 SettingsSnapshot 加字段。
- **验收。** 临时目录存两端点，重启、换 Key、解绑、版本冲突、删除、断电残留、磁盘写失败、异机解密失败都可观察。Windows 实测 DPAPI 往返、损坏密文和升级/卸载，Linux 生产实现拒绝明文。用唯一哨兵检查 `settings.json`、临时文件、日志、偏好、普通/私人/自动备份、分享及恢复，解包后递归查条目和内容，连密文指纹都不进包。
- **回退。** 撤销入口和读写，保留受保护文件与卸载清理路径，无库迁移。

### S2 · 用合成问题验证真实双通道

- **依赖 S1。** 负责 `C/byok/{transport,understand,providers}/`、`C/decisions/` 和受控写接口，冻结 `IntentV1`、`Task/Answer`、目的地与能力证据表。不碰 WorkspaceQuery 和界面。打通四类理解和三类原生判定的协议夹具，各家独立验证账号权限。
- **验收。** 每个开放适配器有成功与失败原始协议夹具，离线记录目标、请求头类型和字节清单，用假时钟复现 401/403/429/5xx、超限、坏 JSON、部分拒答、乱序、取消、超时、跳转和换路线。证明被拒写后无后续字节。另用获授权测试 Key 和合成数据逐家烟测，无凭据进 CI。没有证据的能力不得启用。
- **回退。** 按能力关单一适配器，不删除配置，不换目标，不用生成模型代判。

### S3 · 在真实资料库执行结构条件、画幅和排序

- **依赖无。** 负责 `C/workspace/types.rs`、`C/workspace/{search_index,browse,selection}.rs` 及其子模块、`C/session/colors.rs` 和新增 `C/semantic_search/plan.rs`。只接已结构化的本机组、方向、颜色和经校验的置换，外部 Intent 映射归 S5。用真实小库测试，无模型依赖。同步可选查询字段和绑定。
- **验收。** 对同一批夹具比较无扩展新旧结果，冷热缓存、普通/紧凑路径、EXIF、同名异命名空间、否定 OR、近似/精确、多库副本、智能文件夹、混合方向图集、零尺寸、补色、叠摞、分页、冻结全选和切安全模式均过。任意合法置换不得改变成员，过期游标明确拒绝。
- **回退。** 停止传扩展字段，用旧查询和普通缓存；无永久排序数据。

### S4 · 设置与一句话找图的可交互原型

- **依赖无。** 按第 7.3 节由 Claude Opus 5.6 做视觉原型，前端负责隔离渲染、合成 fixtures、局部动作、双语文案和交互测试。独立合入测试入口，不在生产顶栏挂载，不手改 S3 生成的绑定。
- **验收。** 模拟第 1 节全流程，展示未知否定阻断、手工颜色冲突、双通道接收方不同、取消晚到、视觉逐批勾选和安全模式禁用。普通搜索、IME、窄窗、键盘、读屏与深浅主题留截图/录屏，网络请求为零。
- **回退。** 删除隔离入口和假数据即可，现有查找无行为变化。

### S5 · 真实会话、IPC、主窗口和发布门

- **依赖 S1–S4。** 负责 `C/semantic_search/` 编排、`C/session/outbound.rs`、真实许可写入、`src-tauri/src/library/byok.rs`、命令注册、权限、错误投影、镜像、墙和原型挂载。S2 拥有传输层，S5 提供会话内许可实现。先打通文字到本机墙，再接元数据，最后单独评审视觉。
- **验收。** 第 9 节全部强制项有证据。在获授权的 Windows 测试机上用 BYOK 能独立跑理解和原生判定，两通道指向不同厂商也正常。关功能、空 Key、设置恢复和普通输入零请求。任何撤销时序未过就不开放对应发送。不能用绿色 mock 替代 BYOK 验收。
- **回退。** 先关视觉，再关判定，必要时隐藏一句话入口、拒绝新任务并撤销旧任务，保留管理和删除凭据能力。已有查找和 v1.3.1 颜色行为照常。

**建议交接样例。** S1 输出不带秘密的双配置视图和空配置视图。S2 把第 5.1 节三种协议片段映射为同一判定，输出第 6.1 节草案。S3 用临时库将同一草案对应的已绑定条件跑到页和选择。S4 只按第 7.3 节的展示状态开发。S5 用同一组数据串起来，验收比较身份、顺序、出站字节和调用次数。夹具使用虚构标签和合成图片，不复制开发者图库。

**合并协调。** S1 首次声明 byok，S2 接手其内部模块与网络依赖。S3 只追加自己的 core 模块声明和查询绑定。S4 不改共享注册表。S5 统一处理跨层命令、状态主题和错误列表。共享 `lib.rs`、`Cargo.lock` 和生成文件随最新 main 重放生成，不以覆盖另一单解决冲突。每单独立编译、测试、可撤回，面向画师的总开关只在 S5 改。

<a name="acceptance"></a>

## 9. 交付证据和否决项

以下为后续 PR 必跑项目，本文未执行产品验收。

| 编号 | 固定输入或故障 | 通过条件 |
| --- | --- | --- |
| A1 转换 | 第 1 节句子，加“作者甲的角色乙，作品丙，红或蓝，不要水印或文字”及同名角色/作品 | 对比人工金标准的命名空间、分组、否定、画幅与色块。排除不被悄悄丢弃，改芯片、撤销、翻页不再调用理解 |
| A2 无钥与失败 | 空配置、仅理解、仅判定、断网、429、模型无权限、过期票据 | 计数传输器证明未授权零发包。仅判定可在已手工筛出的墙显式按描述重排，无理解不猜条件。旧条件和可用本机结果保留 |
| A3 泄露 | 库名、磁盘路径、来源、私人标签、备注、Key、密文分别植入不同哨兵，模拟厂商在错误中回显 | 逐适配器解码出站体、头、URL、IPC 回复、日志、诊断、所有导出。唯一允许的 Key 出现为本次目标鉴权头及首次写入 IPC，库哨兵零命中。摘要结构快照拒绝新增字段 |
| A4 竞争 | 4 个开关/范围状态 × 5 个分级状态，加同 SHA 离线、回收站、后改分级、重复切同值、保存失败 | 在准备后、首写前、部分写后、响应到达前和交付前设屏障，撤销后零新增写、旧结果零交付。检查首写前撤销完全没有应用载荷，视觉开启安全模式一律拦截 |
| A5 顺序 | 至少 30 格，重复来源、两摞、跨页拒答、同分、pending、并发导入、失效 orderId | 同一计划用页长 1/7/24 与整页比较无重复遗漏，顺序等于全选/分块/冻结，色卡更新前不漂移，刷新后旧游标失败，未授权格位置保持 |
| A6 网络与费用 | 修改端点、3xx、错误证书、超大解压响应、重复点击、确认后重放、取消后重试 | 凭据只到绑定目标，同一挑战最多一次，限额前置，超时有界，取消不堵塞切换，换 Key 前的租约不能再发 |
| A7 真实质量 | 建议至少 60 条中文及混合语句，涵盖作者、作品、角色、颜色、画幅、否定、歧义、缺词及多组逻辑。对同一候选池做盲评 | 记录每家模型版本、结构合法率、整句条件正确率、否定遗漏、空结果率、人工修改次数、候选召回、重排前后 nDCG@10、P50/P95、费用及第 5.2 节校准结果。首轮建议整句正确率 ≥ 90%，必测否定集无反转，重排平均 nDCG@10 不下降。未达标先修协议或禁用该能力 |

**工程验证。** Rust 集成测试按 `crates/kinshoko-core/Cargo.toml:9-14` 登记。变更 wire 类型后运行 `npm run bindings` 并提交生成结果。每单先跑 `npm run check -- <相关过滤器>`，推送前跑 `npm run check`。涉及 Rust 的单跑 `npm run check -- --rust`，另以 `cargo nextest run --workspace --exclude pin-render --locked` 覆盖壳守卫，`scripts/check-core-dependencies.mjs:8-36` 确认 core 零 Tauri。按 `docs/agents/cross-entry-checklist.md` 交代入口覆盖数，Windows WebView2 真机看运行效果。性能证据包括大库冷/热浏览、内存、持许可时间和取消延迟，普通查找不得新增网络、逐图 SQL 或全墙 DTO。PR 附脱敏结果、剩余未核验厂商和回退步骤，不传真实图库、密钥或原始外发记录。
