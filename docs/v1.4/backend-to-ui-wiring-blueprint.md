# V1.4 零返工前后端接线蓝图

基线为 `origin/main@0ca9253f`。下文源码路径相对 [kinshoko-core/src](../../crates/kinshoko-core/src/)。签名按所属类型列出，省略可见性和函数体。**推荐 IPC、字段转换和新主题均待实现**。现有 [命令表](../../src-tauri/src/command_registry.rs) 已有 `workspace_resolve`、`workspace_browse`、`workspace_select_all`、`workspace_card`，没有下文四组新命令。

先固定三条边界。离线解析永不触发联网。视觉命中用来源二元组，AI 结果用工作区内容 ID。任何搜索结果都不能充当读取原图、复制或钉图的许可。

## 1. 先定壳层契约

- 每条新命令在 `src-tauri/src/command_registry.rs` 登记一次，不用 rename。可失败命令返回 `Result<T, CommandError>`。库操作走 `library/verbs.rs`，阻塞工作走 `blocking::command`。在阻塞闭包内从持有的状态构造借用，别跨异步边界保存会话引用。核心层不依赖 Tauri。
- 下表用命令名、调用参数、成功值描述协议。对象字段用小驼峰，枚举另有说明时沿用原序列化。用独立传输结构和 ts-rs 生成绑定，所有 `u64` 版本号按十进制字符串往返。不可直接序列化的领域对象由壳层逐字段取值。
- 长调用先按发起窗口和唯一 `requestId` 登记取消标记，重复活动编号拒绝。推荐 `search_cancel({requestId}) → void`，仅取消本窗口任务，已结束也成功。结束、窗口关闭时清理。前端只接收当前请求的返回，取消后即使收到降级结果也丢弃。搜索结果只从原调用返回。

## 2. 离线筛选与方向

[orientation.rs](../../crates/kinshoko-core/src/library/filter/orientation.rs) 和 [nl_draft.rs](../../crates/kinshoko-core/src/library/filter/nl_draft.rs) 在私有模块内。以下是公开方法，相关类型目前没有从 `library` 重导出。壳层若要按类型匹配，先补公开出口或核心适配方法。

```rust
// Library
fn parse_filter_draft(input: &str) -> FilterDraft
fn decode_filter_input(json: &str) -> serde_json::Result<FilterInput>
fn filter_image_ids(&self, scope: &BrowseScope, tree: &ConditionTree,
    orientation: Option<Orientation>) -> Result<BTreeSet<String>, Error>
// DraftCondition
fn orientation(self) -> Option<Orientation>
// Orientation
fn matches(self, width: u32, height: u32) -> bool
```

推荐 `filter_draft({input}) → {conditions, keywords}`，直接保留 `FilterDraft` 中的 `Vec<DraftCondition>` 和 `Vec<String>`。例如“横图四星以上未归类最近七天 海辺”得到

```json
{"conditions":[{"orientation":"landscape"},{"minStars":4},"unassigned","lastSevenDays"],"keywords":["海辺"]}
```

按出现顺序预览，保留重复项和未识别词。确认后才追加到手工条件，方向冲突先让用户选择。七天可转 `TermInput::Collected` 的 `within_days: Some(7)`，本月按本地月界取左闭右开区间。未归类需指定库的 `BrowseScope::Unassigned`。当前只识别 `Stars(5)` 和 `MinStars(4)` 两种星级，`TermInput::Rating` 表示内容分级，不能代替星级。尚不能执行的项留在草稿并阻止静默放宽。

`FilterInput` 把 `search: SearchInput` 展平，外加可省略的 `orientation: Option<Orientation>`。旧 JSON 仍可读。`filter_image_ids` 取范围、可见性、条件树和方向的交集，返回单库图片 ID 集合。**当前 WorkspaceQuery 没有方向字段**。建议扩展现有浏览与全选共用的匹配路径，在叠摞、计数、分页前应用方向，纳入游标和选择快照，方向变化重置游标。同步验证普通及打包浏览，别逐页在前端删图。智能文件夹另验保存和回读。

零尺寸均不匹配。普通方向把短边 ≥ 长边的 98% 算作 `square`，其余按宽高分 `landscape`、`portrait`。`ai::Frame::matches` 严格比较宽高。100×98 在前者是方图，在后者是横图。保留两种语义，禁止按同名枚举自动互转。

## 3. 新手引导

[onboarding/mod.rs](../../crates/kinshoko-core/src/onboarding/mod.rs) 与 [store.rs](../../crates/kinshoko-core/src/onboarding/store.rs) 提供以下入口。

