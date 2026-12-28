# astra-palette-eval-1229-b45bd2bc ｜临时按颜色筛图

独立评估，2026-12-28 UTC。17:36:28 核时。仅云端 Yukk1No/kinshoko，原 work 干净，6c55a298，无本地 origin/main。ls-remote 与独立 clone 后 fetch main 一致，固定 cd56545a64506e8a0d66035246401f47e9446e27（#1541）。merge-base --is-ancestor 成功，#1538 落地 41a40afc7d9dd808114535515678c30e6657e065，第二父 8bf5ecfc14f694fa10ca3768af407b5407f4621b。proto/astra-palette-eval-1229 创建前两端查无同名。模型及推理档位未知。未在 Board 操作，未登记产品改动，未做 #1542。实验只交付本目录。

18:08 UTC 再取远端 main，已到 48b4ac36dcae361c90c71d71d8790c1907ab4ee6（#1543）。与固定基线相比仅变动 src-tauri/src/desktop/pins/native/ 下 5 个文件，core、前端与锁未变。全部复验仍固定 cd56545a，未合入后来的主线。

**可行的最小范围**是让已有工作区决定谁可见、谁是同一张图以及顺序。颜色模块只收经过授权的有序成员及已知色卡，产生可供复核的命中位置与缺席状态。不能从全库命中名单直接做页、计数或补图提示。按当前墙序的交集只是可验证的对照条件。按分排序、是否补算、最终缺席口径和图集单位均未决定。

## 静态证据

以下相对路径 C = crates/kinshoko-core/src，T = src-tauri/src，F = src。按 cross-entry-checklist 从调用和结果双向收敛到下列 16 组，静态查 16/16。按数据语义分组，非全应用控件覆盖率。没有执行桌面、快捷键、托盘、重试提示、真实订阅或 IPC。遵循 AGENTS、GLOSSARY 的浏览范围与安全模式范围，board 只读技能说明，按 codebase-design 的删除检验判断复用。相关 ADR 0005、0008、0009、0010、0014、0015、0022、0023、0026。

