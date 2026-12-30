# v1.3 域 3 体检｜备份、分享、导入恢复与存储缓存

**建议先改三处**。开库清缓存走已有批量入口，备份预览只建一次 ZIP 索引，分享包在全量预验通过后分批提交。前两项容易独立回退，第三项直接减少大量小图导入时的同步等待。涉及原件归属的 SQL 改动单独验证。

|问题|结论|证据性质|
|---|---|---|
|能减多少|受影响文件现有生产 37,158 行，优先挑战 29,910 行，进一步冲刺 18,540 行。测试 39,242 行独立保护|前者节约 7,248 行，约等于生产新增行的 50.2%，后者要求现存总量下降 50.1%。均为预算，尚未实施|
|哪儿有百倍机会|同段缩略图批量回收，模拟重写记录 57,280 → 384。10 万图、256 个未命中路径的开库判定，5,179 → 48 ms|前者约 149 倍工作量差，后者约 108 倍查询时间差。256 是压力场景，普通导入单批至多 32 张|
|哪儿已经很快|备份与分享原图均按 Store 流式写并计算 SHA-256。普通导入已有并行准备、批量提交、一次解码产两档图|避免重复立项。恢复暂存校验、发布后往返检查、撤回前后核验各有独立证明责任|

本次只交调研文档。基于 `origin/main` 的 `bf21cfbdbdcf808db641a5ac17eb41a2a843ff1b`，与 `v1.3.1^{}` 一致。起点 `v1.2.3^{}` 为 `2025228eb1f83a173cf82b8abacf63572db80d885`。按 [术语表](../../GLOSSARY.md)、[设计技能](../../.agents/skills/codebase-design/SKILL.md) 和 ADR [0018](../adr/0018-single-file-first-auto-backup-secondary.md)、[0019](../adr/0019-backup-vs-share-package-split.md)、[0020](../adr/0020-zip64-store-manifest-dispatched-packages.md)、[0021](../adr/0021-package-versioning-and-resumable-restore.md)、[0023](../adr/0023-library-upgrade-and-relocation.md) 判断。提案不改变磁盘格式、用户选择或既有决策。

## 1. 清点范围与两本账

按 `git diff --no-renames -U0 v1.2.3 v1.3.1` 的两个端点逐文件核算 Rust、TS、TSX。**范围是变更文件，不是全仓存量**。凡主责路径有差异都收，哪怕只改一行。物理行含注释、空行、声明与平台分支，按换行拆分。`T/`、测试目录、`*_tests`、`*.test.*`、fixtures、测试扫描文件全计测试。Rust 用语法树取 `#[cfg(test)]` 和 `#[test]` 到所修饰项末行的并集，含内联模块与故障钩子。其余为生产口径，故编入程序的故障注入支架也算生产。测试行不作删减指标。

|层或状态|文件|旧生产 → 现生产|生产 + / −|旧测试 → 现测试|测试 + / −|
|---|---:|---:|---:|---:|---:|
|Rust，core 含集成测试|143|17,151 → 22,665|7,547 / 2,027|14,083 → 25,143|11,819 / 765|
|Rust，Tauri 壳|19|3,281 → 4,411|1,766 / 635|816 → 1,922|1,128 / 23|
|TS 与 TSX|121|6,855 → 10,082|5,116 / 1,889|6,299 → 12,177|6,177 / 299|
|**主账合计**|**283**|**27,287 → 37,158**|**14,429 / 4,551**|**21,198 → 39,242**|**19,124 / 1,087**|
|其中新增文件|79|0 → 6,368|6,368 / 0|0 → 8,240|8,240 / 0|
|其中修改文件|203|27,197 → 30,790|8,061 / 4,461|21,198 → 31,002|10,884 / 1,087|
|其中删除文件|1|90 → 0|0 / 90|0 → 0|0 / 0|

Rust 合计现生产 27,076、测试 27,065。主账净增生产 9,871、测试 18,044。新增文件行、差异中所有加号行、净增、期末存量四个数用途不同。改写旧逻辑也会产生加号行。7 行原样保留的行随上下文转入测试（B 2、H 1、J 3、K 1），所以生产净增比加减之差少 7，测试多 7，总数守恒。若只要求净增减半，期末上限为 32,222 行。

路径缩写 `C/` = `crates/kinshoko-core/src/`，`T/` = `crates/kinshoko-core/tests/`，`S/` = `src-tauri/src/`，`F/` = `src/`。附录逐文件列出归属与双端计数，按文件主责互斥分组。混合文件只能精确量出文件规模，不能把它们每一行归给某个功能。以 `C/library/import/prepare.rs` 为例，末版生产 400 行，差异仅 +2/−4；整段解码管线在旧版本已有。`C/package/manifest.rs`、`C/backup/retention.rs`、`C/backup/target/publish.rs`、`C/safe_mode.rs` 等不在双端差异内，只作为契约阅读。原型、工具、基准、CSS、SQL 和 mjs 未计入 Rust/TS 行数。

|组与主责|文件|旧生产 → 现生产|生产 + / −|旧测试 → 现测试|测试 + / −|
|---|---:|---:|---:|---:|---:|
|A 容器、卷限制|7|511 → 644|154 / 21|285 → 483|198 / 0|
|B 快照、目录与单文件备份|31|3100 → 3812|1101 / 387|2784 → 4645|2095 / 236|
|C 恢复、命名与登记日志|15|1447 → 1943|703 / 207|2449 → 3328|992 / 113|
|D 分享包、参考组包与共用快照|12|1565 → 2447|1127 / 245|1255 → 2590|1340 / 5|
|E 导入流水线、放置与预览|17|2932 → 3105|371 / 198|2389 → 3636|1315 / 68|
|F 对账、撤销与永久删除|7|622 → 1243|710 / 89|513 → 856|366 / 23|
|G 换址、多库、设备目录与 SQLite|13|2203 → 2871|832 / 164|1043 → 2832|1826 / 37|
|H 偏好、设置包、安全模式与窗位|15|1745 → 1867|261 / 138|2136 → 2900|956 / 193|
|I 诊断、运行日志及前后端|10|1366 → 1584|407 / 189|850 → 1571|763 / 42|
|J 缩略图段、色卡缓存与任务|22|2147 → 3796|2100 / 448|639 → 3012|2421 / 51|
|K 命令、操作互斥与登记衔接|15|2834 → 3840|1602 / 595|613 → 1367|776 / 23|
|L 备份和分享入口、恢复会话|29|2141 → 2970|1564 / 735|1411 → 3524|2177 / 64|
|M 导入回执、库管理、删除和设置界面|90|4674 → 7036|3497 / 1135|4831 → 8498|3899 / 232|
|X1 关联导入、跨库移动|52|5777 → 7761|2491 / 507|4222 → 6474|2294 / 42|
|X2 共用调用方与错误、渲染、启动|97|14101 → 17466|5352 / 1977|5918 → 8794|4101 / 1235|
|X3 本地化资源|20|2164 → 2754|816 / 226|0 → 0|0 / 0|
|X4 生成绑定与命令|31|715 → 482|187 / 420|0 → 0|0 / 0|
|X5 其他直接引用候选|143|10616 → 16032|8139 / 2722|9059 → 24917|16605 / 748|

A–M 是主账。X1–X5 是旁账，只用于检索和回归，**不叠加到减量分母**。X1 含 Eagle 转换、订阅与截图移动，X2 含跨域入口如 `C/library/mod.rs`、`C/error_projection/*`、`S/library/verbs.rs`、`F/ipc.ts` 与测试支架，X3/X4 分列相关资源和生成物。X5 对剩余代码用变更行关键词反查，含仅消费安全模式的界面和测试，命中不表示整文件属于本域。划分与文件列表共同构成可复算的范围；新增共享实现即使落在旁账或新文件也要全额计回主账。

## 2. 每组减量预算与停止条件

先以新增量的一半为中期目标，再检验存量减半。预算按接收方计费，A 吸收 ZIP 公用实现允许增长。每次合并同时删除原调用方的重复流程并核对净差，不能靠移文件、改排版、删注释、生成宏、挪测试或压缩错误信息达标。

|组|现生产 → 中期 → 冲刺|中期净省|合并方案|不可削弱|
|---|---:|---:|---|---|
|A 容器、卷限制|644 → 780 → 680|-136|让两种 ZIP 读取复用有界条目流，吸收其他组的代码|严格根清单、定长、限额、落盘回读和末次取消|
|B 快照、目录与单文件备份|3812 → 3000 → 1850|812|快照一次产出依赖与问题，目录和包只决定如何存|原图租约、先固定组、自动跳过和手动严格区分|
|C 恢复、命名与登记日志|1943 → 1600 → 1100|343|让 RestoreBatch 拥有暂存清单及发布顺序，合并错误投影|新身份、批量回滚、往返核验后只补登记|
|D 分享包、参考组包与共用快照|2447 → 2000 → 1250|447|同一份内容计划负责校验与映射，复用批量导入|分享隐私、旧版可选段、坏包零内容写入|
|E 导入流水线、放置与预览|3105 → 2800 → 1650|305|共用准备结果和有界提交器，合并两次遍历的规则|源顺序、文件同步、意图先行、逐项隔离|
|F 对账、撤销与永久删除|1243 → 1200 → 1030|43|只合并所有者查询和销账流程，保留不同撤回条件|身份双检、租约、重试回执与用户撤销分开|
|G 换址、多库、设备目录与 SQLite|2871 → 2490 → 1650|381|让已核对的目标携带身份和登记版本，集中提交|同连接复核变更，原库保留，旧库只读等待确认|
|H 偏好、设置包、安全模式与窗位|1867 → 1570 → 1000|297|集中可携带字段映射与原子写入，分离本机选择|确认指纹、双存储回退、损坏不授权、可见性代次|
|I 诊断、运行日志及前后端|1584 → 1300 → 780|284|从封闭事件投影写入与导出，集中滚动策略|明确开关、白名单、限额、丢日志不影响主操作|
|J 缩略图段、色卡缓存与任务|3796 → 3250 → 2050|546|让已验证原图携带摘要，批量清段，复用任务生命周期|缓存可丢、原图不可丢、代次隔离、封印不漏|
|K 命令、操作互斥与登记衔接|3840 → 2700 → 1450|1140|取消表改作用域守卫，收口进度、错误与提交后的通知|命令显式登记，锁序不变，退出保留与安装互斥|
|L 备份和分享入口、恢复会话|2970 → 2070 → 1250|900|扩展现有恢复会话，统一进度、登记重试与结果|选择、排队、计划过期、内容与偏好分项处理|
|M 导入回执、库管理、删除和设置界面|7036 → 5150 → 2800|1886|状态归回执模块，合并单库和多库确认、路径选择|不跨任务撤销，不暴露隐藏数，不丢局部失败|
|**合计**|**37,158 → 29,910 → 18,540**|**7,248**|先验收行为，再计行数|测试单列|

**重复文本能解释多少？** 在 167 个含生产行的期末文件上，以文件名排序，剔除测试、空行和整行 `//` 注释，去首尾空白，取连续 6 行且拼接后至少 100 字符的窗口，按原文精确匹配。所有重复窗口按文件及原行号去重共覆盖 254 行，排除每个窗口第一次出现后只覆盖 139 行。例子有壳的导入与分享命令、旧 ZIP 和正式包的有界读取、两份分享对话框。这个值包含合法相似项，也漏掉变量改名和逻辑重复。仅靠找相同文本远远支撑不了减半目标。

|删除试验|现有生产行池（互不相加做承诺）|合并后应消失的调用方知识|需保留的差异|
|---|---:|---|---|
|[正式包读取](../../crates/kinshoko-core/src/package/reader.rs) 与 [旧 ZIP](../../crates/kinshoko-core/src/backup/target/zipped.rs)|246 + 258|读到上限、短读收尾、部分文件清理|根格式和旧日期解析|
|[分享导入](../../crates/kinshoko-core/src/library/share_package/import.rs) 与 [单项入库](../../crates/kinshoko-core/src/library/import/originals.rs)|240 + 226|谁拥有字节、何时成批、失败如何撤私有暂存|已建空库调用契约、来源层|
|[备份文件](../../src/backup/BackupFileRestore.tsx) 与 [日期恢复](../../src/settings/SnapshotRestore.tsx)|549 + 509|同阶段的忙碌、取消、登记失败与重试如何联动|指定日期、按项选择、设置单独重试|
|[单库](../../src/library/PermanentDeleteConfirm.tsx) 与 [多库](../../src/library/PermanentDeleteBatch.tsx) 永久删除确认|148 + 258|预览何时作废、重复提交如何拦截|选择快照、逐库令牌与部分成功|

四组共 2,434 行，哪怕不现实地整块删掉也达不到中期预算。这也是为什么应先按 PR 记录真实净节省，再决定其余各组能否继续深合并。

中期最重的三笔是 K、L、M，合计要净省 3,926 行。先挑 2 条真实调用链做删除试验，记录旧调用方删除量、新实现、兼容层和净差。只有删除后调用方无需了解原有顺序、错误和重试细节，才把该模式扩展到下一条链。冲刺预算还需再省 11,370 行，当前证据不足以断言可达，尤其 F 的所有权协议和 C 的恢复日志。若指标迫使调用方拼装检查、引入多层转发、隐藏副作用或削弱测试，就停止该切片并上报剩余差额。

## 3. 让调用方少知道什么

沿现有模块加深。纯计算直接合并，文件与 SQLite 用临时目录、真实连接和子进程故障注入。只有两种真实实现才在差异处保留接缝。以下名称是候选接口，不要求建立新层。测试从调用方使用的同一接口断言包、回执、文件和数据库结果。

### 3.1 归档与快照（A、B、D）