```rust
// GuideStore
fn new(directory: impl AsRef<Path>) -> Self
fn load(&self) -> GuideLoad
fn save(&self, state: &GuideState) -> Result<(), GuideError>
// GuideState
fn status(&self, step: GuideStep) -> StepStatus
fn complete(mut self, step: GuideStep) -> Self
fn skip(mut self, step: GuideStep) -> Self
fn with_existing_library(self) -> Self
fn dismiss(mut self) -> Self
fn reopen(mut self) -> Self
fn is_dismissed(&self) -> bool
fn next_step(&self) -> Option<GuideStep>
fn completed_count(&self) -> usize
```

推荐 `guide_read() → {guideVersion,dismissed,steps,nextStep,completedCount,failure}`，`guide_change({action,step?})` 返回同形快照。仅 `complete/skip` 必须带步骤，`dismiss/reopen` 不带。按 `GuideStep::ALL` 输出 `steps` 中的步骤与状态，步骤依次为 `AddFirstLibrary`、`BrowseOrFilterImages`、`CreateSmartFolder`、`TryColorOrVisualSearch`、`PinReferenceImage`。对应操作成功才完成。升级时已有库用 `with_existing_library` 跳过首步。`Skipped` 不计完成，`Completed` 优先，收起时下一步为空，重开恢复首个 `Pending`。

建议由壳层固定设备目录，串行加载、变更、保存 `onboarding.json`。保留原状态里的未知字段和未来步骤，不接收前端整表覆盖。`guide_version` 是格式版本。缺文件也会得到 `GuideLoad { state: 默认值, failure: Some(...) }`，读时不回写。首次缺文件可在投影前单独识别，损坏或读失败时先保留原文件，避免自动完成动作覆盖进度。

## 4. 本地视觉搜索

[visual_search/session.rs](../../crates/kinshoko-core/src/visual_search/session.rs) 的两个入口都在 `WorkspaceSession` 上。下列 `Seed`、`Report`、`QueryError` 来自 `visual_search::session`。

```rust
fn find_source(&self, bytes: &[u8], scope: Option<&[&str]>,
    cancel: &AtomicBool) -> Result<Report, QueryError>
fn find_similar(&self, seed: Seed<'_>, scope: Option<&[&str]>,
    cancel: &AtomicBool) -> Result<Report, QueryError>
```

| 推荐命令与参数 | 核心映射 | 分数与上限 |
| --- | --- | --- |
| `visual_find_source({requestId,bytes,scope})` | 只收有界字节数组，本地找原图 | 四个旋转方向取最大内点数，至少 8，最多 5 条 |
| `visual_find_similar({requestId,seed,scope})` | 二选一，`{bytes}` 对应 `Seed::Bytes`，`{libraryId,imageId}` 对应 `Seed::Image` | 排除同内容，颜色、明暗、边缘综合分 0 到 1，最多 50 条，当前标签位为 0 |

两者返回 `{hits:[{libraryId,imageId,score}],failures}`。按 `Report.hits: Vec<Hit>` 原序显示，`score: f32` 不能统一当百分比。`failures: BTreeMap<String, Failure>` 按资料库 ID 展示部分失败，单张候选读不到可能直接跳过。用现有 `workspace_card({libraryId,imageId,safeMode})` 复核并取卡。禁止传任意磁盘路径。

`scope` 为资料库 ID 数组，`null` 不限，空数组无候选。先从可见快照找库内种子，再按范围筛候选库。种子不在快照时返回空报告。候选排除已删除、不匹配、不可用的来源，按内容去重。采样不接受透明或无法解码的图。

**查询没有百分比回调**。按库按需读写设备目录下 `visual-search/<库 ID>/visual-search.sqlite`，键为 `Key { image_id: String, sha: [u8; 32] }`。独立预建才用 [indexer.rs](../../crates/kinshoko-core/src/visual_search/indexer.rs) 的

```rust
fn index(&mut self, keys: &[Key], workers: usize, token: &Cancel,
    load: impl Fn(&Key) -> Option<Vec<u8>> + Sync,
    mut report: impl FnMut(Progress)) -> Result<Progress, CacheUnavailable>
```

这是 `Cache` 的方法。每批 256 项，工作线程限制 1 到 8。预建需先复用会话的可见来源校验和每库互斥，再接 `Cancel::cancel`。取消可返回仍有 `pending` 的成功快照。不能用局部可见列表调用 `prune` 清全库。

## 5. 自带密钥与 AI 搜索

### 配置和探测

[ai/vault.rs](../../crates/kinshoko-core/src/ai/vault.rs) 与 [ai/mod.rs](../../crates/kinshoko-core/src/ai/mod.rs) 中的 `Error` 为 `ai::Error`。