|组|文件、函数或调用行|结论与副作用|
|---|---|---|
|1 原色卡|C/library/mod.rs:131，palette/mod.rs:31–47,159–173（下文 palette 均在 library 下），palette/extract.rs:79,148,175,283,405|直接用 extract_palette，原图字节、长边 192、五主一缀、平底折算，有色与可查分开。Unsupported、TooLarge、Undecodable 保留原因。docs/discovery/roadmap.md:20 明确不解析 Eagle palettes。|
|2 颜色查询|C/library/palette/query.rs:75–138,150–220,223–302，codec.rs:18–21,64,81|直接用 new 排序近色去重、1–6 色、三档容差，要求不同槽，score 与 scan 共用 fit，逐图分配与批量动态规划独立。scan 是惰性命中行号和分数，未按分排序，无 ID、取消或权限。48 B 有版本和 CRC，44 B 热行不落盘，透明空卡不同于未算。|
|3 原色采样与缩放|C/fidelity/render/sample.rs:21–44,59,92，render/mod.rs:134,154,272,388,405|解码方向、首帧、线性空间、预算共用。均值与散点采色，超预算可分条时先缩，reserve_render(None) 无中断。不能用 Lanczos3 派生、p32、替身或显示器像素替代。|
|4 原图读取与缩略图|T/library/thumbnails.rs:44–99，C/session/image_read.rs:41,89，workspace/gate.rs:43,251,262，library/thumbnail/derivative.rs:12,38,49,55,93,108,164|thumb 数字档、full、fit 共用读前后授权和 SHA 复核。可借 read_image 与 read_source 的校验、输入预算，需适配私有读字节。grid 请求改变 GRID_TIER，派生路径可写缓存，不能当只读取色。|
|5 缩略图缓存|C/library/thumbnail.rs:3–10,24,32,251，thumbnail/fill.rs:18，thumbnail/media_cache_pack.rs:1–26,37，pack_reader.rs:42,232，verified_bytes.rs:25,29,88（后三者均在 thumbnail）|库内 cache/thumbs 按管线/档位，分段文件与索引、epoch 失效可借鉴。p32 写库表并后台补。二者都不满足本次设备独立只读约束。|
|6 设备索引|C/workspace.rs:176–193，workspace/wall_index.rs:8,134,238,276–307，workspace/browse/result.rs:344,363，matches.rs:266–300|workspace.sqlite 保存离线事实及可丢弃排序结果，后者有 proof、校验与 slot。只借后者失败当 miss 的方式，禁止整体删库、复用槽或把颜色写回库。C/search/cache.rs:44,63 是搜索修订缓存。|
|7 图库详情|F/library/SelectionPanel.tsx:209 → ImageLook.tsx:68–70,138–152,216–223 → stroke/ColorStroke.tsx:128–136；usePalette.ts:5–54，imagePalette.ts:9,26,186,206|单图地址含库、图、档位，96² Canvas RGB，最多五色，300 地址记忆，null 等待，失败空数组，下次重试，复制单色/全部写剪板。不能授权、推断空卡或冒充后端分数。|
|8 订阅详情|F/pixiv/PixivInspectorDetails.tsx:377，PixivPreview.tsx:27，F/library/usePalette.ts:11,37，stroke/scene.ts:43|作品当前页 preview，加载通知还触发重试，绘制重排。无库原件身份，不能删共享逻辑或拿预览补库。|
|9 色彩信息|C/library/image_api.rs:16,25,76，library/colour.rs:25,101,133，F/fidelity/FidelityGate.tsx:83，viewer/ViewerParts.tsx:410|色彩声明可能补记；显示转换、还原度门槛和图标均不产生搜索色卡，钉图按 ADR 0014 独立。|
|10 墙及预览|F/wall/Wall.tsx:230 → useWallPages.ts:154,260，F/state/library.ts:95，state/smartFolders.ts:74 → ipc/workspace.ts:80，T/command_registry.rs:111，library/workspace.rs:203，C/session/browse.rs:23,33,44,54–94|首屏/续页、目录预览、智能预览共用 packed 或 JSON。锁外物化和编码，复核后交付，首屏过期重试一次，续页拒绝。不可给这些调用者全局加色。|
|11 搜索与单库|F/state/search.ts:40，ipc/workspace.ts:137，T/library/workspace.rs:352，C/workspace/search_index.rs:44，library/mod.rs:439，types.rs:29,82,90,212，filter.rs:106,139,248，provider.rs:136,149,183|统一标签解析与本库 ID、SQL 及紧凑成员路径要保留。单库 keyset 没有跨库封印。只改 SQL 会漏快路，向 SearchInput 添颜色会进入保存语义。|
|12 智能范围与张数|F/workspace/SearchLead.tsx:97，state/smartFolders.ts:21–28，ipc/smartFolders.ts:12，T/library/smart_folders.rs:34,50，C/workspace/smart_folders.rs:102,125,160,338，browse/common_tags.rs:18,66|保存输入、实时范围链、相对日、额外条件共用解析。位置与范围分离。常见标签和目录张数不是临时命中数。|
|13 工作区合并|C/workspace/browse.rs:5–9,183,206,228–355,376，browse/result.rs:84,110,220,261，workspace/types.rs:15,51,104,147|全局紧凑顺序与普通合并两路。各来源先匹配，同 SHA 的最新加入时间与显示来源可不同。全局 Trash 按副本，不叠；单库 Trash 仍是另一种 scope。叠图格数与张数不同。|
|14 选取|F/workspace/frozenSelection.ts:80，wall/editFrozen.ts:50,54，T/library/workspace.rs:238–318，C/workspace/browse/matches.rs:82–131，result.rs:282,330，selection.rs:371|select_all 可作小规模真值，物化所有卡片代价高。selection_cards 有子页展开语义，chunk 要游标。全选、范围、撤销和批处理绑定冻结选择，不能用未附色的旧 query 再选全部。|
|15 安全模式|F/App.tsx:189，state/settings.ts:35–48，desktop/desktopMirrors.ts:32，ipc/tagsAndSearch.ts:125,130，T/library/search_commands.rs:43,51,86，C/safe_mode.rs:1–14,58，session/permit.rs:111–133,177–216，workspace/snapshot.rs:386，snapshot/delta.rs:73,93|设置与视角、范围、代次、跨库否决共同生效。布尔值相等不保证代次相等。单张另有 F/desktop/openInKinshoko.ts:11 → T/library/workspace.rs:526 → C/workspace/browse.rs:102；read_visible_image 在 workspace/image_read.rs:165，不可代替整墙授权。|
|16 重开与失效|C/library/mod.rs:237,264，device_libraries.rs:231,244，device_libraries/registration.rs:21,39,110，workspace/gate.rs:69,121,176，snapshot.rs:72,130,169,423|旧库只检查，等明确升级。路径、登记、文件戳、读句柄、内容与版本分层看待，戳用于重开句柄，不能推出所有下游快照已经失效。未碰同身份换盘。|