1. **一次识别，一次持有**。`S/backup/package.rs:145` 的 `open_package` 先 `PackageReader::open` 取 kind，备份再进 `C/backup/target/package.rs:395` 的 `BackupPackage::open`。把后者拆出消耗已打开 reader 的构造入口，前者传入同一实例。保留 `open(path)` 给独立调用者。读取失败仍按原优先级投影，不把未知必需能力降级成旧 ZIP。预览结束释放句柄，用户确认后 `open_same` / `open_confirmed_share` 重新打开并核对 packageId，偏好另验 fingerprint。不能跨用户确认缓存路径结果。
2. **只合并物理读取**。`C/package/reader.rs:44,124–205` 与 `C/backup/target/zipped.rs:74–188` 重复档案句柄、序号、查长、有界读取、失败清理。内部 `EntryStore.read_small(key,limit)` 和 `copy_exact(key,size,out)` 处理 EOF、多一字节、CRC、短读、读写错误、取消和有限预分配。正式包严格检查根格式、名称安全、大小写碰撞；旧 ZIP 保留反斜杠归一、最浅有效外层、日期选择与损坏报告，只读适配。禁止把条目名直接拼为落地路径。`SnapshotSource` 现有目录、旧 ZIP、单文件三个适配器继续承担布局差异。旧 ZIP 多前缀时当前逐候选重扫全部名字，可先按清单候选分桶，选中后只建一次相对路径索引，保持原排序与同名处理。
3. **一处声明读写要求**。根清单 `require` 与各自业务校验是两层责任。给每种段定义已知名、入口、必需性、大小上限与摘要适用条件，写端也按对应读端上限拒绝。根 16 MiB，分享内容 256 MiB，备份包快照清单 1 GiB，旧 ZIP/目录输出清单 64 MiB，包导出组 JSON 与偏好 64 MiB，组截图走 `GROUP_FILE_LIMIT`，大数据库按记录或兼容实际大小流式复制。`buffer` 的 1 MiB 是初始预分配上限，不能当条目上限。`read_content` 已验版本、ID、路径、大小、文件夹及智能文件夹，`create_folders` 另验环。可把拓扑顺序和映射预先算好，再创建。`Section.sha256` 在分享写端存在，`read_content` 所示路径未像 `BackupPackage::settings` 那样逐项比对段摘要，不能声称已覆盖。若补验，独立验证旧包可选字段和错误兼容性。
4. **快照准备返回拥有租约的结果**。`C/backup/target/snapshot.rs:11` 现收 8 个参数，`target.rs:280` 和 `target/package.rs:91` 各建清单、累积问题、去重与收尾。改为 `prepare(scope, sources, policy) → PreparedSnapshot`，结果私有地持有库快照、捕获的组、去重依赖与诊断。目录适配器按引用回报 reused/copied，允许离线跳过但全不可用失败；手动包要求所选库完整。原图只写一次仍要保留各库引用、进度和问题归属。目录只有完整清单写入并改名后才清理；包只有 finish、sync_all、重开比根清单和目录、最后取消检查后才替换。`PackageWriter::verify` 校目录和大小，没把所有原图再哈希一遍。
5. **内容分开**。备份含回收站及选定的组、偏好。分享只含活图与允许的整理信息，不带本机绝对路径、其他库、后台任务和偏好，备注和可分享来源链接遵循选择。安全模式只管屏幕，分享不裁图，预览不点出敏感数量。参考组包沿用自己的协议，仅复用图片快照、来源和入库提交，不能把它强套进 `PackageKind`。分享新建库，恢复新身份，换址保留身份，三者均不得意外合并到已有目录。

### 3.2 目标、发布、登记和回退（C、G、H、K）

|接缝|现在分散的知识|建议由模块承担的结果|
|---|---|---|
|目标预检|`S/package.rs`、`C/package/writer.rs:34`、`backup/target/files.rs:367`、`device_libraries/relocation.rs:180,272`、`S/library/share_package.rs:203`|壳只查实际挂载卷并传事实。核心按写包、创建新库或移动分别计算总量、临时量、最大单文件，核对绝对路径、祖先库、链接/重解析点、合法段、卷与占用。FAT/FAT32 上限 4 GiB−1，exFAT 不套此限。未知空间保留实际写错，发布前重查。预览名和实际名共用 written_names|
|发布|`atomic_file.rs`、`backup/target/publish.rs`、`S/library/share_package.rs:228–416`、`backup/restore/stage.rs`|用不同入口表达“替换已授权文件”和“只建新目录”。目录发布采用平台原子不覆盖能力，保留 Windows 暂时占用的有限重试，不能退回先 exists 再覆盖。现有备份目录发布用 rename，分享有专门 no-replace 实现，应按更强者验收。独占临时文件和多写者 UUID 文件保持区分|
|清理|`restore/stage.rs` 的 owner、`share_package.rs` 的 cleanup_stage、`package/cleanup.rs` 的临时文件重试|共享普通文件和目录判定、先验清单再逆序清理、记录未清项。恢复核对日志位置、owner 与登记文件，分享核对库 ID、依赖、已知数据库及缓存形状。未知项、替换目录和旧日志证据不足时保留。临时文件重试不能代替持久清理债|
|登记|`S/backup/restoring.rs`、`S/library/share_package.rs:418`、`C/device_libraries/registration.rs`|锁外按预期 ID 和路径 inspect，锁内比版本、去重、登记，再刷新读者并通知。区分已发布未登记、定义发布失败、未发布。重试按原批次与身份，移除等待项只销账，不删库|

**四类操作的提交点和重试规则**。

- 恢复沿 `C/backup/target/restoring.rs:98–285` 和 `C/backup/restore.rs`。先核数据库和定义、跨库组依赖与截图，再在私有目录生成新库及来源映射。旧库先验旧摘要，在私有副本迁移后生成新基准并物化 WAL，绝不就地改备份。末次取消后一次记完整身份列表，再发布库与组。`PUBLISHING` 期间失败撤整批且保留回滚失败原因；往返通过并持久转至 `REGISTERING` 后只补登记，不再读取备份或回删内容。不能把确认时的 preview 当发布证明。
- 换址沿 `relocation.rs:123–177,223–307`。原件租约、SQLite 在线快照、私有 quick_check、未完成操作拦截、源流哈希和目标大小与回读哈希都保留。在同一 observer 连接 `BEGIN IMMEDIATE` 后重查 data_version、登记版本、路径与 ID，再发布和改指向。登记失败保留原登记和副本，成功撤旧写权限，永不自动删原库。升级另经确认、保留含 WAL 的升级前数据库副本。`data_dirs.rs` 的启动锁、跨卷迁移日志和已复制标记也不能被移动图库流程取代。
- 偏好沿 `application_settings_backup.rs:289–346`。先恢复中断记录、复核指纹、准备并验证可携带字段，再持久保存旧值，替换统一标签目录与设置，删除撤销日志才算发布。失败按原阶段恢复，回退失败保留双因和日志状态；保留后来提交的本机硬件选择及显式自动值。窗位、缩放、设备登记、登录凭据不随包覆盖。`settings/mod.rs` 损坏恢复的默认值不得授权启动日志。
- 普通导入撤销沿 `library/import_undo.rs:60–171`。TEMP 触发器、task、来源归属、先前目录决定、touched、data_version、可见性、占用和写授权共同决定可撤范围。只撤本次加的归属，新建图进回收站，跳过后来被修改或使用的图；隐藏项仅给隐私摘要。此行为不同于崩溃对账，也不同于永久删除。

### 3.3 原件生命周期（E、F、J）

让 `library/recovery` 独占“这份文件现在能否撤走”的决策。导入和永久删除交出有类型的意图，模块返回已处理项、延后项与可清派生图的 SHA。复用现有 `retire` 与 `ownership::withdraw`，不再建一张覆盖所有工作流的总表。

|状态与事件|必须先成立|失败或重启应看到|
|---|---|---|
|暂存 → pending|创建锁、私有文件锁、create_new、写入、sync_all、大小；包另回读 SHA。关闭写句柄后绑定卷、文件 ID、创建与修改时间|暂存还在时先持久放弃公共名的处置权，再删暂存。没有可靠身份的旧项保留原物|
|pending → 发布 → 写记录|本地门和跨进程 .import.lock，旧代证明先结清；意图先独立提交，发布不覆盖，重复目标复核，保存目标及删除记忆在写事务再查|每项 savepoint 隔离，失败项仅撤自己，重暂存要重取并核对源。已成功提交的其他项保留|
|撤回 → 回执|活图、其他 pending、清理债、跨库移动预留、备份租约逐项核对。内容相同不能证明所有权|先验证身份与内容，再按代际无覆盖移到 .withdrawing，复验后转 .retired。替换物还原或保留双方。先持久交换意图与空 rel_path 回执，再删见证；旧回执不能消费新任务|
|永久删除 → 销账|回收站修订令牌、可见范围与参考组重新核对。所有权凭据先持久化，删除记录与 original_removal 同事务，提交后再清|活图同语句取消债，pending 或租约使其延后。按 rowid、路径、SHA 条件销账，成功后再去证明与见证，失败留待重试。孤儿只报告|
|清派生图|原件处理给出的 SHA，经 PUBLISH 锁与原图再存在检查，写可重试标记|缓存损坏按缺失重建，禁止回滚已提交图库。索引提交先于旧段回收，读者持有旧代仍可读|

特别保留 `b8b250e7`、`d327ed8d`、`7d62ec76` 保护的代际与重试语义。`library/recovery.rs:73–141` 的后台暂存扫除还得重查库身份，保护其他进程 pending、证明与锁。禁止清理器把空路径回执当作第二次删除授权。

### 3.4 壳、界面和日志（I、K、L、M）

- `S/library/share_package.rs` 手工 begin/end 散落多个错误出口。作用域守卫接管取消表中本次实例，旧实例析构不得移除复用 ID 的新任务。进度合并只节流事件，取消仍每块检查。`S/backup/operation.rs` 已管理退出预约、安装排他、登记互斥，保留其状态机。`S/backup.rs` 的到期计划、空闲与退出重查仍由计划模块决定。
- `C/backup/target/report.rs`、`C/library/share_package/mod.rs`、`C/error_projection/convert.rs` 和壳各有错误转换。让类型化错误持有原因，回执用 `Failure::project` 一次投影。分清坏包、真实磁盘错误、空间、取消、已保存但定义失败、回滚失败。核心不依赖 Tauri，显式命令继续由 `command_registry.rs` 登记，阻塞工作走 verbs 或 blocking::command。壳才产生 CommandError，前端只经 errorText、isErrorCode。删掉纯透传，保留权限、通知和上下文；生成绑定不手改。
- IPC 可从具体样本开始。`F/ipc.ts`、`F/ipc/shell.ts`、`F/ipc/sharePackage.ts` 中对 backup、imports、maintenance、settingsBackup、sharePackage 五个命令组的 39 处 `commands.<组>.` 调用有 32 处直接 return，其中分享 8 处。直接返回只是候选。比如 `startImport` 包装来源和选项、`moveLibrary` 组织参数、`F/state/sharePackage.ts` 按路径或库 ID 建镜像，这些知识应留在适配器。继续让 `useShareTransfer` 处理分享进度的订阅、旧回调失效、同操作 ID 和方向过滤、迟到取消及 savedDefinitionsNotSaved 的部分成功，避免在外层重复处理。保留 `SnapshotRestore.tsx:288–301` 对路径、自由文本与嵌套回滚错误的脱敏。
- `F/settings/SnapshotRestore.tsx` 已有 `useSnapshotRestoreSession`，`F/backup/BackupFileRestore.tsx` 自管选择、过期计划、忙碌与分项确认。共用执行、进度、终态和补登记；目录选日期、包选库组和偏好仍各自控制。保留 `kinshokoFile.ts` 的双击与拖放排队以及窗口归属。`F/library/importReceipts.ts` 统一事件与轮询顺序，`useImportReceipts.ts` 只管订阅和退避。单库、多库永久删除共用预览过期和执行结果，仍逐库令牌，支持部分失败。后端状态按 createBackendMirror、accept 和 topics 流转。
- 维持 WorkspaceSession 锁序“切换 → 可见性许可 → 登记表 → 统一标签目录 → 工作区”，不持锁 await。安全模式写入与最后对外动作经 VisibilityPermit 复核代次。`diagnostics/run_log.rs:127–153,194–286` 已复用句柄。统一事件白名单、级别、编码与导出复验，保留 7 天、20 MiB 总限、4 MiB 分卷策略和写成功才消耗限流计数。日志关闭不写，错误不阻断业务，诊断 ZIP 不继承 .ksk 的内容协议。不得为测速写出路径、图片名、链接或私密计数。

## 4. 热路径与量化证据

以下区分**源码计数**、**合成实测**和**条件模型**。实测来自 Linux 云机，Python 3.12.14、SQLite 3.53.1、Pillow 13.0.0，计时为 wall clock，除缓存实验取 7 次外均为 5 次中位数。同期有前端检查，绝对延迟有噪声。未跑 Windows 应用端到端，Python ZIP、图像编解码和 SQL 实验只用于辨认成本来源。附录给出复现脚本。

### 4.1 开库的派生图清理，避免同段反复搬家

`C/library/permanent_delete.rs:197` 已用 `remove_many`，`C/library/recovery.rs:53–55` 却对 `clear_removals` 的返回列表逐个 `remove_for`。二者都进入 `thumbnail/cleanup.rs:48–85`。`media_cache_pack.rs:365–391` 把命中代次放入主键去重的 compact 表，`pack_index.rs:181–223` 每次写后就压实，`media_cache_pack.rs:305–360` 重写整代的幸存项。逐次调用会把刚写好的幸存项再写一遍。已有 `9812a276` 与 `retiring_a_batch_rewrites_only_survivors_once` 可直接借用。

合成 512 个不同 SHA，每个一个 32 KiB 缩略图，删除前 128 个，按序号对段数取模分布。用项目真实缓存索引 DDL 与前缀 SQL，UPDATE generation 模拟搬迁，断言剩余键及 usage。未执行真实文件复制、CRC、刷盘和反病毒扫描。

|初始段数|逐张 → 批量重写条数|模拟索引 ms|说明|
|---:|---:|---:|---|
|1|57,280 → 384|102.31 → 1.87|约 54.6 倍 SQL，149.2 倍搬迁量|
|8|7,104 → 384|14.45 → 2.09|命中分散后收益收窄|
|128|384 → 384|4.01 → 2.78|每段只命中一次，没有搬迁量收益|

同段 N 项删 k 项，逐次复制 `kN−k(k+1)/2` 项，合并后 `N−k` 项。首行若都是等长，单向有效载荷约 1,790 MiB → 12 MiB；整段删空时用绝对字节差，不报无限倍数。保留逐 SHA marker、原图复现检查、占用重试和索引先提交。先在开库复用整个结果列表，不动原件销账。量峰值内存与 PUBLISH 锁时长，超预算再按段调度。

### 4.2 对账：真正慢的条件是“很多未命中的 rel_path”

`C/library/recovery.rs:200–265` 仅对非空意图、暂存不在、目标非预存的候选做 `image.rel_path` 或 `original_removal.rel_path` 存在性检查。`0001_library.sql` 的唯一键是 id、sha256，rel_path 没有索引；`0067_permanent_delete.sql` 的债表有路径主键。EXPLAIN 显示 `SCAN image`，对 N 图 P 个未命中最坏约 N×P 行访问。`clear_removals` 的活图和 pending 已经集合化，不能再给它算一遍这个收益。无活动意图不走这条慢路，孤儿盘点另在后台。

用仓库三份建表 SQL 加入 10 万行合成记录。对照逐项 EXISTS 与临时主键表 wanted（包含创建、插入、连接和删除成本），输出命中的路径集合。另用混合命中、重复路径与纯债命中验证结果一致。只量只读判定，不量撤回、同步与文件哈希。

|候选未命中 P|逐项 ms|集合 ms|局部倍率|
|---:|---:|---:|---:|
|1|17.731|21.284|0.83×|
|32|564.133|26.872|21.0×|
|256|5,178.675|47.945|108.0×|

反例也重要。第二轮 32 条都命中表头，逐项 0.098 ms，集合 17.421 ms。另建非唯一覆盖索引 `image(rel_path)` 后 32 条未命中约 0.042 ms，计划变为 SEARCH；一次建索引约 62 ms，页增量 9,261,056 B（约 8.83 MiB），未计后续每次写入的维护成本。**先做临时集合原型**，常规 1 条保留旧路，8、16、32 测切换阈值。若现有锁无法证明完整覆盖所有写入者，优先试可兼容的非唯一索引并保留逐项判定，单独审核迁移与回滚，不能拿缓存的“不存在”直接授权删除。