```rust
// Vault
fn new(dirs: &DataDirs) -> Result<Self, Error>
fn view(&self) -> Result<View, Error>
fn change(&self, revision: u64, op: Change) -> Result<View, Error>
fn submit(&self, revision: u64, request: Request, transport: &impl Transport,
    gate: &dyn Permit) -> Result<Reply, Error>
// Secret
fn new(bytes: Vec<u8>) -> Result<Self, Error>
// Request
fn probe(profile_id: String, channel: Channel) -> Result<Self, Error>
```

| 推荐命令 | 实现和成功值 |
| --- | --- |
| `ai_view()` | 返回 `{revision,profiles,understand,decide}`。外层两路为可空配置 ID，`Profile {id,provider,understand,decide}` 内为可空模型名 |
| `ai_change({revision,op})` | 返回新视图。按 `op.kind` 映射 `Add(provider,understand,decide,secret)`、`Rotate(id,secret)`、`Models(id,understand,decide)`、`Route(channel,id)`、`Remove(id)`、`Reset`。路由 ID 可空，删除清关联路由，重置需确认 |
| `ai_probe({requestId,revision,profileId,channel})` | 用固定样例构造请求并提交，校验对应 `Reply::Draft` 或 `Reply::Decisions`，仅返回成功标记，不改路由 |

`Channel` 取 `Understand` 或 `Decide`。每项至少配一路，最多 16 项。`OpenAi`、`Gemini` 可配两路，`Anthropic`、`Compatible { base, format }` 只理解，`Jev` 只决策。兼容端点走核心 HTTPS 校验，格式为 `Strict/Object/Prompt`。仅新增、轮换接收一次性密钥，立即转 `Secret`，不进镜像、日志、事件或回包。Windows 用设备目录 `byok/profiles.v1.dpapi`，其他平台构造返回 `Unsupported`。版本冲突重读，禁止自动重放写入。

生产用 `Https::new(roots: RootCertStore) -> Self`，壳层提供可信根。探测也要实现 `Permit` 的 `check` 和 `commit`，不能复用私有的搜索门或直接放行。理解限时 15 秒，决策 5 秒。全局最多并发 2，每配置并发 1、60 秒最多启动 12 次。限流遵守冷却，不自动重试。

### 草稿与执行

[ai/session.rs](../../crates/kinshoko-core/src/ai/session.rs) 的 `SearchSession<'a, T>` 要求 `T: Transport`。

```rust
fn new(workspace: &'a WorkspaceSession, vault: &'a Vault, revision: u64,
    transport: &'a T, cancel: &'a AtomicBool) -> Self
fn draft(&self, query: &str) -> Result<Draft, Error>
fn execute(&self, draft: &Draft, rerank: bool) -> Result<Results, Error>
// IntentV1
fn parse(query: &str, raw: &str) -> Result<Self, Error>
fn draft(self, query: &str, tags: &[ScopedTag<'_>]) -> Result<SearchDraft, Error>
```

1. 推荐 `ai_draft({requestId,revision,query}) → {draftId,intent,issues,ready,failure}`。用户明确发起才外送，查询最多 512 字符。核心排除库名、文件夹名和安全模式下隐藏的标签名等。理解请求构造或提交失败可返回本地草稿和 `Draft.failure: Option<Failure>`。本地仅按字面 ` and ` 分组，与第 2 节解析器独立。
2. 壳层按窗口、配置版本、工作区版本暂存有期限的 `Draft`，其中原文与授权私有。`Draft.search: SearchDraft` 含 `intent,input,prefer,issues`。按 [bridge.rs](../../crates/kinshoko-core/src/ai/bridge.rs) 仅绑定有可见普通分级证据的唯一标签。`BindingIssue {group,term,alternatives}` 用零基位置，空候选表示缺失或不可访问。仅 `input.is_some()` 可执行，未解片段、歧义或只有偏好均不行。
3. 若开放编辑，先在核心补同一会话内的重新绑定入口。只接收 `draftId` 和修改的 `IntentV1 {version,groups,colors,frame,unresolved}`，沿用原文核对引用。版本为 1，最多 12 组、每组 1 到 4 项、总计最多 24 项。组内任选，`must/exclude` 形成硬条件，`prefer` 仅排序。不可回传模型指定的 ID、条件树或授权。
4. 推荐 `ai_execute({requestId,draftId,rerank}) → {ids,status}`。取回原草稿，复核版本并重新绑定。`Results.ids: Vec<String>` 是有序内容 ID，应补按内容 ID 批量取可见卡片的路径，不能填入 `workspace_card` 的图片 ID。当前执行使用默认范围和 `select_all`，无手工条件参数。先独立展示，保留原筛选，合并前另补范围与条件入参。
5. `Results.status: Option<RankStatus>` 未重排为空。建议投影为 `{kind,failure?}`，区分 `Ranked/Partial/Insufficient/Local(Failure)`。明确选择重排才走 `Task::Predicate`。仅考察前 24 项，要求可见、信息完整且全部来源为 `OnlineGeneral`，至少两项合格。当前会话只填方向，标签和色卡为空。仅发送查询和带随机引用的证据，不传图片、来源 ID 或路径。仅移动可评分位置，失败保留本地顺序。