## 可复验入口与环境

在含上述基线的仓库根执行。脚本只向新建的临时归档副本放置示例与合成夹具。应使用独立 CARGO_TARGET_DIR 或不设置；复用已有的实验 target 时请用绝对路径，并在两次 Cargo 命令中保持一致。需要 Linux x86_64、Rust 1.100.1、Python 3、Bash、GNU sed、git、tar 及锁定依赖。保留输出目录供核对。

```bash
E=prototype/astra-palette-eval-1229-b45bd2bc
bash "$E/replay.sh"  # 打印 isolated run in ...，结果在该目录的 results/
# 将下一行的参数替换为上行打印的隔离目录
bash "$E/extra.sh" /path/to/isolated-run
# 独立的 rustc 路径，依赖仓库源文件，不需要编译整个 core
bash "$E/synthetic.sh"
# 只读取交付的 CSV，即时复核，无需 Rust
(cd "$E" && python3 audit.py loaded . quiet release)
```

- **协调者补充的背景**：3.91 ms 来自另一会话 P0-E3 硬件实验中 48 B 紧排合成数据的双色热查。它与本轮测量无关，不代表本轮匹配或全链路，本轮未复现。另见 [#1538](https://github.com/Yukk1No/kinshoko/pull/1538) 原文的 10 万行 9–18 ms（命中 2–8 万），样本规模也不同。
- 上轮计时二进制为直接 rustc 优化编译的 probe，SHA-256 `3ddd89312bcdc522b0c4dadbf470a9b74b724d0d054c0deb6d4137497e64db80`。上轮 Cargo --release 成功的是单元测试。上轮行为验证 flow 为直接 rustc 链接未优化的生产 core，SHA-256 `1b5c89945094cb361a3146bf85d6f065570393edcf8e79b6b492569e4d2a6eda`。以上仅记录本次机器产物指纹，不分发二进制或承诺跨环境二进制可重复。
- 当前 replay.sh 使用 `CARGO_PROFILE_RELEASE_LTO=false cargo build --locked --release -j4 -p kinshoko-core --example astra_scan --example astra_flow`。仅在临时副本 palette/mod.rs 末尾加入 fixture.rs 的合成构造器，调用生产类型与实现。这样可向私有槽写入夹具，无需为大表解码 20 万张图片。Cargo.lock SHA-256 为 `a512d815684b77338e44a8d2c6272abb3789ce8368e18ed085cc6169d4d1813d`。extra.sh 只向上述隔离目录添加额外示例。

## 测量口径
- AMD EPYC 9V74 80-Core Processor，Linux x86_64，cgroup cpu.max 400000/100000（4 核配额），memory.max 17179869184（16 GiB）。单线程 Instant 墙钟，纳秒原值，ms 最近秩 p50/p95 即 31 个正式值的第 16/30 个，另有前 5 次预热，固定次序。VmHWM 是整个扫描进程峰值，含合成、参考、字符串和分配器，非净索引成本。单份紧凑行 44 B，共 8,800,000 B，编码载荷 9,600,000 B，不含键与容器。
- **上轮直接编译路径 synthetic.sh**。上轮在脚本中替换 PNG 生成代码与 ID 生成，现将相同的合成构造独立放在 fixture.rs，两个入口共用 astra_scan.rs 和相同的槽位规则。直接包含基线 query.rs、codec.rs、oklab.rs、palette/mod.rs 类型及 separation、profiles.rs:8–22 两个真实转换函数。`rustc --edition=2024 -C opt-level=3 -C codegen-units=16 main.rs -o probe`，不启用测试桩。用 xorshift64 seed 0xb45bd2bc 生成 200000 张卡，每张取六组随机 RGB 的前五组，五个 Subject 等面积/比例 819，权重 200，序号整除 7 的末槽不可查。每张都 encode/decode 全等检查。每 5 张首像素红 (220,40,60)，每 10 张次像素蓝 (32,70,200)，每 101 张全透明，其余随机。无外图。查询 red 红 Medium，pair 红蓝 Medium，gray (128,128,128) Tight，wide 红蓝 Broad。五槽和高命中有意压测，不能外推画师图库。
- 每轮 scan 含全表命中 Vec 和分数位，filter 含清零 20 万 u32 与命中对预建可见位图的检查，collect 为逆序墙取回 (usize,u32)；total 是同一轮起讫，不能相加百分位。墙为 200999 到 0 剔除 3 的倍数，高于等于 200000 者没有卡，未知仅在此对照里跳过。stream 是另一次无 Vec 的计数与校验和，chunk 为另一次 1024 行分块含原子检查和命中 Vec。每次完整比较全表、分块和墙序向量（包括数量、ID、顺序、f32 位模式）与 score 逐图参考。stream 仅对数量。
- strings.csv 是另组红色查询，64 位十六进制字符串键（序号转十六进制左补零，模拟长度，非真实 SHA），map 重建墙 ID 到位置，scan_join 在 scan 命中时查表，collect 克隆字符串并按墙序返回，逐轮比完整参考。键生成、参考、查询构造、预热、打印、最终释放均不在查询段内。全实验不把 SQLite、读原图、补算、真实可见集合取得、跨库合并、叠图、授权、排序策略、IPC、打包或前端成本计入扫描。elapsed_ms 含准备、参考和所有循环。


## 本轮实际 Cargo release

直接在仓库根运行交付的 replay.sh，复用上一轮独立 target。rustc 1.100.1 (20ddd0171)、Cargo 1.100.1 (3acc79c0c)。只重编 core 和指定 example；release opt-level=3，将工作区的跨 crate thin LTO 设置覆盖为 false，未使用 target-cpu=native。构造器附在归档副本，评分、编码和解码全部由 kinshoko_core::library 导出类型执行。与 rustc 的三轮分列，各轮分别报告，不按最小值选样。

|查询|全表→可见|流式扫描|扫描收集全表命中|可见 ID 相交|按墙序收集|扫描＋相交＋收集|分块扫描|
|---|---:|---:|---:|---:|---:|---:|---:|
|red|84107→56034|29.9391/158.6697|27.6988/177.4302|0.3672/10.3300|0.5212/9.7978|28.9773/192.0020|30.9917/72.5731|
|pair|36079→23975|25.2774/40.0417|25.0399/57.2105|0.1998/5.3069|0.2303/9.9309|25.4179/76.9623|26.1435/54.9220|
|gray|1320→883|7.5330/17.0894|7.0220/10.8305|0.0718/0.2763|0.1071/0.1425|7.2984/11.0188|7.2477/9.1273|
|wide|60261→40116|35.6425/121.1289|39.6999/106.7184|0.2875/7.2824|0.4866/13.6437|40.5602/146.0401|34.5074/56.0214|

单位 ms，每格 p50/p95。合计仅为全表命中 Vec、相交和按序返回，流式与分块为独立扫描。字符串红色查询的建表 25.1707/41.6476，合并扫描与相交 60.3355/91.5580，按墙序克隆 7.8048/12.3226，合计 94.5964/140.4957。样本、分段和进程统计在 release/。单次进程依次测四组与字符串组，非五个独立进程。单色/双色输出内容与下文说明一致。

合成和色卡编解码 133.538 ms，紧凑化 125.024 ms，可见墙和掩码 3.286 ms。进程内 elapsed 20.268 s，Linux VmHWM 62544 KiB，末次 VmRSS 62544 KiB。见 release/scan.log 的逐图参考用时。比较向量在计时区外逐轮执行，全部断言通过。流式仅比数量，其余输出均核对数量、顺序、ID 和分数位。四轮样本中的四组颜色查询及一组字符串查询各自命中数一致。

**同一条原始记录的三段**（ms）。单色总计的 p95 落在 release/raw.csv 的 iteration 11，171.8741 + 10.3300 + 9.7978，未舍入总计 192001990 ns。最大是 iteration 33，总计 331.5924 ms。双色 p95 是 iteration 12，57.2105 + 9.8210 + 9.9309，未舍入总计 76962345 ns，最大为 iteration 13 的 143.4405 ms。release/strings.csv 的 p95 为 iteration 26，最大为 iteration 22 的 415.2349 ms，其中建表 334.6548 ms。各段独立统计的分位数未必来自同一轮。未采集调度跟踪和硬件计数器，不能把长尾归结为某个算法或机器事件。双色和单色命中率不同，双色在首目标无命中时可提前结束，不能由中位数相对大小推出双色普遍更快。

**脚本执行证据**见 release/build.txt。replay.sh 和 extra.sh 都退出 0，复用依赖后的构建分别为 7m15s 和 4.06s。release/flow.log、release/extra.log 与直接链接的相应行为日志均经 cmp 一致，未把这些生命周期测试的耗时计入查询。测试时夹具文件开头有一个空行，随后 rustfmt 移除，除此之外无差异。旧 probe 的 query.rs、codec.rs、oklab.rs 与基线逐字节相同，loaded/ 的两份 CSV 与旧执行目录相同。交付版 synthetic.sh --compile-only 已验证可编译，旧版和整理版的生成源码差异限于夹具构造函数的位置、调用与格式，核心计时循环未换算法。

## 上轮 rustc 直接优化实测

第二轮（本目录）raw.csv、strings.csv、scan.log、summary.txt，另保留 loaded/ 同结构的高负载首轮。第三轮 quiet/ 在终止 Vitest 后另测，单/双色总计分别为 37.04/62.66、35.14/57.64 ms，字符串 125.84/775.17 ms，仍非独占 CPU，不能按单次相对次序判断优劣。三个进程均成功退出。测试期间共用配额，首轮有 Rust 编译，二轮停了重复编译，仍有 npm 测试竞争，观察到显著尾部波动。不能解释为设备延迟承诺。

|条件|全表→可见|扫描含收集|过滤|墙序收集|合计|纯流式|分块|
|---|---:|---:|---:|---:|---:|---:|---:|
|red|84107→56034|36.85/98.39|0.40/21.59|0.54/7.13|38.88/127.54|32.79/95.68|33.12/131.92|
|pair|36079→23975|43.15/159.46|0.23/9.42|0.33/6.81|48.46/161.83|48.15/184.50|50.03/108.61|
|gray|1320→883|9.41/21.53|0.09/0.49|0.14/0.40|9.63/21.75|9.26/22.85|9.70/20.58|
|wide|60261→40116|46.35/172.44|0.34/15.09|0.49/15.42|48.10/207.65|40.99/101.97|51.48/162.17|

每格 p50/p95 ms。第二轮合成 203.010 ms、紧凑化 169.356 ms、构造墙 1.220 ms。共 198020 种编码，1981 空卡，198019 五槽，28289 槽跳过，134000 个可见模拟 ID 中缺 667。red 与 pair 返回元素载荷各 896544 和 383600 B，不含 Vec 预留、序列化。红色字符串方案建表 28.95/158.78，边扫边查 77.34/243.82，克隆 11.07/59.72，合计 120.69/632.33。第二轮进程总计 30.423 s，峰值 62540 KiB；首轮 60.671 s，62536 KiB。数据完全一致，时间波动大。优先验证复用不可变墙的内部索引，别每次重新拼接字符串。

### 如何读长尾和返回值

以下是上轮三次直接优化编译运行，按执行顺序列出。每格均为 p50/p95 ms，最后一列为同一组字符串查询的最大值。loaded 与第二轮有其他进程竞争，quiet 仅表示已停本实验的编译和 Vitest。没有绑核或独占机器，不能据此归因于某一段算法或承诺交互时延。

|目录|单色合计|双色合计|红色字符串合计|字符串最大值|
|---|---:|---:|---:|---:|
|loaded|99.9208/286.2393|34.9072/193.3932|254.7467/645.6255|650.5021|
|本目录|38.8825/127.5383|48.4611/161.8289|120.6899/632.3304|634.6269|
|quiet|37.0356/62.6562|35.1397/57.6444|125.8438/775.1697|880.2235|

两组高尾的原始行可以区分建表与扫描。本目录 strings.csv 的 iteration 17 是 p95 样本，建表 377.446、扫描相交 243.819、按序收集 11.065 ms。quiet 的 iteration 16 分别为 660.918、100.688、13.564 ms，iteration 30 最大值则主要花在扫描相交（806.737 ms）。loaded 的 iteration 30 三段为 337.266、249.962、58.397 ms。稠密序号也有长尾，quiet 的单色和双色最大值分别为 238.4392、185.8458 ms。audit.py 对每轮检查 36 次的序号、阶段、固定命中、各段之和及汇总文件，并打印最慢两次字符串分段。

- astra_scan.rs:43–161 的稠密方案在内存中返回 `Vec<(usize,u32)>`，是模拟行号和评分的 IEEE 754 位模式。表顺序收集全部命中后再用预建可见表相交，按模拟墙顺序收集。实验没有把任何全表命中交给界面。133333 个有卡的可见序号加 667 个缺席序号构成 134000 个墙位置。
- astra_scan.rs:166 起只测红色单色字符串路径。64 个 ASCII 字符的模拟键由十六进制序号左补零，建表借用字符串，最终 `Vec<(String,u32)>` 拥有 56034 份 ID 副本和分数位。仅字符内容 3586176 B，另计元组、向量余量和分配开销。HashMap 每次重建，盐随机；这里没有独立的纯字符串过滤段。
- astra_flow.rs:177 的小夹具投影返回 `Option<(Vec<String>,usize)>`，只有墙 ID 列表和缺席数，取消返回 None。无颜色游标、来源 DTO、占位图或分数。真实 WorkspacePage 的 JSON/packed 验证另做，不属于计时。

### 真实调用与实验适配的区别

astra_flow.rs:54 prepare 在 tempfile 中建 A/B，A 的 0–9 为不同的合成 PNG，B 另有 3、6。只在准备阶段导入、分级、删图、加标签和建普通/智能文件夹。智能条件仅 sky。3 在 A 全年龄而 B 成人，1 轻度、2 敏感、9 成人且已删，6 两库已删，7 故意不提供卡，8 蓝，其余近红。各次 check:208 重开设备、工作区和目录，使用 Sensitive 起点。flow.log 保留两轮次序。

- 实调 Workspace::resolve、select_all、browse。单库/全局严格序列 [8,7,5,4,0]，普通文件夹 [8,7,5,0]，智能和标签 [8,7,4,0]，文件夹加标签 [8,7,0]。8 组 × 3 页长（1、2、20）× 两次打开，逐页检验 total、next 是否存在、串接顺序，并在 JSON 搜索受封 ID、哈希及 B 的隐藏 ID。安全关闭时单库有 8，旧游标在严格视角被拒。全局回收站的两个 6 是两个不同 ID，单库只有一个。仅在这些数据上未见泄露。
- project:177 是实验适配，输入有序卡片，按内容查手造内存表、解码、分块 scan，保留墙 ID 和次序。单库/全局红 [5,4,0]，文件夹 [5,0]，智能和标签 [4,0]，交集 [0]。按预期结果再切三种页长核对，生产接口没有颜色游标。第一页只有蓝色，页后过滤会误报空。缺席 1，另破坏版本、校验后未知 3，剩 5。模拟更换内容键时旧卡不再命中。把 8 的合法卡绑到 0 则解码通过却漏 0，CRC 不能证明原件绑定。缺席数只在授权集里算。
- 取消用 AtomicBool 在两行块之前和返回前检查，预取消、首块后取消（含末块）均无部分返回。scan 本身无取消，不能只在命中回调检查，零命中时回调根本不执行。permit:383 实调 browse_json/packed 各一张，browse 物化期间 revoke 导致拒发。VisibilityPermit::commit 中关→开→关仍 LensStale，apply 未调用。相同授权下输入替换还需调用方请求序号，未测实际异步乱序、IPC 送达后的竞态或解码抢占。
- old_check:363 用冻结 v16 schema 合成只有身份的旧库，检查前后各两次 inspect、open_read_only、read_registered，OutdatedLibrary 且无旁文件，原文件 SHA-256 a88b964b0a11163d2b7c26edcd7a217df472ed4bc9b3afb57d8f65ae28433b22。两轮后三个 sqlite 主文件逐字节哈希不变。未跟踪短暂写后恢复或所有系统调用。relocation:427 另建空库，plan_move/stage/commit_move 后重开 ID 保持、根变化，错 ID 被拒。不是带图换盘验证。
- 静态建议将内容缓存键（验证过的原图 SHA、算法/编码版本）与授权投影键分离。换库、换址、登记/读者更替、可用性、修订、分级、标签、日期、范围、堆叠、颜色或缓存覆盖代次变化使投影过期，整批丢弃或重建。相同字节复用仍须重新授权。未测同身份介质替换、离线恢复、真实持久缓存、跨进程并发和 Windows。不可据此认定 #1542 已解决。

### 补测及反例

astra_extra.rs:6–161 复用独立夹具，在准备阶段为三张图写合成的同组页序，随后只读。通过以下断言，见 extra.log（直接链接）及 release/extra.log（Cargo release）。

- 严格会话拒绝宽松视角的 JSON 和 packed 请求。严格 JSON 五张不含隐藏身份，回收站开启叠图后仍是两格两张，每页一份，两个不同副本 ID 顺序与整页一致，卡片各有一个匹配来源。检查了两页 JSON 的隐藏 ID、SHA 和 next 状态。
- 原本五张可见图在叠图时四格五张。组内首张封印后移除，封面为蓝，第二可见页为红。封面匹配 0 与叶页匹配 1 都能发生，产品必须选定语义。
- 五张全部缺席得到零命中、五未知。没有命中、已有部分命中、末块结束三个时点触发 AtomicBool，均无部分结果。此为可重复注入，未测并发抢占耗时。
- 真实会话先取 grant、再查回收站，旧 grant 仍允许交付之前的三个命中。显式 revoke 后同一 grant 被拒，回调未执行。另把安全范围从 Explicit 改至 Sensitive 时，Workspace::confirm 拒绝旧 pending page。证明安全代次与“最新请求”需分开复核。所有检查后 A/B/v16 三个主文件哈希未变。

## 建议的第一片（未实施）

只做私有、无 I/O 的已确认结果投影实验。白名单严格限定 `crates/kinshoko-core/src/workspace/browse/result.rs`（声明私有子模块）、`crates/kinshoko-core/src/workspace/browse/result/palette.rs`（新，内联测试）。C/workspace/browse/result/frozen.rs:74,96 的 sources_from/visit 已能按墙序遍历叶并提供来源、SHA、封印与栈边界；result.rs:84 的 row_id 知道副本身份。仅接不可变的 BrowseResult、ColorQuery、只读卡片和取消状态，返回位置/分数、未知位置或整批取消，保留原槽位与页边界。保持在内部，不发布结果、不接持久层。先用非堆叠输入，叠图和回收站分别保留类型或拒绝，不默认展开。后续才评估在 matches.rs:159–266 后、page.rs:89 切片前接入，重新核对 revision、filters、grant 和请求代次。查询键还要覆盖规范颜色、容差、卡表代次和排序。不要在持锁区读盘或整表扫描。

首红先写 `visible_before_page`，一页一格，[隐藏红、可见蓝、缺卡、可见红、可见红] 的已授权墙不含隐藏项。先用原页后筛证实得到空而断言应为首个可见红；断言全部命中位置为授权序列 [2,3]、未知 [1]，隐藏 ID 不得在任何返回字段，次页只有后一红。再加末块撤销必须整批丢弃。命令 `cargo test --locked -p kinshoko-core --lib workspace::browse::result::palette::tests::visible_before_page -- --nocapture`，红后实现再同命令验绿，确认实际跑到 1 条，后续 `npm run check -- --rust-only -E 'test(visible_before_page)'`。这是未来断言，本次未运行。

删除检验：移除探针 project 中的 split(':')、平行键数组、手工分页与临时 collect 全卡路径，改用既有 visit/row_id；禁止再写一套分级 SQL、标签解析、色差或游标。第一片无产品逻辑可删。未来若图库详情统一后端才可删 ImageLook 的缩略图采色调用；保留订阅 usePalette/onPaletteImageLoad 和画笔展示。回退只需移除私有模块及声明。

必须等产品回答：维持墙序还是相关性与同分次序，多色是否沿用全中与近色折叠，点缀/底色和容差，空卡、缺卡、损坏、等待和部分计数，叠图按封面/任一页/每页，回收站与离线库范围，是否影响全选、预览和侧栏计数，是否允许设备缓存、补算时机及清理。不得据此写入智能文件夹。

## 真实运行与失败

- 初始 rustc: command not found，origin/main 本地 unknown revision，临时 rustup 1.100.1（20ddd0171）解决。独立目录 cargo test --locked --release -j4 -p kinshoko-core --lib --no-run（CARGO_PROFILE_RELEASE_LTO=false）14m40s，ts-rs failed to parse this attribute 警告。生成的测试二进制按 library::palette:: --test-threads=1 运行，64 通过，882 过滤，见 palette-tests.txt。
- 另两个 Cargo example 先 Blocking waiting for file lock on build directory；为按时返回手动停止重复构建，上轮未跑通旧版 replay.sh。PNG 版探针虽编译，20 万张全解码在准备期停止（143），不计入数据。三轮计时使用 synthetic.sh 所建同一优化二进制。直接集成编译首次 E0463 can't find crate for kinshoko_core，补齐直接依赖的 -Ldependency；又因 include_str 相对位置报 No such file or directory，改从临时 examples 编译。实际成功命令为 rustc --edition=2024 --crate-name kinshoko_core --crate-type rlib -Ccodegen-units=128 crates/kinshoko-core/src/lib.rs @deps -o libkinshoko_core.rlib，再 rustc --edition=2024 crates/kinshoko-core/examples/astra_flow.rs @deps @extra --extern kinshoko_core=libkinshoko_core.rlib -o flow，运行 flow。deps 为上述 Cargo 构建全部 -L 和 --extern 参数，extra 为每个 rlib 所在目录，环境 CARGO_PKG_VERSION=1.3.0、CARGO_MANIFEST_DIR 指向 core。集成只判行为，core 本体未优化，非性能样本。
- npm ci --ignore-scripts 后 npm run check 前三步通过，收尾主动终止 Vitest，FAIL vitest (715.2s) - exit code 143，check: FAIL 1/4 failed。上轮未推送。未运行完整 Rust 工作区、Windows 或端到端应用。