同一批的多个 id 可能对应同一路径，查询可去重，撤回和回执仍按 created_at、rowid 逐个处理。持有发布锁，按 SQLite 一致视图核实活图与债；任何可能改变所有者的写入需在处置前由原有互斥协议排除，无法保证就退回现行逐项查。不得把租约、文件身份、capture_move、其他 pending 等判断折叠成一个旧布尔值。`target_existed=1` 必须先持久化再删暂存。256 个活动意图是积压压力测试，单次常规批次不产生这么多。对于无债开库，目标是零额外扫描和建表。

### 4.3 导出与解包：按经过的字节收费

令 U 是去重原图字节、R 是选中库实际要落地的原图字节（同图跨库可重复）、D 是数据库快照字节、E 是条目数。以下只数逻辑读写，不把 OS 页缓存命中当真实硬盘流量。

|路径|当前成本与定位|可省、不可省|
|---|---|---|
|备份预览|`S/backup/package.rs:145` → `C/backup/target/package.rs:395`，根清单与 E 个条目两次建索引|成功的同次调用 2E → E。合成 ZIP64，70,000 个空原图条目加根，16,100,204 B，Python 双开 1,066.48 ms → 单开 550.46 ms。只模拟目录，不是合法业务包。确认时必须另开|
|备份导出|`target/package.rs:91–284` 与 `package/writer.rs:130–216`。每个唯一原图读 U、写 U、哈希 U，1 MiB 块。估算先读依赖，SQLite 在线快照再固定事实。数据库在 manifest_library 哈希，随后 add_stored 再算，返回值在快照文件循环没被消费|原图已经单遍。先复用块缓冲，避免每条目重分配；写 DB 时先拿第二次摘要和预期比较，防变化。若改为先写 DB、再从同一受控流得摘要并最后写清单，须证明预检上限、快照身份和独立校验都仍成立，否则保留两遍。重开只读根与目录，不能省|
|分享导出|`share_package/export.rs:77–160,192–260`。同一读事务，SnapshotBatch 每 128 图，正文序列化预检，原图同样 Store + 哈希|10 万图约 782 批快照加载，不能当 10 万次 N+1。先量清单峰值、重名和文件打开；可对已筛选的合法来源做有界预开。避免改成并发写同一个 ZipWriter|
|恢复|`target/restoring.rs:116,202,245–268` 与 `library/backup.rs:320–442`。原图从来源读 R，目标写 R，私有暂存回读 R，发布后再读 R；后两次独立 SHA。库整理信息和组还要往返检查|100 GiB 不重复原图对应约 300 GiB 逻辑读、100 GiB 写。尝试单读者 + 1–2 个限额验证工人，以文件为单位流水，全部通过再越过提交点。不可用源流摘要代替落地回读或跳过发布后检查|
|换址|`device_libraries/relocation.rs:272` 已 copy_hashed，再读目标验证|源与目的独立，保留两次。禁止硬链接原库原件造成可变副本联动|

`PackageReader` 和旧 ZIP 均用 Mutex 持有归档游标，多个线程直接争同一 reader 不会并行解包。先让唯一读者顺序取流，锁外验证上一份已关闭的文件，队列同时限件数和字节。机械盘先测串行，SSD 再比较 1/2/4，取消后 drain、join、撤私有暂存，保证进度有序、失败对象稳定。通过借用或转移 Vec 减内存复制；需要 SHA、CRC 与取消回调的路径不能盲用内核零拷贝。按 100 GiB、单向 500 MiB/s 理想吞吐，单读就要 204.8 秒，同盘串行读写至少约 409.6 秒。优化 1 秒建索引不会令此工作百倍加速。

**多库恢复还有一笔与媒体无关的复制**。在 `C/backup/target/package.rs:510–524`，`database()` 调用 `self.manifest(snapshot_id)?` 只为核对 ID，但成功分支会 clone 整份快照再丢弃。另有 `restoring.rs:47–48` 的 whole 与筛选副本。若清单共 N 条原图记录、选 L 库，单文件路径这几处合计约 (L+2)N 次记录克隆，包含 key、SHA 两个 String。100 库共 10 万图时，单是丢弃的副本就约 1,000 万条，单算 64 字符 SHA 就约 610 MiB 累计复制量，不是峰值内存。把 ID 核对改为借用校验、错误仍为 UnknownSnapshot，先去掉 L 份。再考虑只借用整份清单并单独保存选中库的可变 curation 基准。保留未选中坏记录不阻塞、选中组须验完整依赖的语义。此推算是源码层工作量，尚未测编译器优化后的实际分配。

**为什么保留 Store**。同一张固定随机 RGB 2048×1536，JPEG/WebP quality 90，内存单条目 ZIP，含头及 CRC。压缩收益强依赖内容。

|格式|Store / Deflate 字节|Store / Deflate ms|SHA / 解码 ms|
|---|---:|---:|---:|
|JPEG|2,819,323 / 2,814,434|1.28 / 93.21|1.76 / 35.76|
|PNG|9,451,229 / 9,454,114|4.44 / 271.85|6.11 / 57.14|
|WebP|2,630,352 / 2,631,146|1.13 / 67.68|1.52 / 184.09|

JPEG 仅省约 0.17%，另两种变大。该对照支持 ADR-0020，不能拿这些倍率给现版记提速。JSON 继续 Deflate。

### 4.4 大批量导入：找对事务与哈希

**普通图片**。`library/import/mod.rs:48,298–363`、`collect.rs:156–246`、`prepare.rs:231–245,291–379` 已按 CPU 调度至多 8 个解码通道，窗口 64，任务 ≤8 张偏向立即单件提交，较大任务受 32 项、32 MiB、24 ms 间隔和 250 ms 持有时间约束，超大单件可独占。文件头通过仍完整解码，`render_sdr_widths` 同次生成占位与网格图，再按原始字节 SHA 定位。新普通原件落盘同步验长度，包才另 rewind 哈希。重复图提交前检查已有目标，消失时重取来源再核 SHA，和新建路径分开量。可以把源 SHA 挪到读取阶段，只有同一不可变缓冲的已验证结果才可下传；不可按文件名、mtime 或旧缓存跳过解码/删除记忆。`contains_eagle` 和 `collect` 都遍历目录，可共用防环和分类逻辑，确认前的预检不能取代确认后的实时检查，备份目录不能当散图。

**分享导入**。`library/share_package/import.rs:47–70,143–239` 先 verify_originals，再创建目录，逐张 reader.read → `library/tag_api.rs:242` → `import/originals.rs:6–72` 的 bytes.to_vec 与 ingest_one → `prepare.rs:396` 单元素 complete_batch。对于全新、互异、无失败的 B 字节媒体，包读 2B、暂存写 B、同步后暂存回读 B，哈希约 3B，外加约 B 的克隆。第一遍防尾项损坏时写库，第二遍校验实际使用字节，第三遍验证落盘，不能直接删前两者之一。

1. 保留全包预验。先把第二遍读取所得的 Vec 移交给准备流程，只有合并需重暂存时保留所有权，避免每张复制。将原图准备结果喂给 `complete_tracked_batch` 的无 task 模式。用只供未发布新库的入口，保留旧公开接口的逐项行为，避免失败后调用者观察到额外成功项。重复 SHA、来源层、文件夹顺序和逐项错误需等价。进度仍在成员和智能文件夹完成后才到 100%。
2. `commit.rs:270–407` 每批新图有一次 Immediate 提交意图和一次 Immediate 提交内容，不能合为一次。2,048 张均 ≤1 MiB 且凑满 32 件时，核心提交数 4,096 → 128，不含目录、占位、缓存与重试。`sqlite.rs` 权威库仍 WAL + FULL，文件逐份 sync_all。合成文件库只插 2,048 条日志，1/32/128 行每事务分别 2,081.1 / 51.9 / 16.0 ms。约 40× / 130× 仅指这段合成提交，128 只看趋势，不建议直接放大普通导入批次。
3. 后续仅对私有新库原型化“单次读包”。把全包原件先写到有归属、同卷、独立于库内容的隔离区，流式检查大小/CRC/SHA，全部通过后再创建业务记录。同步后回读同一文件验 SHA 并供解码，借用该文件作为意图暂存，保证身份直到发布。模型从 2B 包读 + B 暂存读变成 B 包读 + B 暂存读，写仍 B，若不能证明同一对象或得额外复制，维持旧路。须预检空间、限额、拒绝坏尾项、测试崩溃清理与先前空库不变。此步有新增复杂度，按设备实测决定取舍。

**色卡是另一条链**。`session/palettes.rs:270–360,438` 已按可见内容去重、查缺、每批 16；`palette_cache.rs` 存储分块 512。`library/thumbnail/derivative.rs:19–41` 的 read_source 验长度、EOF、SHA 并持预算，`PreparedPalette::extract` 又对同一借用切片算 SHA。把已算的二进制摘要放入私有 VerifiedSource，专用提取入口比较它与请求 PaletteKey，保留任意外部 bytes 的校验入口、缓存前重验可见性和原图变化。100 GiB 缺色卡时可少哈希 100 GiB，磁盘读并不会因此消失。

第二次解码只在需要补色且缓存未命中时发生。`fidelity/render/sample.rs` 用线性 sRGB、方向修正、平均与散点两种样本，超预算走分条降采样。不能用 JPEG 网格图代替。只在已有取色需求、预算允许、色彩管线相同且发布时仍可见时尝试共用解码，不能默认把所有图的取色塞进导入。对照首帧、ICC、HDR、透明、EXIF、超大图和 48 字节色卡编码；任一不等价走旧路。即使两个完整解码合为一个，纯解码上限通常也只约 2×。

### 4.5 自动备份与清理：分清读原图和扫目录

`backup/target.rs:333–399` 每次运行用 verified 集合，同一 SHA 跨库只核一次。复用上次备份仍经 `files.rs:6` 的大小和完整 SHA，新内容经 `store` 边复制边算。从 1 TiB 已有原图按 500 MiB/s 读一遍约 35 分钟。mtime、路径、文件 ID 和过去的成功记录都不能排除原地损坏，不允许作为本轮免验通行证。分卷并发哈希只在读带宽未饱和时启用，按实际卷设队列并保留租约。对一块 HDD 不默认并行寻道。

`prune.rs:9–95` 另读完整清单、决定保留、构建 BTreeSet，再列举池中分片。保留 7 个本地日与此前 4 个周的代表、刚发布与同时间点、最新跳过库的最近副本及非受管树。任何完整清单不可读都停止原图 GC。只清普通受管对象，删除旧快照失败不能推断其引用已释放。

- 先在本轮借用清单 SHA，避免逐引用 clone，并比较借用 HashSet 与 BTreeSet 的峰值和查询时间。假设 11 份各 10 万引用，当前可触发 110 万次字符串 clone，约 67 MiB 的十六进制字符拷贝量，不等于常驻内存。可读性优先，排序可观察的回执仍排序。
- 再试从本次**确实删掉**的快照取候选，扣除所有保留引用后定位分片。池有 100 万对象、仅 1,000 候选时，候选阶段最多少遍历约 1,000 倍对象，保留清单解析和核实仍需做。未发布拷贝、旧失败和外来残留不会都在差集中；若不能保证原有清理时效与失败重试，保留原全扫。低风险替代是在完整枚举时仅优化引用集合，先以影子计算比对删除集合，不把持久索引作为唯一授权。
- 端到端按 `1 / ((1−f)+f/s)` 验收。即使某阶段占 80% 且快 100 倍，总体也只有约 4.81 倍。禁止把上面几个互不重合工作负载的倍率相乘。

## 5. 可独立审查的 PR 顺序

每个切片先写能在旧路径复现多余工作的测试，再改一条行为。表内编号是建议顺序，没写依赖的可以独立回退。不要把兼容性修改或格式升级夹带进性能 PR。

|序号|改动与接缝|首先写的失败测试或计数断言|验收和回退|
|---|---|---|---|
|**1**|`recovery::reconcile` 收齐 clear_removals 返回值，调用 `thumbnail::remove_many`|用 `permanent_delete_after_commit` 杀子进程，重开同段 512 项删 128，用 pack_tests 的 SQLite trigger 计 generation 更新；再测重导入、占用、邻键|只重写 384 项且每项一次，旧读者完整，marker 可重试。回退调用点，不动持久格式|
|**2**|`S/backup/package.rs` 与 `BackupPackage` 共用本次打开的 reader|成功备份预览建索引一次；未知必需段、非包、坏清单、同尺寸替换、设置变化、恢复中预览|7 万条目的同次预览索引次数 2 → 1，确认时仍重开，错误码不变。保留路径构造入口可回切|
|2b|独立移除 `BackupPackage::database` 仅用于 ID 判断的深拷贝|错 ID、未选中库损坏、跨库组与多库恢复，计每次数据库提取触发的整份克隆|L 次 → 0 次，保留原有读取错误与摘要检查。可单独撤回函数内改动|
|**3**|仅在壳的私有分享新库启用有界准备和既有批量提交|先验坏尾项零内容、重复 SHA 不丢来源、中间项错误、取消、最后成员及智能文件夹失败；计两类事务|可凑满的 2,048 项样本核心提交 ≤128，结果和顺序逐项比对；失败无正式目录，登记失败保留成品。按调用入口退到 batch=1|
|4|`recovery::withdraw` 的候选查询原型，独立于 1|1/8/32/256 意图，早命中、未命中、旧回执、相同路径多个意图，双进程并发及租约在查询后取得|同等所有权证明前提下 P=32 未命中目标 ≥10×，零债无额外工作。先影子对照，证据不足不启用；索引维护另开 PR|
|5|`VerifiedSource` 保存摘要给色卡读取使用|同一缓冲只哈希一次，错误 key、文件增长、封印变化、缓存损坏、同图不同源回退|色卡编码逐字节一致，原始切片入口仍验 SHA。可退回重新散列|
|6|`package/reader` 与 `target/zipped` 共用精确拷贝及有界读取|短流、长一字节、CRC 错、旧包裹目录、旧日期与 5 GiB 数据库|坏包和介质错误可区分，临时文件无残留，旧布局只读。先迁一种读取动作，逐函数回退|
|7|`prepare_snapshot` 拥有清单、租约与问题，先迁目录，再迁手动包|离线库、组新增依赖、跨库同 SHA、取消与末尾磁盘满|逐字段比对清单和回执，掉电旧包可读，目录尝试失败不触发清理。保留格式和原适配器|
|8|`prune` 借用引用集合，候选差集只做对照|同时间、时钟倒退、跳过库、不可读清单、未知树、旧孤儿和失败重试|删除集合与旧实现完全一致，测扫描数与 RSS。无法覆盖孤儿就只合并集合优化|
|9|`stage_import` 与恢复共享普通路径判定、目录不覆盖与受管清单检查|发布前占名、父目录替换、junction、异物、旧日志、第二库发布失败|异物和原库逐字节保留，撤回可重入。先抽判定，之后每次迁一个发布者，不改日志版本|
|10|登记、换址共用身份检查，收口回执与取消守卫|离线后同路径异库、复制中变更、登记失败、重试/遗忘竞态、退出与安装交接|登记只出现一次，原位置保留，未登记副本仍可见；退回旧命令编排|
|11|设置导出字段映射和恢复预览复用；日志投影另一个 PR|设置目录移动、回退失败、后来更改硬件、坏设置、禁用日志、滚动时写入失败|设置和目录一致或日志可重放，导出无原始敏感值。原文件格式可读，禁止以清日志回滚|
|12|按一个错误族迁入 Failure 投影，接着按一个入口迁 TS 会话|`projection_tests` 对照嵌套错误、过期计划、双击排队、空库启动、选择变化、跨库部分失败|保留 IPC 名、权限、通知、翻译及焦点行为。每次替换一个调用方并删除旧路径|
|13|依赖 3、5 的可选实验分开提交，分别验证单读包、同解码取色；恢复限额并行独立测试|大图超预算、取消、坏尾项、旧库迁移、磁盘满、HDR 和颜色金样|仅当真实工作负载收益显著且崩溃矩阵等价才接入，任何偏差保留旧实现|