## 6. 事件、门禁和错误

**推送**。建议保存引导、配置成功后分别发 `state-changed {topics:["onboarding"]}`、`state-changed {topics:["ai-settings"]}`。两个新主题同步加入 `src-tauri/src/window_events.rs` 的 `state_topics` 和 `src/ipc/stateEvents.ts` 的 `StateTopic`，接入通知来源。在 `src/state/` 用 `createBackendMirror` 声明主题，组件用 `useBackendMirror`，写成功 `accept`，读失败用 `useMirrorErrorReport` 报一次。独立预建可向发起窗口推送拟议事件 `visual-index-progress {requestId,total,ready,pending,failed}`，经 `stateEvents.ts` 订阅，以命令终值收尾。广播不带原文、命中或密钥。

**门禁**。以 `WorkspaceSession` 的授权代次为准，前端开关只表达预期。遵守切换 → 可见性许可 → 登记表 → 统一标签目录 → 工作区的锁序，持锁不等待异步操作。视觉查询已用 `VisibilityPermit::commit` 复核版本和取消。AI 由 `Call::write` 经 `Permit::commit` 在写出时复核，搜索门用 `VisibilityPermit::commit_grant` 校验授权和工作区版本。慢操作留在门外，禁止在门内再次调用会进门的查询。

延迟发布前再核对原授权、工作区版本和取消状态。安全模式即使切回原值也会使旧授权过期。收到现有 `safe-mode`、`workspace` 等相关变更时清结果、作废草稿、取消旧任务，配置变更另清 AI 任务。漏收事件后重读，禁止自动重发联网请求。复制、钉图等操作另走各自的可见性许可。

**错误投影**。区分整次拒绝和带结果的失败。

- 壳层用 `CommandError::new` 组装拒绝。当前 `ai::Error`、`GuideError` 转 `ErrorKind::System { detail }`，不能据此分辨鉴权、限流或锁定。需要精确交互时先在核心投影处补结构化错误码和参数，保留 `Limited(u64)` 的秒数，避免敏感原文进入 `detail`。
- `QueryError` 尚需显式映射。`Workspace(e)` 复用 `WorkspaceLensError` 转换，`Stale` 作废结果，`Cancelled` 静默结束，`InvalidImage` 换输入，`IndexTooLarge` 缩小范围。后四项先补可区分的投影，不借用其他业务的取消码。
- `GuideLoad.failure`、`Draft.failure`、`RankStatus::Local`、`Report.failures` 已含 `Failure`，保留成功部分。`Failure::project` 只做一次，透明序列化为错误种类。改 `error_projection/kind.rs` 后跑 `npm run bindings` 并提交绑定。前端按 `isErrorCode()` 分支，`errorText()` 显示，文案进 `src/i18n/locales`。

## 7. 分波拆单与验收

每行先交付后端契约和绑定，再接前端并做跨层验收。跨 PR 的功能在最后一单前隐藏。

| 波次与依赖 | 后端 → 前端 | 合入前验证 |
| --- | --- | --- |
| 1，独立 | 引导读写与主题 → 引导镜像和成功动作 | 首启、升级、跳过再完成、重开、未知字段保留 |
| 2，独立 | 离线解析与方向出口 → 草稿预览；再贯通工作区匹配 → 应用筛选 | 三语、冲突、旧 JSON、98% 边界、分页与全选一致 |
| 3，独立 | 取消登记、过期及错误投影 → 本地找原图，再接相似图 | 跨库去重、坏图、部分失败、安全模式往返、旧请求迟到 |
| 4，复用 3 的取消与门禁测试 | 密钥库、路由、探测 → 设置镜像 | Windows 实测保存与轮换、版本冲突、限流、无密钥回显 |
| 5，依赖 4 | 理解、草稿保管与重绑、可见卡片取回 → 确认执行，最后接可选重排 | 歧义阻断、断网降级、授权过期、手工条件保留、不合格来源不外送 |
| 6，按需依赖 3 | 独立预建与进度 → 窗口内任务展示 | 取消不提交当前批，缓存损坏可重建，查询期间不伪造进度 |

回归起点为 `onboarding/tests.rs`、`visual_search/tests.rs` 及核心包 `tests/` 下的 `v14_orientation_and_nl_draft.rs`、`v14_visual_search_integration.rs`、`v14_byok_search_integration.rs`。后续接线单另补 IPC 往返、事件丢失与并发切换测试。