**测试入口**。以下是后续实施时的命令，不代表本次运行了 Rust。先用窄过滤再跑仓库全套；测试模块归属按 `crates/kinshoko-core/Cargo.toml` 与 `tests/integration.rs`，不要假定每个 rs 都是独立二进制。

```sh
npm run check -- src/backup src/settings/Backup src/library/Share src/library/useImport src/runLog
npm run check -- --rust-only --lib retiring_a_batch_rewrites_only_survivors_once
npm run check -- --rust-only --lib batch_recovery_tests
npm run check -- --rust-only --lib share_package
npm run check -- --rust-only --test integration backup_
npm run check -- --rust-only --test integration import_recovery
npm run check -- --rust-only --test backup_content_restore
npm run check -- --rust-only --test import_pipeline
npm run check -- --rust-only --test permanent_delete
npm run check -- --rust
cargo nextest run --workspace --exclude pin-render --locked
```

覆盖现有 `T/backup_crash.rs`、`T/backup_unreadable_manifest.rs`、`T/backup_zip_sizes.rs`、`T/backup_content_restore.rs`、`T/library_maintenance.rs`、`T/application_settings_backup_failures.rs`、`T/palette_fill.rs` 与 `C/library/import/originals/batch_recovery_tests/safety.rs`。特别复用 `ownership_replacement_after_hash_is_never_unlinked` 和 `ownership_another_process_cannot_clean_through_a_snapshot_lease`。改 ErrorKind 再跑 `npm run bindings` 并比对，不削弱命令、错误、镜像或锁序守卫。

**真实设备验收**。同一 release 构建配置、相同输入与电源策略，Windows NTFS 单盘/跨卷 SSD、移动 HDD、exFAT、FAT32 上限分别测，冷启动与热缓存分开。建议每格先做一次预热，再至少 20 次交替基线/候选记录 p50、p95、峰值工作集、打开文件数、逻辑读写量、物理读写量、SHA 字节、解码次数、FULL 提交、锁持有与取消延迟。分别用 10 万小图、100 GiB 大图、50% 重复、1% 增量、同段/分散命中、离线库和 0/1/32 个未完成意图。普通导入复用 `wait_with_stages`，并行线程的 decode/hash 等耗时不能相加当墙钟。对照原图字节、整理摘要、来源、组和用户设置，缓存单独比对。任何数据差异或未解释的权限变化立即拒绝；建议 p95 或峰值内存回退超过 5% 时先复测再决定。性能计数用本地测试埋点，不扩大正式日志。

### 复核记录

从下方脚本独立重跑，626 个文件的双端与增删计数逐格一致。开库查询 32 个未命中为 464.49 → 23.46 ms，256 个为 4,478.65 → 28.02 ms；同段索引为 59.47 → 1.11 ms，搬迁条数仍为 57,280 → 384；ZIP 双开与单开为 1,060.71 → 465.81 ms。WAL 单行、32、128 项分别 1,260.63、59.92、21.32 ms，128 项在这轮只有约 59 倍，说明不能把单次百倍当成稳定承诺。前述前端过滤命令通过 168 项。未编译 Rust 或运行真机备份，报告不据此断言线上性能。

## 附录 A　复现

在 v1.3.1 工作树根目录执行。以下 Python 块各自可复制运行，统计用 tree-sitter 0.27.0 和 tree-sitter-rust 0.24.2，图片实验另需 Pillow。统计脚本的首个参数传此报告路径，它读取附录 B 的文件名单，从 Git 对象重新解析，逐行核对每格，最后输出文件数及旧生产、旧测试、现生产、现测试、生产增删、测试增删。基准使用临时库或内存，不碰用户资料。各次计时与机器负载有关，关注数量级与反例。

<details>
<summary>逐文件复算（含内联 Rust 测试）</summary>

```python
import re
import subprocess as sp
import sys

import tree_sitter_rust as rust
from tree_sitter import Language, Parser

parser = Parser(Language(rust.language()))
a, b = "v1.2.3", "v1.3.1"


def git(*args):
    return sp.check_output(["git", *args])


prefix = {
    "C/": "crates/kinshoko-core/src/",
    "T/": "crates/kinshoko-core/tests/",
    "S/": "src-tauri/src/",
    "F/": "src/",
}


def split(name, data):
    n = len(data.splitlines())
    if name.startswith("T/") or re.search(
        r"/tests?[/\.]|_tests[/\.]|\.(test|fixtures|scan)\.", name
    ):
        return n, set(range(1, n + 1))
    tests = set()
    if name.endswith(".rs") and n:
        root = parser.parse(data).root_node
        assert not root.has_error, name
        stack = [root]
        while stack:
            x = stack.pop()
            if x.type == "attribute_item" and re.sub(rb"\s+", b"", x.text) in (
                b"#[cfg(test)]",
                b"#[test]",
            ):
                y = x.next_named_sibling
                while y and y.type in (
                    "attribute_item",
                    "line_comment",
                    "block_comment",
                ):
                    y = y.next_named_sibling
                assert y, (name, x)
                tests.update(range(x.start_point.row + 1, y.end_point.row + 2))
            stack.extend(x.named_children)
    return n, tests


doc = open(sys.argv[1], encoding="utf8").read()
manifest = {
    m[1]: (m[0], list(map(int, m[2:])))
    for m in re.findall(
        r"^\|([A-M]|X[1-5])\|`([^`]+)`\|(\d+)/(\d+)\|(\d+)/(\d+)\|(\d+)/(\d+)\|(\d+)/(\d+)\|$",
        doc,
        re.M,
    )
}
rows = []
for item in (
    git("diff", "--numstat", "--no-renames", a, b, "--", "*.rs", "*.ts", "*.tsx")
    .decode()
    .splitlines()
):
    plus, minus, p = item.split("\t")
    name = next((k + p[len(v) :] for k, v in prefix.items() if p.startswith(v)), p)
    if name not in manifest:
        continue
    g, expected = manifest[name]
    diff = git("diff", "--no-renames", "-U0", a, b, "--", p)
    old, ot = split(
        name, git("show", a + ":" + p) if b"new file mode" not in diff else b""
    )
    new, nt = split(
        name, git("show", b + ":" + p) if b"deleted file mode" not in diff else b""
    )
    tp = tm = 0
    for i, m, j, n in re.findall(
        rb"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", diff, re.M
    ):
        tm += sum(l in ot for l in range(int(i), int(i) + int(m or 1)))
        tp += sum(l in nt for l in range(int(j), int(j) + int(n or 1)))
    assert old + int(plus) - int(minus) == new, name
    rows.append(
        [
            g,
            name,
            old - len(ot),
            len(ot),
            new - len(nt),
            len(nt),
            int(plus) - tp,
            int(minus) - tm,
            tp,
            tm,
        ]
    )
    assert rows[-1][2:] == expected, (name, rows[-1], expected)
assert len(rows) == len(manifest) == 626
for g in ("all", "rust", "ts"):
    v = [
        r
        for r in rows
        if len(r[0]) == 1 and g in ("all", "rust" if r[1].endswith(".rs") else "ts")
    ]
    print(g, len(v), [sum(x) for x in list(zip(*v))[2:]])
```

</details>

<details>
<summary>缓存索引模拟（7 次）</summary>

```python
import sqlite3
import statistics
import time
from pathlib import Path

schema = (
    Path("crates/kinshoko-core/src/library/thumbnail/pack_index.rs")
    .read_text()
    .split('const SCHEMA: &str = "')[1]
    .split('";')[0]
)


def run(batch, segments):
    c = sqlite3.connect(":memory:", isolation_level=None)
    c.executescript(schema)
    keys = [f"{i:064x}-128" for i in range(512)]
    c.executemany(
        "INSERT INTO entry VALUES(?,?,?,?,0)",
        [(k, str(i % segments), i, 32768) for i, k in enumerate(keys)],
    )
    start = time.perf_counter()
    copies = 0
    for i in range(0, 128, batch):
        c.execute("BEGIN")
        for k in keys[i : i + batch]:
            p = k[:-3]
            where = " WHERE key>=?1 AND key < ?1 || char(127)"
            c.execute(
                "INSERT OR IGNORE INTO compact SELECT generation FROM entry" + where,
                (p,),
            )
            c.execute("DELETE FROM entry" + where, (p,))
        c.execute("COMMIT")
        c.execute("BEGIN")
        for (g,) in c.execute("SELECT id FROM compact").fetchall():
            copies += c.execute(
                "UPDATE entry SET generation=? WHERE generation=?", (g + "x", g)
            ).rowcount
        c.execute("DELETE FROM compact")
        c.execute("COMMIT")
    t = 1000 * (time.perf_counter() - start)
    assert [k for (k,) in c.execute("SELECT key FROM entry ORDER BY key")] == keys[128:]
    assert c.execute("SELECT total FROM usage").fetchone()[0] == 384 * 32768
    c.close()
    return copies, t


for s in (1, 8, 128):
    for b in (1, 128):
        r = [run(b, s) for _ in range(7)]
        print(s, b, r[0][0], statistics.median(t for _, t in r))
```

</details>

<details>
<summary>对账、索引、WAL 与图片微基准（原两轮查询共用建表，混合断言后恢复空债表）</summary>

```python
import hashlib
import io
import platform
import random
import sqlite3 as s
import statistics
import sys
import tempfile
import time
import zipfile

from PIL import Image


def measure(f, k=5):
    a = []
    for i in range(k):
        t = time.perf_counter()
        f()
        a.append(round((time.perf_counter() - t) * 1000, 3))
    return a, statistics.median(a)


print(sys.version, platform.platform(), s.sqlite_version, Image.__version__)
c = s.connect(":memory:", isolation_level=None)
for f in ["0001_library", "0046_import_pending", "0067_permanent_delete"]:
    c.executescript(
        open("crates/kinshoko-core/src/library/migrations/" + f + ".sql").read()
    )
c.execute("alter table image add column deleted_at integer")


def rel(i):
    return "originals/ab/" + ("%064x" % i) + ".jpg"


c.executemany(
    "insert into image values(null,?,?,100,'jpg',?,100,100,1,'x',0,null)",
    ((str(i), "%064x" % i, rel(i)) for i in range(100000)),
)
old = "SELECT EXISTS(SELECT 1 FROM image WHERE rel_path=?1) OR EXISTS(SELECT 1 FROM original_removal WHERE rel_path=?1)"
new = "SELECT r.path FROM image i CROSS JOIN wanted r ON r.path=i.rel_path UNION SELECT r.path FROM original_removal d JOIN wanted r ON r.path=d.rel_path"


def scan():
    return {x for (x,) in wanted if c.execute(old, (x,)).fetchone()[0]}


def temp():
    c.execute("BEGIN")
    c.execute("create temp table wanted(path text primary key) without rowid")
    c.executemany("insert or ignore into wanted values(?)", wanted)
    res = {x for (x,) in c.execute(new)}
    c.execute("drop table wanted")
    c.execute("COMMIT")
    return res


for n in [1, 32, 256]:
    wanted = [(rel(100000 + i),) for i in range(n)]
    print("lookup", n, measure(scan), measure(temp))
wanted = [(rel(i),) for i in range(0, 100200, 157)] + [(rel(100001),)] * 2
c.execute("insert into original_removal values(?, 'x')", (rel(100001),))
assert scan() == temp()
print("mixed OK", c.execute("explain query plan " + old, ("x",)).fetchall())
c.execute("delete from original_removal")
for n in [1, 8, 32]:
    wanted = [(rel(100000 + i),) for i in range(n)]
    print("miss", n, measure(scan), measure(temp))
    wanted = [(rel(i),) for i in range(n)]
    print("early", n, measure(scan), measure(temp))
before = c.execute("pragma page_count").fetchone()[0]
start = time.perf_counter()
c.execute("create index by_path on image(rel_path)")
print(
    "build ms",
    1000 * (time.perf_counter() - start),
    "bytes",
    (c.execute("pragma page_count").fetchone()[0] - before)
    * c.execute("pragma page_size").fetchone()[0],
)
for n in [1, 8, 32, 256]:
    wanted = [(rel(100000 + i),) for i in range(n)]
    print("index", n, measure(scan))
print(c.execute("explain query plan " + old, ("x",)).fetchall())
with tempfile.TemporaryDirectory() as d:
    for b in (1, 32, 128):

        def write():
            with s.connect(d + "/b" + str(b), isolation_level=None) as db:
                db.execute("pragma journal_mode=WAL")
                db.execute("pragma synchronous=FULL")
                db.execute("drop table if exists logs")
                db.execute("create table logs(id integer primary key,v text)")
                for i in range(0, 2048, b):
                    db.execute("begin immediate")
                    db.executemany(
                        "insert into logs values(?,?)",
                        ((j, rel(j)) for j in range(i, i + b)),
                    )
                    db.execute("commit")
                assert db.execute("select count(*) from logs").fetchone()[0] == 2048
            db.close()

        print("wal", b, measure(write))
rng = random.Random(3)
im = Image.frombytes("RGB", (2048, 1536), rng.randbytes(2048 * 1536 * 3))
for fmt in ["JPEG", "PNG", "WEBP"]:
    buf = io.BytesIO()
    im.save(buf, fmt, quality=90)
    data = buf.getvalue()

    def pack(method):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", method) as z:
            z.writestr("a", data)
        return len(out.getvalue())

    def decode():
        with Image.open(io.BytesIO(data)) as obj:
            obj.load()

    print(
        fmt,
        len(data),
        [(pack(m), measure(lambda: pack(m))) for m in (0, 8)],
        "sha",
        measure(lambda: hashlib.sha256(data).digest()),
        "decode",
        measure(decode),
    )
```

</details>

<details>
<summary>ZIP64 目录实验（5 对）</summary>

```python
import hashlib
import io
import statistics
import time
import zipfile

out = io.BytesIO()
with zipfile.ZipFile(out, "w", allowZip64=True) as z:
    for i in range(70000):
        h = hashlib.sha256(str(i).encode()).hexdigest()
        z.writestr("originals/" + h[:2] + "/" + h, b"")
    z.writestr("manifest.json", b"{}", compress_type=8)
data = out.getvalue()


def open_index():
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.read("manifest.json") == b"{}"
        assert len({a.filename.lower() for a in z.infolist()}) == 70001


def measure(n):
    t = time.perf_counter()
    for _ in range(n):
        open_index()
    return 1000 * (time.perf_counter() - t)


print(len(data))
both = [(measure(2), measure(1)) for _ in range(5)]
print(both, list(map(statistics.median, zip(*both))))
```

</details>

## 附录 B　逐文件底账

各行依次为旧生产/测试、现生产/测试、生产加/删、测试加/删。旧值全零表示新增，现值全零表示删除。表按主责而非调用次数归类。下列折叠项也给出旁账供交叉审查。

<details>
<summary>A　容器、卷限制（7）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|A|`C/package/cleanup.rs`|0/0|29/66|29/0|66/0|
|A|`C/package/mod.rs`|94/2|96/2|3/1|0/0|
|A|`C/package/reader.rs`|200/0|246/0|64/18|0/0|
|A|`C/package/tests.rs`|0/283|0/356|0/0|73/0|
|A|`C/package/writer.rs`|217/0|235/0|20/2|0/0|
|A|`S/package.rs`|0/0|38/15|38/0|15/0|
|A|`T/support/zip_archive.rs`|0/0|0/44|0/0|44/0|

</details>

<details>
<summary>B　快照、目录与单文件备份（31）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|B|`C/backup/mod.rs`|35/0|38/0|10/7|0/0|
|B|`C/backup/plan.rs`|235/48|312/48|105/28|0/0|
|B|`C/backup/target.rs`|377/0|400/0|35/12|0/0|
|B|`C/backup/target/files.rs`|192/0|405/0|249/36|0/0|
|B|`C/backup/target/group_captures.rs`|105/0|126/0|21/0|0/0|
|B|`C/backup/target/package.rs`|534/0|555/24|72/49|22/0|
|B|`C/backup/target/package/view.rs`|80/0|71/0|1/10|0/0|
|B|`C/backup/target/prune.rs`|68/0|95/0|33/6|0/0|
|B|`C/backup/target/request.rs`|0/0|92/0|92/0|0/0|
|B|`C/backup/target/snapshot.rs`|150/0|195/89|46/1|89/0|
|B|`C/backup/target/source.rs`|382/0|352/0|102/132|0/0|
|B|`C/backup/target/zipped.rs`|236/30|258/30|68/46|0/0|
|B|`C/library/backup.rs`|505/0|521/0|61/45|0/0|
|B|`C/library/backup/curation.rs`|129/0|180/0|52/1|0/0|
|B|`C/library/backup/snapshot.rs`|72/0|212/33|154/14|33/0|
|B|`T/backup_content_definitions.rs`|0/447|0/457|0/0|27/17|
|B|`T/backup_damaged_records.rs`|0/0|0/683|0/0|683/0|
|B|`T/backup_duplicate_names.rs`|0/162|0/190|0/0|36/8|
|B|`T/backup_eagle.rs`|0/83|0/94|0/0|14/3|
|B|`T/backup_import.rs`|0/363|0/392|0/0|35/6|
|B|`T/backup_package.rs`|0/567|0/550|0/0|152/169|
|B|`T/backup_package_cleanup.rs`|0/0|0/108|0/0|108/0|
|B|`T/backup_package_sample.rs`|0/172|0/188|0/0|20/4|
|B|`T/backup_package_selection.rs`|0/0|0/151|0/0|151/0|
|B|`T/backup_plan.rs`|0/102|0/167|0/0|65/0|
|B|`T/backup_unreadable_manifest.rs`|0/142|0/331|0/0|206/17|
|B|`T/backup_zip_sizes.rs`|0/0|0/291|0/0|291/0|
|B|`T/backup_zipped_folder.rs`|0/417|0/453|0/0|42/6|
|B|`T/backup_zipped_upgrade.rs`|0/0|0/111|0/0|111/0|
|B|`T/reference_group_capture_backup.rs`|0/206|0/212|0/0|10/4|
|B|`T/support/portable_library.rs`|0/45|0/43|0/0|0/2|

</details>

<details>
<summary>C　恢复、命名与登记日志（15）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|C|`C/backup/restore.rs`|218/0|538/0|361/41|0/0|
|C|`C/backup/restore/stage.rs`|0/0|123/0|123/0|0/0|
|C|`C/backup/target/names.rs`|100/105|89/105|3/14|0/0|
|C|`C/backup/target/report.rs`|429/4|549/4|125/5|0/0|
|C|`C/backup/target/report/backup_restore_tests.rs`|0/400|0/903|0/0|515/12|
|C|`C/backup/target/report/projection_tests.rs`|0/170|0/245|0/0|75/0|
|C|`C/backup/target/restoring.rs`|554/0|485/0|78/147|0/0|
|C|`C/written_names.rs`|146/91|159/91|13/0|0/0|
|C|`T/backup_content_restore.rs`|0/510|0/637|0/0|143/16|
|C|`T/backup_crash.rs`|0/113|0/128|0/0|23/8|
|C|`T/backup_restore.rs`|0/508|0/557|0/0|67/18|
|C|`T/backup_restore_names.rs`|0/171|0/221|0/0|57/7|
|C|`T/backup_restore_progress.rs`|0/220|0/265|0/0|85/40|
|C|`T/backup_restore_unavailable.rs`|0/157|0/161|0/0|16/12|
|C|`T/support/restore.rs`|0/0|0/11|0/0|11/0|

</details>

<details>
<summary>D　分享包、参考组包与共用快照（12）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|D|`C/library/package.rs`|299/0|314/0|149/134|0/0|
|D|`C/library/share_package/export.rs`|229/0|293/0|112/48|0/0|
|D|`C/library/share_package/import.rs`|184/0|240/0|83/27|0/0|
|D|`C/library/share_package/mod.rs`|229/2|283/2|60/6|0/0|
|D|`C/library/share_package/smart_folders.rs`|0/0|463/0|463/0|0/0|
|D|`C/library/share_package/tests.rs`|0/231|0/661|0/0|431/1|
|D|`C/library/share_package/tests/smart_folders.rs`|0/0|0/782|0/0|782/0|
|D|`C/library/smart_folders/share.rs`|0/0|189/0|189/0|0/0|
|D|`C/reference_groups/package.rs`|394/0|394/0|1/1|0/0|
|D|`C/reference_groups/package/import.rs`|230/0|271/0|70/29|0/0|
|D|`T/reference_group_package.rs`|0/722|0/847|0/0|127/2|
|D|`T/support/group_package.rs`|0/300|0/298|0/0|0/2|

</details>

<details>
<summary>E　导入流水线、放置与预览（17）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|E|`C/library/clipboard.rs`|133/18|162/18|31/2|0/0|
|E|`C/library/import/collect.rs`|203/30|227/30|33/9|0/0|
|E|`C/library/import/commit.rs`|375/2|472/2|112/15|0/0|
|E|`C/library/import/commit/record.rs`|235/0|240/0|9/4|0/0|
|E|`C/library/import/mod.rs`|499/4|517/4|23/5|0/0|
|E|`C/library/import/originals.rs`|227/115|226/247|42/43|151/19|
|E|`C/library/import/originals/batch_recovery_tests/safety.rs`|0/0|0/721|0/0|721/0|
|E|`C/library/import/prepare.rs`|402/0|400/0|2/4|0/0|
|E|`C/library/import/tests.rs`|0/155|0/198|0/0|87/44|
|E|`C/library/placement.rs`|226/0|232/0|13/7|0/0|
|E|`C/library/save.rs`|122/0|143/0|22/1|0/0|
|E|`C/session/import_preview.rs`|105/0|106/0|2/1|0/0|
|E|`C/workspace/import_preview.rs`|405/0|380/0|82/107|0/0|
|E|`T/import_pipeline.rs`|0/592|0/595|0/0|6/3|
|E|`T/import_preview.rs`|0/520|0/580|0/0|60/0|
|E|`T/import_preview_revocation.rs`|0/443|0/504|0/0|61/0|
|E|`T/save_destination.rs`|0/510|0/737|0/0|229/2|

</details>

<details>
<summary>F　对账、撤销与永久删除（7）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|F|`C/library/fault.rs`|84/0|98/16|21/7|16/0|
|F|`C/library/import_undo.rs`|0/0|171/0|171/0|0/0|
|F|`C/library/permanent_delete.rs`|288/0|336/68|91/43|68/0|
|F|`C/library/recovery.rs`|250/20|427/16|216/39|2/6|
|F|`C/library/recovery/ownership.rs`|0/0|211/2|211/0|2/0|
|F|`T/import_recovery.rs`|0/245|0/353|0/0|115/7|
|F|`T/permanent_delete_trash.rs`|0/248|0/401|0/0|163/10|

</details>

<details>
<summary>G　换址、多库、设备目录与 SQLite（13）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|G|`C/atomic_file.rs`|0/0|51/46|51/0|46/0|
|G|`C/data_dirs.rs`|417/0|442/49|25/0|49/0|
|G|`C/device.rs`|288/0|310/0|31/9|0/0|
|G|`C/device_libraries.rs`|493/0|517/0|154/130|0/0|
|G|`C/device_libraries/imports.rs`|424/0|479/0|57/2|0/0|
|G|`C/device_libraries/registration.rs`|88/0|171/0|96/13|0/0|
|G|`C/device_libraries/relocation.rs`|0/0|327/0|327/0|0/0|
|G|`C/library/store.rs`|460/2|521/2|70/9|0/0|
|G|`C/library/store/tests.rs`|0/102|0/310|0/0|208/0|
|G|`C/sqlite.rs`|33/0|53/0|21/1|0/0|
|G|`T/device_libraries.rs`|0/425|0/1312|0/0|912/25|
|G|`T/library_maintenance.rs`|0/0|0/586|0/0|586/0|
|G|`T/writer_switch.rs`|0/514|0/527|0/0|25/12|

</details>

<details>
<summary>H　偏好、设置包、安全模式与窗位（15）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|H|`C/application_settings_backup.rs`|368/0|349/351|55/74|351/0|
|H|`C/interface_lang.rs`|158/77|144/77|2/16|0/0|
|H|`C/library/lens.rs`|241/0|243/10|2/0|10/0|
|H|`C/session/lens.rs`|116/0|128/0|16/4|0/0|
|H|`C/session/permit.rs`|280/0|291/0|11/0|0/0|
|H|`C/settings/mod.rs`|432/0|524/66|120/27|65/0|
|H|`C/ui_scale.rs`|99/0|86/0|3/16|0/0|
|H|`S/shell/window_state.rs`|51/37|102/102|52/1|65/0|
|H|`T/app_settings.rs`|0/512|0/555|0/0|45/2|
|H|`T/application_settings_backup.rs`|0/620|0/519|0/0|74/175|
|H|`T/application_settings_backup_failures.rs`|0/0|0/168|0/0|168/0|
|H|`T/application_settings_backup_packages.rs`|0/160|0/309|0/0|161/12|
|H|`T/safe_mode_scope.rs`|0/523|0/526|0/0|6/3|
|H|`T/safe_mode_scope_workspace.rs`|0/137|0/138|0/0|1/0|
|H|`T/ui_scale.rs`|0/70|0/79|0/0|10/1|

</details>

<details>
<summary>I　诊断、运行日志及前后端（10）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|I|`C/diagnostics/log_event.rs`|221/0|313/20|132/40|20/0|
|I|`C/diagnostics/mod.rs`|307/7|248/7|22/81|0/0|
|I|`C/diagnostics/run_log.rs`|308/21|406/21|107/9|0/0|
|I|`C/diagnostics/timing.rs`|94/0|110/0|17/1|0/0|
|I|`F/runLog.test.ts`|0/57|0/155|0/0|101/3|
|I|`F/runLog.ts`|40/0|76/0|55/19|0/0|
|I|`S/diagnostics.rs`|207/98|220/98|14/1|0/0|
|I|`S/run_log.rs`|189/68|211/340|60/38|272/0|
|I|`T/diagnostics.rs`|0/202|0/215|0/0|23/10|
|I|`T/run_log.rs`|0/397|0/715|0/0|347/29|

</details>

<details>
<summary>J　缩略图段、色卡缓存与任务（22）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|J|`C/desktop/history/thumbs/flight.rs`|90/0|0/0|0/90|0/0|
|J|`C/desktop/history/thumbs/mod.rs`|516/2|506/2|10/20|0/0|
|J|`C/library/palette/codec.rs`|0/0|182/3|182/0|3/0|
|J|`C/library/palette/codec_tests.rs`|0/0|0/165|0/0|165/0|
|J|`C/library/thumbnail.rs`|314/3|323/3|13/4|0/0|
|J|`C/library/thumbnail/cleanup.rs`|70/0|98/44|64/33|41/0|
|J|`C/library/thumbnail/derivative.rs`|280/0|277/0|78/81|0/0|
|J|`C/library/thumbnail/media_cache_pack.rs`|610/54|424/5|29/215|2/51|
|J|`C/library/thumbnail/pack_index.rs`|0/0|226/51|226/0|51/0|
|J|`C/library/thumbnail/pack_reader.rs`|267/0|263/0|1/5|0/0|
|J|`C/library/thumbnail/pack_tests.rs`|0/240|0/285|0/0|45/0|
|J|`C/library/thumbnail/tests.rs`|0/63|0/228|0/0|165/0|
|J|`C/palette_cache.rs`|0/0|442/2|442/0|2/0|
|J|`C/palette_cache/tests.rs`|0/0|0/713|0/0|713/0|
|J|`C/palette_table.rs`|0/0|98/44|98/0|44/0|
|J|`C/session/palette_task.rs`|0/0|226/0|226/0|0/0|
|J|`C/session/palettes.rs`|0/0|637/0|637/0|0/0|
|J|`C/single_flight.rs`|0/0|94/56|94/0|56/0|
|J|`T/palette_fill.rs`|0/0|0/801|0/0|801/0|
|J|`T/palette_task.rs`|0/0|0/331|0/0|331/0|
|J|`T/placeholder.rs`|0/213|0/214|0/0|1/0|
|J|`T/workspace_thumbnails.rs`|0/64|0/65|0/0|1/0|

</details>

<details>
<summary>K　命令、操作互斥与登记衔接（15）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|K|`S/backup.rs`|579/0|658/72|300/221|72/0|
|K|`S/backup/operation.rs`|125/245|255/503|135/5|258/0|
|K|`S/backup/package.rs`|287/0|254/52|37/69|51/0|
|K|`S/backup/restoring.rs`|0/0|359/0|359/0|0/0|
|K|`S/data_dirs.rs`|187/17|193/74|29/23|58/1|
|K|`S/file_drop.rs`|141/60|173/118|61/29|78/20|
|K|`S/library/import_commands.rs`|120/0|172/0|55/3|0/0|
|K|`S/library/maintenance.rs`|0/0|177/80|177/0|80/0|
|K|`S/library/portable.rs`|106/27|117/27|12/1|0/0|
|K|`S/library/registry_commands.rs`|220/0|231/0|35/24|0/0|
|K|`S/library/save_destination.rs`|263/65|279/150|27/11|85/0|
|K|`S/library/settings_backup.rs`|188/0|199/0|59/48|0/0|
|K|`S/library/share_package.rs`|409/0|519/0|260/150|0/0|
|K|`S/library/thumbnails.rs`|87/199|127/291|51/11|94/2|
|K|`S/library/workspace/frozen_delete.rs`|122/0|127/0|5/0|0/0|

</details>

<details>
<summary>L　备份和分享入口、恢复会话（29）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|L|`F/backup/BackupFileRestore.fixtures.ts`|0/46|0/46|0/0|1/1|
|L|`F/backup/BackupFileRestore.test.tsx`|0/294|0/777|0/0|516/33|
|L|`F/backup/BackupFileRestore.tsx`|474/0|549/0|256/181|0/0|
|L|`F/backup/BackupFileResult.tsx`|0/0|24/0|24/0|0/0|
|L|`F/backup/OpenRestoredCopy.tsx`|0/0|58/0|58/0|0/0|
|L|`F/backup/PackageHost.test.tsx`|0/141|0/305|0/0|166/2|
|L|`F/backup/PackageHost.tsx`|39/0|40/0|3/2|0/0|
|L|`F/backup/RestoreOutcome.tsx`|0/0|177/0|177/0|0/0|
|L|`F/backup/RestoreProgress.test.tsx`|0/0|0/18|0/0|18/0|
|L|`F/backup/RestoreProgress.tsx`|44/0|44/0|2/2|0/0|
|L|`F/backup/addToList.tsx`|0/0|87/0|87/0|0/0|
|L|`F/backup/kinshokoFile.ts`|169/0|234/0|129/64|0/0|
|L|`F/i18n/backup.en.test.tsx`|0/148|0/157|0/0|21/12|
|L|`F/ipc/sharePackage.ts`|58/0|59/0|2/1|0/0|
|L|`F/library/ShareExportDialog.test.tsx`|0/0|0/186|0/0|186/0|
|L|`F/library/ShareExportDialog.tsx`|173/0|126/0|53/100|0/0|
|L|`F/library/ShareImportDialog.test.tsx`|0/0|0/236|0/0|236/0|
|L|`F/library/ShareImportDialog.tsx`|195/0|118/0|66/143|0/0|
|L|`F/library/useShareTransfer.tsx`|0/0|106/0|106/0|0/0|
|L|`F/settings/ApplicationSettingsBackup.tsx`|150/0|145/0|43/48|0/0|
|L|`F/settings/Backup.fixtures.ts`|0/58|0/63|0/0|6/1|
|L|`F/settings/Backup.status.test.tsx`|0/0|0/80|0/0|80/0|
|L|`F/settings/Backup.test.tsx`|0/514|0/1170|0/0|666/10|
|L|`F/settings/Backup.tsx`|421/0|454/0|106/73|0/0|
|L|`F/settings/BackupFileSettings.test.tsx`|0/210|0/337|0/0|132/5|
|L|`F/settings/BackupFileSettings.tsx`|245/0|231/0|24/38|0/0|
|L|`F/settings/SettingsPanel.restore.test.tsx`|0/0|0/149|0/0|149/0|
|L|`F/settings/SnapshotRestore.tsx`|173/0|509/0|419/83|0/0|
|L|`F/state/sharePackage.ts`|0/0|9/0|9/0|0/0|

</details>

<details>
<summary>M　导入回执、库管理、删除和设置界面（90）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|M|`F/App.drop-destination.test.tsx`|0/37|0/385|0/0|368/20|
|M|`F/App.import-recovery.test.tsx`|0/84|0/126|0/0|49/7|
|M|`F/App.import.test.tsx`|0/450|0/458|0/0|23/15|
|M|`F/App.libraries.test.tsx`|0/354|0/449|0/0|144/49|
|M|`F/App.safe-mode.page.test.tsx`|0/0|0/71|0/0|71/0|
|M|`F/App.safe-mode.rating.test.tsx`|0/112|0/112|0/0|11/11|
|M|`F/App.safe-mode.test.tsx`|0/222|0/245|0/0|27/4|
|M|`F/App.startup-destinations.test.tsx`|0/31|0/32|0/0|1/0|
|M|`F/App.trash-import.test.tsx`|0/118|0/266|0/0|164/16|
|M|`F/App.two-libraries.test.tsx`|0/134|0/236|0/0|110/8|
|M|`F/i18n/importing.en.test.tsx`|0/144|0/144|0/0|2/2|
|M|`F/i18n/mainWindow.library.en.test.tsx`|0/133|0/145|0/0|12/0|
|M|`F/ipc/fileDrop.test.ts`|0/286|0/584|0/0|306/8|
|M|`F/ipc/fileDrop.ts`|99/0|199/0|148/48|0/0|
|M|`F/library/CreateLibrary.test.tsx`|0/0|0/32|0/0|32/0|
|M|`F/library/CreateLibrary.tsx`|311/0|219/0|66/158|0/0|
|M|`F/library/DeletePreview.tsx`|0/0|87/0|87/0|0/0|
|M|`F/library/DropGuide.tsx`|0/0|154/0|154/0|0/0|
|M|`F/library/ImportBar.backup.test.tsx`|0/252|0/595|0/0|352/9|
|M|`F/library/ImportBar.drop.test.tsx`|0/35|0/36|0/0|3/2|
|M|`F/library/ImportBar.test.tsx`|0/393|0/467|0/0|86/12|
|M|`F/library/ImportBar.tsx`|446/0|512/0|157/91|0/0|
|M|`F/library/ImportBarParts.tsx`|488/0|588/0|234/134|0/0|
|M|`F/library/ImportCards.tsx`|168/0|165/0|66/69|0/0|
|M|`F/library/ImportMenu.control.test.tsx`|0/89|0/114|0/0|27/2|
|M|`F/library/ImportMenu.prefill.test.tsx`|0/158|0/216|0/0|67/9|
|M|`F/library/ImportMenu.test.tsx`|0/407|0/614|0/0|232/25|
|M|`F/library/ImportMenu.tsx`|209/0|248/0|77/38|0/0|
|M|`F/library/LibraryMaintenance.test.tsx`|0/0|0/269|0/0|269/0|
|M|`F/library/LibraryMaintenance.tsx`|0/0|161/0|161/0|0/0|
|M|`F/library/LibraryPicker.test.tsx`|0/73|0/100|0/0|29/2|
|M|`F/library/LibraryPicker.tsx`|347/0|372/0|177/152|0/0|
|M|`F/library/MaintenanceError.tsx`|0/0|12/0|12/0|0/0|
|M|`F/library/MoveLibrary.tsx`|0/0|168/0|168/0|0/0|
|M|`F/library/PermanentDeleteBatch.tsx`|218/0|258/0|93/53|0/0|
|M|`F/library/PermanentDeleteConfirm.tsx`|155/0|148/0|28/35|0/0|
|M|`F/library/SaveDestination.test.tsx`|0/316|0/441|0/0|136/11|
|M|`F/library/SaveDestination.tsx`|322/0|282/0|56/96|0/0|
|M|`F/library/SaveFolderField.tsx`|0/0|56/0|56/0|0/0|
|M|`F/library/SaveLibraryField.tsx`|0/0|63/0|63/0|0/0|
|M|`F/library/SealedImportPreview.test.tsx`|0/0|0/115|0/0|115/0|
|M|`F/library/SealedImportPreview.tsx`|116/0|182/0|98/32|0/0|
|M|`F/library/SelectionPanel.safe-mode.test.tsx`|0/0|0/89|0/0|89/0|
|M|`F/library/TrashControls.test.tsx`|0/0|0/248|0/0|248/0|
|M|`F/library/TrashControls.tsx`|0/0|137/0|137/0|0/0|
|M|`F/library/TrashWall.tsx`|0/0|65/0|65/0|0/0|
|M|`F/library/UpgradeLibraries.tsx`|0/0|137/0|137/0|0/0|
|M|`F/library/WaitingLibraries.test.tsx`|0/0|0/95|0/0|95/0|
|M|`F/library/WaitingLibraries.tsx`|0/0|180/0|180/0|0/0|
|M|`F/library/deletePreview.styles.test.ts`|0/0|0/52|0/0|52/0|
|M|`F/library/fileDrag.test.tsx`|0/0|0/103|0/0|103/0|
|M|`F/library/fileDrag.ts`|0/0|141/0|141/0|0/0|
|M|`F/library/importBarTypes.ts`|71/0|82/0|15/4|0/0|
|M|`F/library/importNotice.test.ts`|0/40|0/130|0/0|93/3|
|M|`F/library/importReceipts.test.ts`|0/235|0/268|0/0|34/1|
|M|`F/library/importReceipts.ts`|254/0|346/0|133/41|0/0|
|M|`F/library/library-path.ts`|23/0|37/0|14/0|0/0|
|M|`F/library/savePrefill.test.ts`|0/126|0/142|0/0|16/0|
|M|`F/library/savePrefill.ts`|79/0|83/0|6/2|0/0|
|M|`F/library/trashScope.ts`|0/0|6/0|6/0|0/0|
|M|`F/library/undoRemoval.ts`|26/0|26/0|1/1|0/0|
|M|`F/library/useImportNotices.ts`|203/0|215/0|40/28|0/0|
|M|`F/library/useImportReceipts.ts`|136/0|190/0|111/57|0/0|
|M|`F/library/useImportRecovery.test.tsx`|0/88|0/88|0/0|2/2|
|M|`F/library/useImportRecovery.ts`|58/0|62/0|5/1|0/0|
|M|`F/library/useImportUndo.test.tsx`|0/0|0/84|0/0|84/0|
|M|`F/library/useImportUndo.ts`|0/0|100/0|100/0|0/0|
|M|`F/library/useNewLibraryLocation.ts`|0/0|38/0|38/0|0/0|
|M|`F/settings/SettingsDiagPage.tsx`|83/0|150/0|73/6|0/0|
|M|`F/settings/SettingsPanel.diagnostics.test.tsx`|0/134|0/155|0/0|28/7|
|M|`F/settings/SettingsSafetyPage.tsx`|74/0|74/0|2/2|0/0|
|M|`F/settings/useSettingsLens.test.tsx`|0/0|0/91|0/0|91/0|
|M|`F/settings/useSettingsLens.ts`|0/0|60/0|60/0|0/0|
|M|`F/shell/RecoveryPage.tsx`|0/0|67/0|67/0|0/0|
|M|`F/shell/safeIntent.ts`|0/0|7/0|7/0|0/0|
|M|`F/shell/safeLens.test.ts`|0/90|0/96|0/0|6/0|
|M|`F/shell/safeLens.ts`|79/0|81/0|4/2|0/0|
|M|`F/shell/useSafeMode.intent.test.tsx`|0/0|0/55|0/0|55/0|
|M|`F/shell/useSafeMode.ts`|64/0|72/0|33/25|0/0|
|M|`F/shell/useShellSettings.density.test.ts`|0/80|0/80|0/0|2/2|
|M|`F/shell/useShellSettings.test.ts`|0/65|0/89|0/0|27/3|
|M|`F/shell/useShellSettings.ts`|270/0|273/0|6/3|0/0|
|M|`F/state/settings.ts`|113/0|139/0|44/18|0/0|
|M|`F/ui/ImportButton.tsx`|96/0|96/0|3/3|0/0|
|M|`F/ui/Recovery.tsx`|0/0|61/0|61/0|0/0|
|M|`F/ui/recoveryText.ts`|0/0|9/0|9/0|0/0|
|M|`F/wall/FrozenDelete.tsx`|166/0|165/0|35/36|0/0|
|M|`F/wall/removal.test.tsx`|0/0|0/236|0/0|236/0|
|M|`F/wall/removal.ts`|0/0|63/0|63/0|0/0|
|M|`F/wall/useWallActions.trash.test.tsx`|0/145|0/145|0/0|2/2|

</details>

<details>
<summary>X1　关联导入与移动（52）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|X1|`C/capture_move/barrier.rs`|131/55|131/61|0/0|15/9|
|X1|`C/capture_move/forward.rs`|198/0|204/0|10/4|0/0|
|X1|`C/capture_move/journal.rs`|164/0|145/0|2/21|0/0|
|X1|`C/capture_move/mod.rs`|400/0|428/0|36/8|0/0|
|X1|`C/capture_move/prepare.rs`|116/0|117/0|3/2|0/0|
|X1|`C/library/capture_move/local.rs`|132/0|132/0|1/1|0/0|
|X1|`C/library/capture_move/mod.rs`|381/0|335/0|2/48|0/0|
|X1|`C/library/capture_move/source.rs`|244/0|224/0|20/40|0/0|
|X1|`C/library/capture_move/target.rs`|366/0|439/0|117/44|0/0|
|X1|`C/library/eagle.rs`|468/0|473/0|5/0|0/0|
|X1|`C/library/eagle/commit.rs`|233/0|246/0|41/28|0/0|
|X1|`C/library/eagle/smart_folders.rs`|0/0|128/0|128/0|0/0|
|X1|`C/library/eagle/smart_folders/rules.rs`|0/0|446/29|446/0|29/0|
|X1|`C/library/eagle/smart_folders/storage.rs`|0/0|244/0|244/0|0/0|
|X1|`C/library/eagle_discovery.rs`|309/0|353/12|75/31|12/0|
|X1|`C/library/eagle_tags.rs`|445/0|445/0|26/26|0/0|
|X1|`C/library/eagle_tags/artist.rs`|0/0|173/0|173/0|0/0|
|X1|`C/library/eagle_tags/vocabulary.rs`|242/0|248/0|8/2|0/0|
|X1|`C/library/subscription_import.rs`|103/0|159/41|67/11|41/0|
|X1|`C/library/subscription_import/upgrade.rs`|0/0|170/0|170/0|0/0|
|X1|`C/library/subscription_import/work_tags.rs`|0/0|207/0|207/0|0/0|
|X1|`C/library/subscription_move.rs`|414/0|427/37|138/125|37/0|
|X1|`C/subscription/relocate.rs`|460/2|474/2|27/13|0/0|
|X1|`C/subscription/relocate/movable.rs`|140/0|155/0|26/11|0/0|
|X1|`C/subscription/relocate/tests.rs`|0/110|0/111|0/0|2/1|
|X1|`F/App.eagle-smart-folders.test.tsx`|0/0|0/205|0/0|205/0|
|X1|`F/library/EagleSmartFolderReport.test.tsx`|0/0|0/214|0/0|214/0|
|X1|`F/library/EagleSmartFolderReport.tsx`|0/0|214/0|214/0|0/0|
|X1|`F/library/EagleTagStep.test.tsx`|0/163|0/336|0/0|181/8|
|X1|`F/library/EagleTagStep.tsx`|204/0|227/0|55/32|0/0|
|X1|`F/library/eagleRuleText.test.ts`|0/0|0/62|0/0|62/0|
|X1|`F/library/eagleRuleText.ts`|0/0|118/0|118/0|0/0|
|X1|`F/library/useEagleReconversion.ts`|0/0|18/0|18/0|0/0|
|X1|`F/state/eagleSmartFolders.test.ts`|0/0|0/14|0/0|14/0|
|X1|`F/state/eagleSmartFolders.ts`|0/0|67/0|67/0|0/0|
|X1|`S/desktop/collect_commands.rs`|300/23|278/23|8/30|0/0|
|X1|`S/desktop/move_commands.rs`|189/0|199/0|27/17|0/0|
|X1|`S/desktop/move_commands/tests.rs`|0/0|0/265|0/0|265/0|
|X1|`S/subscription/relocate.rs`|138/0|137/0|12/13|0/0|
|X1|`T/capture_move/cross.rs`|0/286|0/427|0/0|147/6|
|X1|`T/capture_move/local.rs`|0/217|0/219|0/0|13/11|
|X1|`T/eagle_deleted_content.rs`|0/551|0/556|0/0|5/0|
|X1|`T/eagle_import_retry.rs`|0/292|0/327|0/0|35/0|
|X1|`T/eagle_reimport.rs`|0/953|0/991|0/0|38/0|
|X1|`T/eagle_reimport/path_search.rs`|0/231|0/232|0/0|1/0|
|X1|`T/eagle_smart_folders.rs`|0/0|0/462|0/0|462/0|
|X1|`T/eagle_smart_folders/reimport.rs`|0/0|0/201|0/0|201/0|
|X1|`T/eagle_source_names.rs`|0/526|0/532|0/0|11/5|
|X1|`T/eagle_source_names/artist.rs`|0/0|0/206|0/0|206/0|
|X1|`T/eagle_tag_collisions.rs`|0/140|0/141|0/0|1/0|
|X1|`T/eagle_tag_mapping.rs`|0/338|0/369|0/0|31/0|
|X1|`T/subscription/relocate.rs`|0/335|0/399|0/0|66/2|

</details>

<details>
<summary>X2　跨域实现和测试（97）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|X2|`C/error_projection/convert.rs`|335/11|384/11|59/10|0/0|
|X2|`C/error_projection/family.rs`|180/0|0/0|0/180|0/0|
|X2|`C/error_projection/kind.rs`|460/0|484/0|29/5|0/0|
|X2|`C/error_projection/mod.rs`|20/2|18/2|0/2|0/0|
|X2|`C/error_projection/tests.rs`|0/169|0/170|0/0|13/12|
|X2|`C/fidelity/budget.rs`|180/72|252/168|79/7|97/1|
|X2|`C/fidelity/render/decode.rs`|405/0|408/0|8/5|0/0|
|X2|`C/fidelity/render/mod.rs`|493/4|528/4|49/14|0/0|
|X2|`C/fidelity/render/sample.rs`|0/0|105/3|105/0|3/0|
|X2|`C/fidelity/render/sample_tests.rs`|0/0|0/174|0/0|174/0|
|X2|`C/fidelity/render/stripes.rs`|334/0|419/0|101/16|0/0|
|X2|`C/lib.rs`|57/0|62/0|9/4|0/0|
|X2|`C/library/edit.rs`|326/0|581/235|269/14|235/0|
|X2|`C/library/error.rs`|281/0|303/0|35/13|0/0|
|X2|`C/library/events.rs`|186/107|186/115|0/0|15/7|
|X2|`C/library/image_api.rs`|171/0|275/0|104/0|0/0|
|X2|`C/library/mod.rs`|505/2|471/2|58/92|0/0|
|X2|`C/library/palette/mod.rs`|0/0|190/2|190/0|2/0|
|X2|`C/library/types.rs`|383/0|391/0|8/0|0/0|
|X2|`C/reference_groups/captures.rs`|462/0|446/0|6/22|0/0|
|X2|`C/reference_groups/trash.rs`|134/0|180/0|63/17|0/0|
|X2|`C/session.rs`|420/0|430/0|14/4|0/0|
|X2|`C/session/colors.rs`|0/0|199/0|199/0|0/0|
|X2|`C/shortcuts.rs`|396/0|437/0|66/25|0/0|
|X2|`C/shortcuts/game.rs`|0/0|37/0|37/0|0/0|
|X2|`C/tag_catalog/portable.rs`|174/0|194/0|33/13|0/0|
|X2|`C/workspace/gate.rs`|271/41|322/113|67/16|72/0|
|X2|`C/workspace/image_access.rs`|112/0|148/0|36/0|0/0|
|X2|`C/workspace/image_read.rs`|174/0|353/0|190/11|0/0|
|X2|`C/workspace/source.rs`|162/0|243/110|112/31|110/0|
|X2|`F/App.tsx`|428/0|499/0|237/166|0/0|
|X2|`F/desktop/CaptureRecovery.tsx`|0/0|37/0|37/0|0/0|
|X2|`F/desktop/windowRecovery.test.tsx`|0/0|0/214|0/0|214/0|
|X2|`F/ipc.ts`|252/0|291/0|40/1|0/0|
|X2|`F/ipc/colors.test.ts`|0/0|0/84|0/0|84/0|
|X2|`F/ipc/colors.ts`|0/0|69/0|69/0|0/0|
|X2|`F/ipc/commandError.test.ts`|0/218|0/376|0/0|169/11|
|X2|`F/ipc/commandError.ts`|212/0|511/0|340/41|0/0|
|X2|`F/ipc/invoke.ts`|11/0|39/0|28/0|0/0|
|X2|`F/ipc/shell.ts`|303/0|313/0|30/20|0/0|
|X2|`F/ipc/stateEvents.test.ts`|0/177|0/349|0/0|229/57|
|X2|`F/ipc/stateEvents.ts`|191/0|212/0|107/86|0/0|
|X2|`F/ipc/workspace.ts`|335/0|378/0|48/5|0/0|
|X2|`F/library/LegacyNameMigrationPanel.test.tsx`|0/418|0/451|0/0|55/22|
|X2|`F/library/LegacyNameMigrationPanel.tsx`|383/0|458/0|223/148|0/0|
|X2|`F/library/LegacyNameNotice.test.tsx`|0/0|0/31|0/0|31/0|
|X2|`F/library/LegacyNameNotice.tsx`|76/0|76/0|6/6|0/0|
|X2|`F/library/imagePalette.test.ts`|0/0|0/291|0/0|291/0|
|X2|`F/library/imagePalette.ts`|0/0|215/0|215/0|0/0|
|X2|`F/settings/SettingsKeysPage.tsx`|155/0|160/0|6/1|0/0|
|X2|`F/settings/SettingsLoading.test.tsx`|0/0|0/52|0/0|52/0|
|X2|`F/settings/SettingsLoading.tsx`|0/0|30/0|30/0|0/0|
|X2|`F/settings/SettingsPanel.fixtures.ts`|0/29|0/29|0/0|1/1|
|X2|`F/settings/SettingsPanel.general.test.tsx`|0/288|0/289|0/0|3/2|
|X2|`F/settings/SettingsPanel.tabs.test.tsx`|0/89|0/102|0/0|14/1|
|X2|`F/settings/SettingsPanel.test.tsx`|0/403|0/561|0/0|214/56|
|X2|`F/settings/SettingsPanel.tsx`|331/0|378/0|236/189|0/0|
|X2|`F/shell/EmptyWorkspace.tsx`|120/0|146/0|86/60|0/0|
|X2|`F/shell/MainSettingsDialog.tsx`|0/0|75/0|75/0|0/0|
|X2|`F/startupGate.test.ts`|0/116|0/129|0/0|13/0|
|X2|`F/startupGate.ts`|94/0|100/0|6/0|0/0|
|X2|`F/startupTiming.ts`|26/0|31/0|6/1|0/0|
|X2|`F/state/library.ts`|121/0|198/0|78/1|0/0|
|X2|`F/test/backend.ts`|0/261|0/268|0/0|8/1|
|X2|`F/test/fileDrop.ts`|0/0|0/13|0/0|13/0|
|X2|`F/test/settingsPanel.ts`|0/0|0/4|0/0|4/0|
|X2|`F/workspace/LibraryWorkspace.scope.test.ts`|0/14|0/124|0/0|112/2|
|X2|`F/workspace/LibraryWorkspace.tsx`|486/0|653/0|411/244|0/0|
|X2|`F/workspace/useLibraryEvents.test.tsx`|0/0|0/79|0/0|79/0|
|X2|`F/workspace/useLibraryEvents.ts`|72/0|84/0|59/47|0/0|
|X2|`S/blocking.rs`|21/106|19/47|1/3|0/59|
|X2|`S/command_error.rs`|330/168|175/148|115/260|128/158|
|X2|`S/command_registry.rs`|263/0|296/0|35/2|0/0|
|X2|`S/commands.rs`|205/34|200/34|2/7|0/0|
|X2|`S/desktop/clipboard.rs`|235/46|308/156|103/30|110/0|
|X2|`S/desktop/win32/mod.rs`|328/2|377/10|51/2|8/0|
|X2|`S/lib.rs`|175/0|226/0|79/28|0/0|
|X2|`S/library.rs`|332/41|371/45|54/15|6/2|
|X2|`S/library/access.rs`|284/0|361/0|100/23|0/0|
|X2|`S/library/colors.rs`|0/0|116/2|116/0|2/0|
|X2|`S/library/colors/tests.rs`|0/0|0/149|0/0|149/0|
|X2|`S/library/forward.rs`|73/0|74/0|1/0|0/0|
|X2|`S/library/organize_commands.rs`|271/267|317/2|51/5|1/266|
|X2|`S/library/organize_commands/tests.rs`|0/0|0/328|0/0|328/0|
|X2|`S/library/tests.rs`|0/547|0/917|0/0|416/46|
|X2|`S/library/verbs.rs`|202/314|215/167|14/1|132/279|
|X2|`S/library/workspace.rs`|530/6|589/6|60/1|0/0|
|X2|`S/shell.rs`|342/0|451/11|132/23|11/0|
|X2|`S/shell/windows_autostart.rs`|101/223|155/133|104/50|75/165|
|X2|`S/window_events.rs`|192/159|217/187|35/10|28/0|
|X2|`T/adult_mark.rs`|0/113|0/108|0/0|1/6|
|X2|`T/global_shortcuts.rs`|0/301|0/485|0/0|184/0|
|X2|`T/image_commands.rs`|0/184|0/258|0/0|74/0|
|X2|`T/integration.rs`|0/246|0/274|0/0|28/0|
|X2|`T/legacy_name_migration.rs`|0/589|0/511|0/0|3/81|
|X2|`T/legacy_name_migration/large_batch.rs`|0/0|0/83|0/0|83/0|
|X2|`T/workspace_gate.rs`|0/151|0/178|0/0|27/0|

</details>

<details>
<summary>X3　本地化资源（20）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|X3|`F/i18n/locales/en/backup.ts`|162/0|196/0|55/21|0/0|
|X3|`F/i18n/locales/en/errors/backup.ts`|52/0|54/0|11/9|0/0|
|X3|`F/i18n/locales/en/errors/domain.ts`|135/0|135/0|23/23|0/0|
|X3|`F/i18n/locales/en/errors/library.ts`|45/0|68/0|30/7|0/0|
|X3|`F/i18n/locales/en/errors/reasons.ts`|82/0|82/0|4/4|0/0|
|X3|`F/i18n/locales/en/errors/shell.ts`|90/0|84/0|19/25|0/0|
|X3|`F/i18n/locales/en/importing.ts`|181/0|203/0|30/8|0/0|
|X3|`F/i18n/locales/en/library.ts`|135/0|343/0|219/11|0/0|
|X3|`F/i18n/locales/en/settings.ts`|153/0|163/0|11/1|0/0|
|X3|`F/i18n/locales/en/shell.ts`|63/0|64/0|1/0|0/0|
|X3|`F/i18n/locales/zh-CN/backup.ts`|161/0|194/0|57/24|0/0|
|X3|`F/i18n/locales/zh-CN/errors/backup.ts`|45/0|48/0|10/7|0/0|
|X3|`F/i18n/locales/zh-CN/errors/domain.ts`|131/0|130/0|28/29|0/0|
|X3|`F/i18n/locales/zh-CN/errors/library.ts`|45/0|67/0|30/8|0/0|
|X3|`F/i18n/locales/zh-CN/errors/reasons.ts`|83/0|83/0|4/4|0/0|
|X3|`F/i18n/locales/zh-CN/errors/shell.ts`|85/0|81/0|19/23|0/0|
|X3|`F/i18n/locales/zh-CN/importing.ts`|175/0|196/0|29/8|0/0|
|X3|`F/i18n/locales/zh-CN/library.ts`|128/0|339/0|224/13|0/0|
|X3|`F/i18n/locales/zh-CN/settings.ts`|152/0|162/0|11/1|0/0|
|X3|`F/i18n/locales/zh-CN/shell.ts`|61/0|62/0|1/0|0/0|

</details>

<details>
<summary>X4　绑定与命令（31）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|X4|`F/bindings/ApplicationSettingsPreview.ts`|3/0|3/0|1/1|0/0|
|X4|`F/bindings/BackupStatus.ts`|26/0|31/0|6/1|0/0|
|X4|`F/bindings/CommandError.ts`|13/0|13/0|2/2|0/0|
|X4|`F/bindings/EagleSmartFolderReport.ts`|0/0|4/0|4/0|0/0|
|X4|`F/bindings/EagleSmartFolderRuleIssue.ts`|0/0|13/0|13/0|0/0|
|X4|`F/bindings/EagleSmartFolderRuleLoss.ts`|0/0|3/0|3/0|0/0|
|X4|`F/bindings/EagleSmartFolderRuleReason.ts`|0/0|3/0|3/0|0/0|
|X4|`F/bindings/ExtractedSettings.ts`|6/0|0/0|0/6|0/0|
|X4|`F/bindings/FrozenDeleteLibrary.ts`|5/0|5/0|1/1|0/0|
|X4|`F/bindings/ImportOptions.ts`|7/0|7/0|1/1|0/0|
|X4|`F/bindings/ImportUndoResult.ts`|0/0|7/0|7/0|0/0|
|X4|`F/bindings/PaletteCoverage.ts`|0/0|14/0|14/0|0/0|
|X4|`F/bindings/PaletteFillState.ts`|0/0|3/0|3/0|0/0|
|X4|`F/bindings/PaletteFillStatus.ts`|0/0|13/0|13/0|0/0|
|X4|`F/bindings/RecoveryReport.ts`|18/0|18/0|1/1|0/0|
|X4|`F/bindings/RestoreReport.ts`|9/0|14/0|7/2|0/0|
|X4|`F/bindings/RestoredCopies.ts`|15/0|20/0|6/1|0/0|
|X4|`F/bindings/SettingsSource.ts`|0/0|6/0|6/0|0/0|
|X4|`F/bindings/SharePackagePreview.ts`|10/0|15/0|7/2|0/0|
|X4|`F/bindings/SnapshotList.ts`|0/0|12/0|12/0|0/0|
|X4|`F/bindings/UnreadableSnapshot.ts`|0/0|16/0|16/0|0/0|
|X4|`F/bindings/UnregisteredLibrary.ts`|0/0|11/0|11/0|0/0|
|X4|`F/bindings/UnregisteredRestore.ts`|0/0|7/0|7/0|0/0|
|X4|`F/bindings/commands/backup.ts`|57/0|59/0|8/6|0/0|
|X4|`F/bindings/commands/diagnostics.ts`|20/0|22/0|3/1|0/0|
|X4|`F/bindings/commands/errorMetadata.ts`|392/0|0/0|0/392|0/0|
|X4|`F/bindings/commands/imports.ts`|47/0|52/0|5/0|0/0|
|X4|`F/bindings/commands/maintenance.ts`|0/0|21/0|21/0|0/0|
|X4|`F/bindings/commands/organize.ts`|39/0|41/0|2/0|0/0|
|X4|`F/bindings/commands/settingsBackup.ts`|19/0|20/0|3/2|0/0|
|X4|`F/bindings/commands/sharePackage.ts`|29/0|29/0|1/1|0/0|

</details>

<details>
<summary>X5　变更行反查命中，非本域主责（143）</summary>

|组|路径|旧产/测|现产/测|产+/−|测+/−|
|---|---|---:|---:|---:|---:|
|X5|`C/desktop/capture.rs`|321/0|337/61|30/14|61/0|
|X5|`C/desktop/menu.rs`|163/18|166/58|4/1|42/2|
|X5|`C/desktop/veil.rs`|82/0|78/0|5/9|0/0|
|X5|`C/search.rs`|427/2|380/2|74/121|0/0|
|X5|`C/subscription/image_artist.rs`|0/0|167/2|167/0|2/0|
|X5|`C/subscription/image_artist/tests.rs`|0/0|0/474|0/0|474/0|
|X5|`C/workspace/browse/colors.rs`|0/0|315/0|315/0|0/0|
|X5|`C/workspace/browse/common_tags/tests.rs`|0/0|0/430|0/0|430/0|
|X5|`C/workspace/selection_overview.rs`|0/0|212/0|212/0|0/0|
|X5|`C/workspace/smart_folders.rs`|0/0|378/4|378/0|4/0|
|X5|`C/workspace/smart_folders/tests.rs`|0/0|0/889|0/0|889/0|
|X5|`F/App.artist-jump.test.tsx`|0/0|0/384|0/0|384/0|
|X5|`F/App.error-boundary.test.tsx`|0/0|0/383|0/0|383/0|
|X5|`F/App.fixtures.tsx`|0/449|0/493|0/0|66/22|
|X5|`F/App.folder-directory.fixtures.ts`|0/0|0/120|0/0|120/0|
|X5|`F/App.folder-directory.race.test.tsx`|0/0|0/257|0/0|257/0|
|X5|`F/App.folder-directory.residue.test.tsx`|0/0|0/125|0/0|125/0|
|X5|`F/App.folder-directory.return.test.tsx`|0/0|0/449|0/0|449/0|
|X5|`F/App.inspector.fixtures.tsx`|0/191|0/203|0/0|13/1|
|X5|`F/App.smart-folders-new.test.tsx`|0/0|0/568|0/0|568/0|
|X5|`F/App.smart-folders.test.tsx`|0/0|0/305|0/0|305/0|
|X5|`F/App.subscriptions.test.tsx`|0/192|0/341|0/0|151/2|
|X5|`F/App.tagging-unfinished.test.tsx`|0/118|0/169|0/0|56/5|
|X5|`F/App.workspace-bootstrap.test.tsx`|0/73|0/75|0/0|3/1|
|X5|`F/App.workspace-revision-race.test.tsx`|0/149|0/152|0/0|3/0|
|X5|`F/App.workspace-viewer-revision.test.tsx`|0/454|0/457|0/0|6/3|
|X5|`F/Update.test.tsx`|0/154|0/266|0/0|113/1|
|X5|`F/desktop/CaptureHistoryPanel.collect.test.tsx`|0/307|0/666|0/0|371/12|
|X5|`F/desktop/DeskGroupsPanel.test.tsx`|0/336|0/376|0/0|326/286|
|X5|`F/desktop/desktopMirrors.ts`|36/0|53/0|22/5|0/0|
|X5|`F/desktop/useCaptureCollect.tsx`|190/0|311/0|175/54|0/0|
|X5|`F/ipc/handwrittenMirror.guard.test.ts`|0/199|0/255|0/0|114/58|
|X5|`F/ipc/smartFolders.ts`|0/0|55/0|55/0|0/0|
|X5|`F/ipc/useArtistDirectory.test.ts`|0/276|0/326|0/0|51/1|
|X5|`F/ipc/usePendingRequest.ts`|0/0|54/0|54/0|0/0|
|X5|`F/keymap/KeymapRegistry.test.ts`|0/256|0/307|0/0|54/3|
|X5|`F/library/FolderDirectory.tsx`|0/0|100/0|100/0|0/0|
|X5|`F/library/ImageFacts.tsx`|0/0|107/0|107/0|0/0|
|X5|`F/library/ImageSetTags.tsx`|0/0|65/0|65/0|0/0|
|X5|`F/library/SelectionBar.tsx`|269/0|333/0|94/30|0/0|
|X5|`F/library/SelectionPanel.note-races.test.tsx`|0/0|0/228|0/0|228/0|
|X5|`F/library/SelectionPanel.tsx`|471/0|249/0|120/342|0/0|
|X5|`F/library/SharedDetails.test.tsx`|0/0|0/26|0/0|26/0|
|X5|`F/library/SharedDetails.tsx`|0/0|141/0|141/0|0/0|
|X5|`F/library/SharedTagGroupsSettings.tsx`|64/0|16/0|8/56|0/0|
|X5|`F/library/SidebarMenus.fixtures.tsx`|0/122|0/129|0/0|19/12|
|X5|`F/library/SmartFolderDialog.tsx`|0/0|453/0|453/0|0/0|
|X5|`F/library/TagGroupsPane.pick.test.tsx`|0/56|0/206|0/0|153/3|
|X5|`F/library/TagIdentityPanel.tsx`|261/0|267/0|97/91|0/0|
|X5|`F/library/TagNamePanel.tsx`|472/0|487/0|117/102|0/0|
|X5|`F/library/WorkspacePane.fixtures.tsx`|0/74|0/75|0/0|2/1|
|X5|`F/library/WorkspacePane.frozen-drop.test.tsx`|0/0|0/138|0/0|138/0|
|X5|`F/library/WorkspacePane.test.tsx`|0/331|0/455|0/0|136/12|
|X5|`F/library/WorkspacePane.tsx`|381/0|321/0|105/165|0/0|
|X5|`F/library/inspectorNoteDrafts.ts`|0/0|110/0|110/0|0/0|
|X5|`F/library/smartFolderTree.tsx`|0/0|397/0|397/0|0/0|
|X5|`F/library/tagCatalogMirrors.test.ts`|0/258|0/301|0/0|44/1|
|X5|`F/library/useLensAction.ts`|0/0|45/0|45/0|0/0|
|X5|`F/pixiv/PixivSubscribe.artistsLoginExpired.test.tsx`|0/170|0/315|0/0|146/1|
|X5|`F/pixiv/PixivSubscribe.artistsPreviews.test.tsx`|0/0|0/38|0/0|38/0|
|X5|`F/search/SharedPersonalApproxSettings.tsx`|181/0|161/0|14/34|0/0|
|X5|`F/shell/Rail.test.tsx`|0/156|0/186|0/0|47/17|
|X5|`F/shell/useCaptureRequest.test.tsx`|0/0|0/100|0/0|100/0|
|X5|`F/shell/useCaptureRequest.ts`|44/0|24/0|3/23|0/0|
|X5|`F/state/artistDirectory.ts`|206/0|207/0|14/13|0/0|
|X5|`F/state/smartFolders.ts`|0/0|110/0|110/0|0/0|
|X5|`F/state/tagCatalog.ts`|186/0|179/0|19/26|0/0|
|X5|`F/state/tagging.ts`|58/0|79/0|28/7|0/0|
|X5|`F/subscriptions/ArtistSubscribe.test.tsx`|0/313|0/393|0/0|97/17|
|X5|`F/subscriptions/PixivSource.tsx`|0/0|240/0|240/0|0/0|
|X5|`F/subscriptions/artistJump.tsx`|0/0|225/0|225/0|0/0|
|X5|`F/ui/ErrorBoundary.test.tsx`|0/0|0/389|0/0|389/0|
|X5|`F/ui/ErrorBoundary.tsx`|0/0|86/0|86/0|0/0|
|X5|`F/ui/PathText.test.tsx`|0/0|0/28|0/0|28/0|
|X5|`F/ui/RetryNotice.test.tsx`|0/0|0/55|0/0|55/0|
|X5|`F/ui/Toast.tsx`|266/0|313/0|124/77|0/0|
|X5|`F/ui/popupWizard.guard.test.ts`|0/0|0/409|0/0|409/0|
|X5|`F/ui/wizardParts.styles.test.ts`|0/0|0/168|0/0|168/0|
|X5|`F/viewer/ViewerRecovery.test.tsx`|0/0|0/117|0/0|117/0|
|X5|`F/wall/Wall.marks.test.tsx`|0/0|0/132|0/0|132/0|
|X5|`F/wall/Wall.paging.test.tsx`|0/291|0/352|0/0|67/6|
|X5|`F/wall/Wall.seal-fx.test.tsx`|0/274|0/330|0/0|64/8|
|X5|`F/wall/Wall.tsx`|522/0|565/0|177/134|0/0|
|X5|`F/wall/Wall.workspace-anchor.test.tsx`|0/70|0/337|0/0|268/1|
|X5|`F/wall/mountedCardNode.test.ts`|0/170|0/0|0/0|0/170|
|X5|`F/wall/mountedCardNode.ts`|178/0|0/0|0/178|0/0|
|X5|`F/wall/useSealRelease.ts`|214/0|138/0|56/132|0/0|
|X5|`F/wall/useTrayGhosts.ts`|146/0|103/0|74/117|0/0|
|X5|`F/wall/useWallActions.test.tsx`|0/262|0/300|0/0|44/6|
|X5|`F/wall/useWallPages.ts`|291/0|348/0|173/116|0/0|
|X5|`F/wall/wallCardAdapter.test.ts`|0/0|0/91|0/0|91/0|
|X5|`F/wall/wallCardAdapter.ts`|0/0|128/0|128/0|0/0|
|X5|`F/workspace/SearchLead.test.tsx`|0/0|0/157|0/0|157/0|
|X5|`F/workspace/SearchLead.tsx`|0/0|310/0|310/0|0/0|
|X5|`F/workspace/WorkspaceInspector.tsx`|153/0|215/0|166/104|0/0|
|X5|`F/workspace/WorkspaceSidebar.tsx`|119/0|101/0|50/68|0/0|
|X5|`F/workspace/useBrowseResults.test.tsx`|0/0|0/114|0/0|114/0|
|X5|`F/workspace/useFolderJump.ts`|0/0|347/0|347/0|0/0|
|X5|`F/workspace/useReferenceRequest.test.tsx`|0/0|0/172|0/0|172/0|
|X5|`F/workspace/useReferenceRequest.ts`|46/0|83/0|55/18|0/0|
|X5|`F/workspace/useWorkspaceInspector.test.ts`|0/189|0/248|0/0|63/4|
|X5|`F/workspace/useWorkspaceScope.ts`|0/0|81/0|81/0|0/0|
|X5|`F/workspace/wallFloatBar.ts`|95/0|88/0|48/55|0/0|
|X5|`S/desktop/capture/finish.rs`|218/60|226/88|37/29|28/0|
|X5|`S/desktop/capture/mod.rs`|444/0|493/0|98/49|0/0|
|X5|`S/desktop/capture/session.rs`|210/2|350/50|150/10|48/0|
|X5|`S/desktop/exit.rs`|9/0|40/0|35/4|0/0|
|X5|`S/desktop/menu.rs`|277/59|362/88|109/24|32/3|
|X5|`S/desktop/mod.rs`|376/0|400/0|28/4|0/0|
|X5|`S/desktop/pins/menu_actions.rs`|217/0|270/86|88/35|86/0|
|X5|`S/desktop/pins/native/courier.rs`|173/24|239/102|134/68|94/16|
|X5|`S/desktop/pins/native/diagnostics.rs`|163/31|99/28|40/104|9/12|
|X5|`S/desktop/pins/native/host.rs`|184/2|277/2|121/28|0/0|
|X5|`S/desktop/pins/native/mod.rs`|156/0|409/56|270/17|56/0|
|X5|`S/desktop/pins/native/render.rs`|443/59|561/127|173/55|69/1|
|X5|`S/desktop/pins/opening.rs`|193/0|253/25|76/16|25/0|
|X5|`S/library/smart_folders.rs`|0/0|192/0|192/0|0/0|
|X5|`S/library/source_actions.rs`|170/277|235/360|74/9|83/0|
|X5|`S/shell/game_watch.rs`|0/0|108/2|108/0|2/0|
|X5|`S/shell/game_watch/tests.rs`|0/0|0/175|0/0|175/0|
|X5|`S/shell/game_watch/tests/delivery.rs`|0/0|0/429|0/0|429/0|
|X5|`S/subscription/browse.rs`|313/0|376/61|117/54|61/0|
|X5|`S/subscription/command_event_tests.rs`|0/327|0/648|0/0|324/3|
|X5|`S/subscription/mod.rs`|494/12|558/6|115/52|0/5|
|X5|`S/tagging.rs`|318/19|376/293|121/61|274/2|
|X5|`S/ui_text.rs`|169/30|195/49|27/1|19/0|
|X5|`S/updater.rs`|247/2|285/2|48/10|0/0|
|X5|`S/updater/tests.rs`|0/271|0/410|0/0|154/15|
|X5|`T/palette_query.rs`|0/0|0/931|0/0|931/0|
|X5|`T/pixiv_tags.rs`|0/0|0/502|0/0|502/0|
|X5|`T/pixiv_tags/identity.rs`|0/0|0/206|0/0|206/0|
|X5|`T/reference_group_edge_layout.rs`|0/0|0/594|0/0|594/0|
|X5|`T/smart_folders.rs`|0/0|0/882|0/0|882/0|
|X5|`T/subscription/bookmarks.rs`|0/458|0/959|0/0|508/7|
|X5|`T/tagger_process.rs`|0/535|0/657|0/0|145/23|
|X5|`T/tagging/failures.rs`|0/196|0/343|0/0|152/5|
|X5|`T/workspace_folders/search_terms.rs`|0/0|0/70|0/0|70/0|
|X5|`T/workspace_image_sets.rs`|0/250|0/389|0/0|139/0|
|X5|`T/workspace_image_sets/aliases.rs`|0/0|0/317|0/0|317/0|
|X5|`T/workspace_image_sets/projection.rs`|0/0|0/186|0/0|186/0|
|X5|`T/workspace_paging/durable.rs`|0/405|0/700|0/0|295/0|
|X5|`T/workspace_selection_overview.rs`|0/0|0/271|0/0|271/0|
|X5|`T/workspace_tag_labels.rs`|0/130|0/237|0/0|107/0|

</details>
