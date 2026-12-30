# v1.3 新增代码体检 · 域 4 订阅、查看器、原生钉图与共享界面

**决策建议**　先给参考组封面建索引，再让图集和查看器共享实测尺寸，随后给墙的追加路径传递可验证的增量。三个切口各自有可测的浪费，能独立回退。高刷钉图先加测量，再决定是否改发布路径。

- **版本账**　主账 881 个变更文件，生产 78,097 → 101,592 行，净增 23,495。测试和夹具 46,280 → 85,173 行。生产新增行 39,633，其中全新文件贡献 14,072。把整份旧文件都当成 v1.3 新写，会高估约束。
- **目标账**　按 Owner 的全量挑战，101,592 → **50,796**。即使删掉全部 39,633 行新增文本，仍差 11,163 行，且会损失功能。建议第一阶段以**抵消一半净增长**为里程碑，降到 **89,842**（减 11,750，约占现存量 11.6%）。若按新增行的一半考核，对应 **81,775**（再减 8,067）。三档都按净删除记账，均为预算，未经迁移验证。现有证据无法保证整域减半与零退化同时成立。
- **速度账**　5,000 组的封面索引微基准 315.32 → 1.23 ms，含建表，约 256 倍。5 万张墙追加 500 张，同步工作三轮中位数 38.5 ms，卡片渲染 0 次。百倍适用于局部查找或可以跳过的工作量，不能外推到整屏、网络和 GPU。
- **变更范围**　本次只交付研究。未修改生产、测试、配置或设计规范。文中接口均为建议。没有在 Windows 上测本次方案的端到端速度，也没有以静态分析替代视觉验收。

## 1　版本清单与口径

基线 `v1.2.3` = `025228eb1f83a173cf82b8abacf63572db80d885`，终点 `v1.3.1` = `bf21cfbdbdcf808db641a5ac17eb41a2a843ff1b`，建分支时与 `origin/main` 一致。全仓两端相差 1,963 个文件。审的是两个快照间仍可见的变化，期间又撤回的提交不累加。

以附录的路径为可复算白名单。A–M 含完整的 `src/{pixiv,subscriptions,wall,viewer,desktop,shell,ui,styles,state,keymap}` 变更源文件、关联入口、选择与详情、IPC、订阅与桌面 Rust 及两个 pin crate。一个文件只入一组。跨页的 `App.tsx`、`LibraryWorkspace.tsx` 等按整文件归属，不能把它们每行都解释为某项功能。275 个新增、595 个修改、11 个删除。若把“大改”定为修改且增删合计至少 100 行，则有 210 个，终点生产 47,782 行。其余小变更也逐个列出。

N 为混合接线（含 `pximg` 注册、像素 CORS、窗口及浏览后端），O 为配套双语文案和生成绑定，P 为外部验证及共享测试支持。它们另列，避免把其他域的存储、查找、颜色、备份、设置业务、生成物和测试预算摊给界面。不把所有调用 DialogShell 的业务表单都归为共享壳。未改动的 `PageFrame`、`selectionModel`、`wall/kit`、`imageSize` 和截图历史上限等只用于解释链路。

按 Git blob 物理行，含注释和空行。`git diff --no-renames --numstat v1.2.3 v1.3.1` 与同参数默认上下文补丁逐行交叉核对。新增和删除是差异行，搬移、重写会同时计入两边。`.test.`、`.fixture(s).`、`.scan.`、Rust tests 目录和模块文件、`test_server.rs`、`pin-shell/src/fake.rs`、P 全计测试支持。混合 Rust 用 tree-sitter-rust 0.24.2 标出 `#[cfg(test)]`、`#[cfg(all(test, windows))]`、`#[test]` 到所修饰项末行的并集，含项间属性，项外空行留在生产。`cfg(any(windows, test))` 仍属生产。新增按新侧、删除按旧侧归类。少数未改文本的位置跨过测试块界线，生产差异行相减 23,509 与快照净增相差 14，测试反向抵消。净增以快照为准。

|组及归属|文件|生产旧→新|生产 + / −|测试旧→新|测试 + / −|新文件生产|
|---|---:|---:|---:|---:|---:|---:|
|A 订阅墙、托盘与浏览|82|5951 → 7567|3632 / 2016|5564 → 10212|4889 / 241|819|
|B 画师、订阅管理与罗盘|68|6098 → 8020|3466 / 1544|2053 → 4627|2624 / 50|1314|
|C 订阅协议与数据|48|7525 → 8928|2007 / 604|3922 → 6821|3133 / 234|713|
|D 墙与动效|114|8011 → 11209|4917 / 1719|5777 → 10493|5161 / 445|2604|
|E 查看器|53|3362 → 4724|2504 / 1142|3505 → 6487|3092 / 110|312|
|F 截图与参考组界面|68|5282 → 6760|3283 / 1805|3956 → 6236|3750 / 1470|1474|
|G 桌面数据与命令|63|11609 → 12781|1867 / 695|4157 → 5973|1876 / 60|517|
|H 钉图平台与绘制|20|3350 → 5132|2239 / 454|1185 → 2350|1194 / 32|477|
|I 钉图编排与帧|44|6441 → 8498|2792 / 724|4469 → 7089|2683 / 74|490|
|J 通用控件与样式|129|7536 → 10308|4570 / 1798|3819 → 10453|6995 / 361|2491|
|K 窗口与导航|114|9231 → 11724|5160 / 2667|3921 → 7387|3873 / 407|1284|
|L 选择与详情|37|1210 → 2410|1774 / 574|2471 → 4355|2067 / 183|1267|
|M 镜像与广播|41|2491 → 3531|1422 / 382|1481 → 2690|1338 / 129|310|
|**A–M 主账**|881|78097 → 101592|39633 / 16124|46280 → 85173|42675 / 3796|14072|
|N 外围混合接线|43|6167 → 7841|2135 / 461|1311 → 2681|1566 / 196|470|
|O 文案与生成物|37|2394 → 2840|596 / 150|390 → 440|70 / 20|74|
|P 外部验证|47|0 → 0|0 / 0|5166 → 7552|3998 / 1612|0|

含 N–P 的检查范围共 1,008 个文件，终点非测试文本 112,273 行，测试支持 95,846 行。主账 Rust 35,455、CSS 14,339。按目录另查，`src/pixiv` 14,459 / 13,625，`src/subscriptions` 2,080 / 1,229，`src/viewer` 3,767 / 4,390，`src/desktop` 6,322 / 6,101，`crates/pin-shell` 4,787 / 2,148，`src-tauri/src/desktop/pins/native` 4,549 / 4,703（生产 / 测试）。这些数已在上表内。

## 2　从调用者能少知道什么入手

遵循 `codebase-design`。每个 Module 只留一份 Interface，含时序、失效和错误语义。Seam 放在确实有两种实现的位置。纯运算直接返回结果，磁盘用临时目录，外部 Pixiv 用真实传输和可控假响应两个 Adapter，原生用 WinShell / FakeShell。Implementation 内可拆函数，禁止再向调用方暴露一套计时器、引用、布尔开关。用删除测试判断 Depth，删掉后只少一次转发的就内联，删掉后每个调用者都要重写代次控制的就保留。用共同 Interface 覆盖行为后再淘汰重复白盒断言。

### 2.1　生产预算与交互合同

第一阶段按可合并的责任分配，数字是每组净额上限目标，包含新增共享实现的成本。没有把相似文件全算作可删除。最后一列是验收前提。

|组|当前 → 一阶段（净减）|Seam 与拟保留的 Interface|不能退让的守卫|
|---|---:|---|---|
|A|7567 → 6417（1150）|`PixivHome / PixivWallParts / useCollect` 将选中对象、可用动作与写后回执投影一次。墙、详情和查看器读同一份命令结果。托盘只接收打开、取消、关闭|同一时刻一摞，切摞清旧页保封面，收图进未归类，部分成功与账号过期可恢复|
|B|8020 → 6770（1250）|`ArtistIndex / useArtistDirectoryView / CompassTop / CompassDock` 共用目录条件和焦点恢复，搜索草稿与已提交查询分开。画师写入回执统一更新目录|网格与行切换保锚点，安静天数、关系、排序和语言生效，保留画师卡飞行、长按扫选、窄窗托盘|
|C|8928 → 8528（400）|`subscription/browse.rs → PixivImages::get` 收口请求许可、重试分类与尺寸事实。协议只转换来源、状态和字节|白名单、Referer、退避、账号及清缓存代次、读取者各自终检、仅本应用像素读取，保留搬移与导入恢复|
|D|11209 → 9559（1650）|`useWallPages / MasonryWall / layout` 只提供替换、带前缀凭据的追加和按位置取框。墙外保留领域过滤，退出特效共用可视几何快照|跨库冻结选择、托盘与横带、指针锚点、滚动复位、邻图牵引和翻纸失败淡出全部保留|
|E|4724 → 3874（850）|`useViewerStep / usePixivViewing` 共享顺序和游标。`ViewerShell` 只接收当前帧、就绪、失败、重试，来源各自决定何时取图|翻页不闪旧图，飞行完成和解码双门，1:1、裁切、吸色、灰度、大图失败与返回焦点|
|F|6760 → 5710（1050）|`DeskGroupList / DeskGroupDays / CaptureHistoryPanel` 共享分段、选区和移除后的焦点去向。列表只读封面摘要，详情按需读成员|截图新到旧、成员早到晚，跨日标签、置前与重钉、锁标、删除后撤销、右键和读屏序号|
|G|12781 → 12431（350）|`desk_commands / reference_groups / history` 将可见成员投影下沉到 core，命令统一取许可、映射结果与通知|快照一致，截图链接、删除保护、写盘失败恢复、离线库和安全模式。禁删事务及恢复日志|
|H|5132 → 4732（400）|`windows/hook / proc / keys` 复用按键交接决策，平台只操作窗口与回执，FakeShell 保持同约定|物理像素、低级钩子及时返回、前台游戏让键、双槽与逐票合成确认|
|I|8498 → 7848（650）|`host / inbox / orchestra / courier / alignment` 每批生成一份发布差量与有序效果。生命周期回执只映射一次|旧 owner 不能影响重开窗口，退出屏障、失败回滚、设备恢复、预览凭据与提交后确认|
|J|10308 → 8608（1700）|`Dock / DialogShell / Toast / MediaCardFrame` 接收动作、目的、通知及媒体状态。收回提示定位、退出占位、溢出与相同样式|焦点环、键盘顺序、危险确认、遮罩、提示不裁、撤销队列、暗色、减少动效|
|K|11724 → 10424（1300）|`App / LibraryWorkspace / WorkspaceSidebar / SettingsPanel` 由面板持有展开、尺寸与切页交接，窗口控件和可拖带固定在壳上|侧栏折叠与拖文件夹分开，控件点按不拖窗，双击最大化、启动占位、语言切换和窄窗避让|
|L|2410 → 1910（500）|`SelectionBar / SelectionPanel / WorkspaceInspector` 只消费已解析选区和当前详情拥有者，复用挑选器、事实行与提交反馈|混库只读、删除冻结快照、笔记草稿、保存目标的库与文件夹、封印切换当帧失效|
|M|3531 → 3031（500）|`backendMirror / useBackendMirror / stateEvents` 内聚多键订阅差异与稳定投影，去掉只有转发的 hook，领域键留在 `src/state`|写成功 accept，旧读不可覆盖，最后退订解除监听，同一错误只报一次，失效需清空时不能等下一帧|
|合计|**101592 → 89842（11750）**|新文件、迁到邻域的实现和调用方改造一并入账|测试不参与减量|

### 2.2　如何检验减半还有多少空间

1. **先核实重复量。** 用 PostCSS 扫 A–M 的现存 CSS，只看子节点全为声明或注释且至少 3 条声明的规则，按有序 `[prop,value,important]` 精确分组，忽略注释。884 块、5,194 次声明中有 846 种组合，重复出现的 38 块只占 143 次声明（2.75%）。不同层、媒体条件、伪类、作用域可能故意相同。不能靠去重样式交付上千行。`pixiv-card.css:16` 与 `wall.css:191` 错误遮罩 12 条一致，适合下沉；`frame.css:40,66` 共用亮边但折叠条件不同；`dialogs.css:138,161` 共用 6 条 fieldset 底样，保留双列布局。按 `styles.css` 层次看计算样式后才删除覆盖。
2. **先复用已有深模块。** `wall/kit` 已有命令、选区与详情槽，`PixivWallParts` 和 `pixivViewerActions` 已共享动作。继续消掉的是菜单、底栏和详情对同一权限的重复判断。`ViewerDock` 已用 Dock，留住工具优先级。`ArtistIndex` 已做两行 overscan，不改成瀑布流。`src/wall/exit` 全新增生产 1,683 行，包括 `peelShaders.ts` 356 行；保留渲染算法，只合并快照、生命周期与清理。把 `single_flight.rs` 的路径等待与 pximg 的可取消三元键强行统一会丢语义。
3. **第二阶段和全量挑战的退出条件。** 第一阶段后用新旧调用点和状态拥有者清单做差。要抵消一半新增文本还差 8,067 行，优先验证 A/B/D/E/L 的页序、选择和详情能否由同一份不可变结果派生，再验证 F/J/K/M 能否删掉重复尺寸与失效订阅。到 81,775 后仍须减 30,979 才到全量一半。只有两个真实调用方都能删除旧路径、接口参数和订阅数随之减少，才扩大范围。无法列出等价替代的部分明确留缺口。禁止靠跨目录搬运、压行、去注释、改生成口径、削减视觉状态、测试或 Win32 故障分支达标。

### 2.3　逐段查重与第二阶段的可证伪假设

另扫主账生产文件。以去行首尾空白后的连续 8 行做窗口，排除空行和以 `//`、`/*`、`*` 起头的行，Rust 另排测试范围和 `#[` 起头的属性行。窗口合计至少 160 字符，要求跨文件逐字一致，不归一化变量名。重叠窗口按文件行号去重，两侧都计。TS/TSX 45,050 个候选行只覆盖 32 行，Rust 28,780 个候选行只覆盖 64 行。这是严格字面重复探针，漏掉换名、改写和同文件重复，也不能把两边都删掉。直接复核得到四处具体切口。

|两处实现（终点行号）|可删除的重复知识|不合并的差异|
|---|---|---|
|`src/pixiv/PixivStack.tsx:47`、`src/wall/WallCard.tsx:135`|接触阴影、纸层位置与 rest/hot 位姿从同一份几何生成|图库纸层有 CardPicture 和逐页封印，订阅只露纸边，不能因此多取预览|
|`subscription/pixiv/browse.rs:283`、`pixiv/parse.rs:10`|同一份作品 id 数字/字符串解析和作品类别映射|浏览允许预览退路，收图完整性判定留给收图|
|`subscription/by_hand.rs:164`、`check/mod.rs:447`|`SubscriptionPage` 的页名、作者、标签和发表时间构造|手动收图的部分失败累计和自动检查的停止条件不同|
|`src-tauri/src/desktop/image_actions.rs:153`、`pins/commands.rs:25`|剪贴板读取、RGBA 校验、两种错误投影|临时导入 PNG 与向历史提交后在光标旁钉住各走原出口|

**如何分配全量挑战。** 下面是倒推的预算，用来判定要推翻哪些结构假设才可能达成。按责任簇给出可用总行数，既包含调用点也包含新实现。不能在平台层和交易逻辑没找到等价替代时强行兑现数字。

|责任簇|现存 → 第一期 → 全量挑战|需要满足的额外条件|
|---|---:|---|
|A+B+C 订阅|24515 → 21715 → 12000|浏览、画师、收图三个入口共享同一份作品事实，来源解析和写后投影各只有一个所有者；外部协议与迁移合同保持可单测|
|D+E+L 墙、查看器、选择详情|18343 → 15343 → 8500|一份有序结果支持墙格、页、选择、命令和详情，删除平行展平与清理路径；不复制 GPU 特效或重写手势|
|F+G 桌面|19541 → 18141 → 11000|名单摘要和详情从同一可见事实派生，历史与参考组共用操作回执和撤销时序；若持久安全逻辑成为主要占比则停|
|H+I 原生钉图|13630 → 12580 → 9500|一套回执状态转换替代重复转发；双槽、输入、诊断和设备恢复不能被额外抽象掩盖|
|J+K+M 共享壳与状态|25563 → 22063 → 9796|多入口真正删除本地布局观察、事件接线、动效时序和业务无关 DOM；每删一份需有两处调用者和可复用的行为断言|
|总额|101592 → 89842 → 50796|尚无证据支持最后一档。先量每片的净收益，证据不足就记录实际差距|

## 3　性能剖析

### 3.1　墙面切库、深滚、追加与缩放

**本次实测。** Linux 云端，4 核配额，Node 24.22.3，Chromium 156.0.8078.79 headless，生产 React 合成卡片，1180 × 680，三次独立浏览器。运行 `npm ci` 后，在仓库根目录对已存在的临时目录重复运行 `node benchmarks/wall/density.mjs /usr/bin/chromium /tmp/d4`。下表为三轮各自统计量的中位数，单位 ms。每轮 5 次滚动、5 次选择、5 次追加、80 次同列和 10 次跨列预览。小样本的 P95 接近最大值，适合定位，不用作发版门槛。滚动同步计时只计写入，双帧计时到第二个 rAF，含等待。没有实际图片、IPC、真实切库或 WebView2。

|动作|1 万同步 P50 / P95|5 万同步 P50 / P95|5 万双帧 P95|5 万每轮 inset / 卡片渲染总数中位|
|---|---:|---:|---:|---:|
|滚动落点|0.2 / 1.2|0.4 / 1.2|62.8|0 / 134|
|单选|1.8 / 15.1|2.4 / 4.2|35.3|0 / 5|
|追加 500|11.6 / 25.6|38.5 / 57.9|69.1|125 / 0|
|同列密度预览|4.4 / 13.7|3.6 / 16.9|56.0|0 / 0|
|跨列密度预览|21.7 / 56.4|22.2 / 73.6|119.4|25000 / 553|

5 万追加同步 P50 原始三轮为 38.5、56.8、30.1。跨列双帧 P95 为 269.0、112.8、119.4。每 20 张一张需要 inset，追加只算 25 张 / 次；跨列要算 2,500 张 / 次。墙已经有 `visible` 逐列二分、`layoutItemCache`、`recentLayouts` 按输入保留最近两份几何、同列复用和前缀追加。不要再加一层通用虚拟列表。

**拆开几何。** 另用 Node 的 `stripTypeScriptTypes` 加载 `src/wall/core/layout.ts`，仅去掉无关的 neighbour 再导出。宽 1180，target 240，gap 8，pad 12，capRatio 2，卡宽 100、高 `50 + i % 170`，追加头 500 条引用。预热 5 次再取 31 次中位数。1 万 / 5 万的全排分别 3.05 / 17.26 ms，传前次布局的追加 1.23 / 10.36 ms，单段 top=60 合并 1.75 / 8.17 ms。90% 深处 680 高的 `visible` 每批 1,000 次折算单次约 0.002 ms。两规模追加与全排的公开布局 JSON 完全相同。此探针与仓库检查并行，调度噪声大，不能和 React 表格相加或相减。

- **追加。** `MasonryWall.tsx:156–166,236–275` 在数组变更时重建 ids、position、输入。`layout.ts:126–208` 逐一确认旧项再复制 lanes、boxes、rawItems、sizes，仅 5 万旧尺寸就要搬 50,000 × 3 × 8 = 1,200,000 字节。每 500 张积到 5 万，99 次追加仅前缀校验就达 2,475,000 次。建议让分页结果持有不可变块和父版本，只有相同查询、代次、连续游标、无删除且前缀身份相同才追加，旧块和索引共享，尾块写时复制。宽度、列、间距、lead、比例、inset 或断点变化走原来的全排。5 万 + 500 的全量索引访问 50,500 → 500，约 101 倍工作量差，未承诺 101 倍时间。先测索引，再决定要不要改 boxes 存储。
- **顶栏与多段。** `mergeSectionLayouts` 只有单段且 top=0 直接返回。其余情况即便段内缓存命中也要遍历框和列。先给段偏移与局部框做只读查询，命中、方向键和锚点共用，避免为了头高变化复制 5 万个框。`layoutSnapshot()` 在调用时才建全量 Map，退出动画只索取离场 id 与邻居。`useWallReflow.visibleRects` 已以几何为主，仅运动卡补读 DOM。先以 Performance trace 确认强制布局，再拆读写阶段，禁止凭 `getBoundingClientRect` 出现次数宣称重排次数。
- **切库与深滚。** `useWallPages.ts:133–203,263–299` 首批最多 500，追读最多 1,000。滚动且已展示至少 2,000 才可能串行合两页，手动翻页不等第二页。若存储锚点在第 50,000 张且每页满，冷恢复至少 1 + ceil(49,500 / 1,000) = 51 次读。先量 `workspaceBrowse` 从派发到接受的分段耗时、失效重试次数和到首张可操作图的时间。热返同库可按 scope、条件、颜色版本、叠摞、revision、可见代次及布局参数复用有限页块、列高检查点和锚点，先验证再显示。冷返要有后端可定位的顺序与匹配几何检查点才可跳页，单拿目标页无法恢复瀑布流。游标过期、部分离线、重排或封印一律退原路径。
- **交接。** `HeldWall` 复制可见 DOM，`HeldViews` 保留 React 节点。二者都有 1,000 ms 兜底，前者另有 200 ms 图片等待。共用“当前是谁、已就绪、超时、立即撤销”的决策，保留两种绘制 Adapter。快速 A→B→C 不闪中间空页，旧层 inert，换账号或安全范围时立即撤销。`exitFx.tick` 每帧读宿主尺寸，若 trace 确认昂贵，沿用 resize 通知缓存尺寸，滚动偏移仍取当前值。

### 3.2　查看器开图与翻页

`LibraryViewer → Viewer → ViewerShell` 和 `PixivViewer → ViewerShell` 已共用舞台。`useViewerStep` 把 `pagesOf` 展平后每次渲染按 id 查，在等待下一页时再查一次。`usePixivViewing` 按段、作品、页建对象，再按 hostId 和页查。订阅末尾 3 页会预取作品列表，不能拿这个预取去下载原图。

**本次微基准。** Node 用 50,000 个唯一 `card-` 加 8 位补零序号，按顺序查最后 100 个 id。模拟现有 `findIndex` 和预建 Map 的 31 轮中位分别 105.79 ms 与 0.021 ms，单独建表两组中位 20.73、22.18 ms。把建表成本算入，100 次合计只约 5 倍，单次开图重建反而更慢。首选保存上一次命中位置，同代相邻步进直接取下标并校验键，乱序、删除和重读才回退。大集合按需建每个 host 起点和页数前缀，墙格索引与展平页序不能混用。相同作品在不同段出现要用段内键，详情直开保持首次匹配。

**分开计时。** 从 pointer / key 到首张正确预览、控件可操作、精确图 decode 完成、返回墙后焦点可用分别打点。`ViewerFlight.tsx:162` 视觉到达释放控件，弹簧结束且解码完成才释放位图；换图跳过飞行，显式返回才飞回。`useViewerSource.ts:46–108` 首次实测 fit 与 pixels 快路、手势后 120 ms 再换源、同图只等一个精确来源、派生替身都要留。`pixivViewerSource.tsx` 首开立取，未命中的翻页停 150 ms 才取原图。两端 decode 拒绝语义不同，图库 load 后允许完成，订阅记失败并留预览。复用请求身份、元素仍挂载和过期拒收，不能只按 URL 复用“已解码”标志。8000 × 5333 的 RGBA 单层约 163 MiB，三层约 488 MiB，未含 GPU 副本。优先复用当前元素和精确尺寸，避免两侧无条件预解码。

历史参照 [viewer.md](../validation/viewer.md) 的 170 Hz 实机 8K 冷放大首次响应已从 1753–1875 ms 到 3–6 ms，热缓存停手反而约 129–142 ms。它测的是缩放，不能算成本轮开图或翻页收益。新方案必须同时记录首次反馈和最终清晰，空白帧、错图帧都应为零。

### 3.3　订阅多页图集和 pximg

**实际路径。** `usePixivTray.openTray` 用序号防止换摞后迟到打开，`pageSizes.ts` 以作品 id、封面尺寸和后续预览地址序列判断命中。首图用元数据，其余按 URL 去重，每件最多 6 个 worker，首测 4,000 ms，部分命中或重试 500 ms，最多 128 件。`imageSize.ts` 新建 Image 读 naturalWidth/Height；它的成功不等于下一枚 img 已完成解码。`pixivViewerSource` 分别保留最多 256 个原图尺寸和预览比例，`knownPageSizes` 只暴露整件完成的结果。某一页坏图可使已量好的其余页对查看器不可见。

**本次受控实验。** Node 直接加载去类型后的 `pageSizes.ts`，把 `window` 指向全局，`pixivImageSrc` 替成恒等函数，`loadImageSize` 计数、等待 10 ms 再返回 500×700，坏地址返回 null。每件 101 页，首图 100×200，预览地址用“作品号/页号”。无网络、无真实解码。调用次数和最大同时运行数如下。

|场景|测量调用 / 峰值|结论|
|---|---:|---|
|两份相同作品并发打开|100 / 6|pending 已合并|
|同件完整热返|0 / 0|保留现有快路|
|同时三件新作品|300 / 18|单件限流没有限制总排队量|
|第 10 号预览失败后重开|首次 100 / 6，重开 1 / 1|部分结果已复用，但两次整件 known 都为空|

**优先修改。** 将 `lookup(work,page)` 和 `measure(work,signal)` 放在同一份尺寸记录上，依照当前可见范围、作品、预览地址校验，区别真实、未知和本次封面兜底。允许查看器复用每页实测值，首次打开仍一次排定，迟到数据仅用于下次。取消最后一个消费者时停止发新任务，仍有人等待的请求继续。避免在 render 对完整地址数组重复 JSON 序列化，前提是作品页表不可变。100 个不同后续 URL 至少 17 波，若每波 250 ms 则 4.25 s 超出首测预算。一次已有 99 页成功时，复用它们比再次探测更有价值。可进一步从已有预览写缓存时带出可信尺寸，经一次批量读取得到 100 份事实，最多省去 100 次 Image 探测，显示所需的图片仍得取。未命中时继续旧流程，磁盘格式先不改。

**协议约束。** `ipc/pixivBrowse.ts → src-tauri/src/lib.rs:137 → subscription/browse.rs:312 → subscription/pixiv/images.rs`。每个协议请求独立进入阻塞任务，`Flights` 已按 URL、请求 epoch、缓存 generation 合并，再读磁盘或占槽。`Arc::unwrap_or_clone` 在多读者时可能复制 Vec，不能把 Arc 克隆当成每次整图复制。缩略图有 8 槽，原图单独走下载节拍（默认 2 s 间距），暂时网络错误及 408、500、502–504 等待 200 ms 再试一次，429 走限流通知。响应 `no-store` 因 URL 不含账号代次。保留源站白名单、来源 CORS、200 MiB 上限、关订阅和退出账号终检、清缓存前后隔离。严禁改成长效浏览器缓存来刷命中率。分别记录测量数、协议请求、pack 命中、真实发送、取消后新发送、失败恢复和首屏所有可见页就绪时间。[历史网络测量](../validation/subscriptions-speed.md) 30 张缩略图 8 槽 497–515 ms，不能当成当前多页首开基线。

### 3.4　截图历史和参考组

**最确定的平方级热点。** `DeskGroupList.tsx:77–90,127` 只给非空、无问题的收藏、最近和已展开旧组订阅，但每行 `viewOf` 用 `ids.indexOf(id)`。G 个唯一有效组全渲染一遍，比较 G(G+1)/2 次，5,000 组为 12,502,500，未命中还要扫到底。按 ids 身份记忆第一位置索引，快照变化只取 `covers[index]`，不要把旧的成员视图留在索引里。问题组、空组和重命名行依然可见。

|本次 Node 查找微基准|旧 P50 / P95 ms|每轮含建 Map P50 / P95 ms|P50 比值|
|---|---:|---:|---:|
|100 组|0.083 / 0.218|0.0104 / 0.157|8×|
|1,000 组|9.06 / 12.22|0.487 / 3.09|18.6×|
|5,000 组|315.32 / 407.11|1.232 / 5.56|256×|

Node 24，唯一字符串 `group-` 加 8 位补零序号，查询值取 `("!" + id).slice(1)`，顺序查全表并累加结果。交替旧新顺序，预热 5 轮、实测 31 轮，取排序第 16 / 30 个，100 组每轮 10 次取平均。对照为 `new Map(ids.map((id,i) => [id,i]))` 加 G 次 get。只计字符串查找，不含 UI。若查找只占总用时 20%，即使快 256 倍，端到端也只有约 1.25 倍。

**下一层浪费。** `state/desk.ts:75–81` 每个新键执行 `referenceGroup`，`groupMembers.coverOf` 为找一张封面先展开整组。`useBackendMirrors` 已保留未变化订阅，但每次 snapshot 都遍历 keys。G 个新键分批返回若各触发一次全表读取，可能累计 G² 次快照访问，实际次数取决于调度。先记真实 IPC、React commit 和 payload。让列表只订阅可视行与预扫范围，焦点、编辑、菜单和当前桌面组保活。固定预算例为 5,000 → 40 个活跃封面键，125 倍数量差。再评估按可见 id 批量取摘要，100 个一批时 5,000 个冷键最多 50 批（单轮无重试），后端仍需核可见性。列表首张未封印且可用图、全封印、缺失、空四态与详情一致，失效事件先清旧值，禁止让隐藏成员 URL 进入摘要。

**成员排版。** `MemberPlates.PlateRows` 每块各有 ResizeObserver、读 clientWidth、渲染所有条目。`plateRows.ts` 动态规划每项最多回看 4 张，候选数 4N−6（N≥4），回溯 R 行用 unshift，可能搬移 R(R−1)/2 个槽。内存中仅换 push 加一次 reverse，输入比例 [.5,1,1.5,2] 循环，宽 216，目标 76.8。相同 5+31 轮，两种规模所有框与总高 JSON 一致。1,000 张 P50 1.04 → 1.02 ms，10,000 张 7.86 → 4.54 ms。小组收益低。先共享同宽容器读数，再按完整行窗口化，保留裁切、旋转、原比例、8 px 间隔和 184 px 上限。只有在整段过长时做行虚拟化，不截断动态规划输入。

**截图例外。** `desktop/history.rs:84` 的 HISTORY_LIMIT 为 10，`history/commit.rs:60–74` 会保留仍钉住的旧项，删除项与撤销引用另算。`CaptureHistoryPanel` 按日 map 并用选中集合过滤；普通 10 张场景优先隔离选择和相对日期变动，别增加虚拟化成本。检查 10 张、额外钉住的历史和大量合成条目，分开量启动截图、首缩略图与历史面板打开。保留单天不画头、跨午夜更新、瘦图顶裁、删除焦点、撤销及安全模式。`scripts/perf/capture-timing.mjs` 只证明截图阶段，不替代历史面板测量。

### 3.5　原生钉图高刷与桌面排布

平台钩子 / 窗口 → Inbox → UI 线程 Host → Orchestra → frame::plan → WinShell 与 Render → 合成回执 → 发布可见状态 → Courier → Alignment。这里主要是进程内投递，不能把每一步都计成 Tauri IPC。

|位置|已有节省与剩余成本|拟验证改法|
|---|---|---|
|`native/inbox.rs:66,140`|已合并唤醒、每批最多 64，丢过期 Tick。理想积压 1,024 项仍需至少 16 批|先统计入队到处理和重入重试。只有同一 owner、同一手势阶段、语义为绝对位置且中间无观察者的连续移动才考虑取末值。按下抬起、滚轮增量、跨屏、菜单、取消和回执保持顺序|
|`orchestra.rs:516–572`|next_deadline 扫活动窗口，tick 收集所有 id 再判断到期|仅在实测空扫占预算时维护到期集合，保留按住、通知和手势停稳的顺序。少量窗口沿用简单循环|
|`host.rs:158`、`orchestra/frames.rs:307`、`native/mod.rs:90`|每次有效 with 调用后遍历所有 pin，按可见回执复制部分 SavedPin，收集整张 BTreeMap 并替换 SEEN|一个批次提交变化键和删除键，原子发布。静止、关闭、重开、遮挡、换屏或设备丢失要能强制全量重建。Settled 的等待者必须被正确唤醒|
|`pin-shell/windows/mod.rs:292,308`|另有按 Z 序构造的命中快照，合成完成按 ticket 查待换槽窗口|不与 SEEN 混用。若定位成本可见再建 ticket 索引，换槽失败、撤销及销毁同步移除。`clock.rs` 已合并等待并逐票回传|
|`courier.rs:195–236`|Saved、Shown、Closed、Cancelled、Failed 多次转成 native_report，另有撤销、菜单、释放副作用|收口为一次生命周期映射，携带 owner，逐条保持 FIFO。保留退出 Barrier、重试计时、错误报告和锁外执行|

**量级模型。** 60 / 144 / 240 Hz 分别只有 16.67 / 6.94 / 4.17 ms。假设每帧一次 with、100 个可见窗口只动 1 个，144 Hz 全发布每秒访问 14,400 项，差量 144 项，局部 100×；只有 4 个窗口时上限 4×，不会减少 GPU 实际绘制的成本。`desktop/frame/plan.rs` 已区分纯平移、重绘、换槽。沿用 stage → Present → swap → Swapped，不能用预测位置提前确认可见。`windows/clock.rs` 读取真实刷新周期，失败回落 16,667 微秒。采集输入、唤醒、泵入、计划、渲染、合成、可见时间及丢帧，按同一 generation / ticket 对齐。`pin-shell/src/trace.rs` 已有唤醒与关闭标记，缺失的渲染时间另测，限制采样，不在钩子里做 I/O。

**排布另算。** `reference_groups/desk/edge_layout.rs:142–175` 只允许 2–4 张活跃钉图，成员可更多。M 个成员、P 张钉图，资格验证有一次计数、至多 P 次成员查找和一份成员 id 快照；提交还按成员定位。先测预览重读数、IPC 等待与显示确认，别给四张图引入复杂求解器。`DeskLayout.tsx` 只在展开时订阅，执行后主动失效，`Job::LayoutReady` 又可能发组变化。按 token 与最终确认代次追踪是否重复，只有同一已确认结果才合并。必须再次检查显示器、可见槽、拥有者、锁定和成员一致性，保留未确认位置、失败回滚与恢复。Windows 验收沿用 [逐帧核对](../validation/native-pin-285.md) 的外框错配、倒退、应显示却缺失全零及滚轮 84/84，另跑 [设备恢复](../validation/native-pin-287.md)。以上为代码推导与历史标准，本次没有采集 DWM 数据。

### 3.6　共享状态、Dock、侧栏、弹窗与动效

- **镜像。** `backendMirror.ts:118–203` 已有代次、读中态、accept、按 topic 清空和可选节流。`useBackendMirror.ts` 单键在 layout effect 逐项比较 refetch，不能用新数组引用直接当变化。多键每次 getSnapshot 都 map 后比较，`useCollectedPages.project` 每次新快照重建 collected、resolved、failed、unreadable。100 页各 30 件，单页变更时全投影会看 3,000 个 id，按页更新只需 30 个，另付重合 id 仲裁成本。先在每页缓存实测投影，再维护有序来源和引用计数。保留“显示可用旧值、筛选只认已确认、成功优先于失败、等写后刷新结束”的区别。多键稳定投影按 mirror、keys 的次序和版本复用，重复键要回填每个位置。实现须符合 useSyncExternalStore 的不可变快照约定。安全模式清空同步执行，不能把全部通知推迟到下一帧。
- **Dock。** `ui/Dock.tsx:108` 读 cell 中点、提示宽度与裁剪区，`CompassDock.tsx:89` 扫子项 offsetWidth，`useHostBox` 读主区和托盘上沿，`densityTier` 还测遮挡，`SelectionBar` 报宽度。对同一宿主一次记录可用矩形，先集中读再更新发生变化的标量，提示只在目标或文字改变时作废，避免读取尚未布局的新项。留住不同宽度的真实策略，ViewerDock 负责工具优先级，罗盘负责搜索与托盘高度，SelectionDock 负责订阅或图库选择。短窗上缘留 12、间距 8、最小 40 px。滚动条 `ui/scroll/engine.ts` 已共用 rAF、ResizeObserver 和 ScrollTimeline，不新建每行监听。采集每帧测量批数、强制 Layout 时长、React commit 和可见漂移，不能仅按 observer 数判定收益。
- **窗口与动效。** 终点 `rg 'data-tauri-drag-region' src --glob '!*.test.*'` 为 15 文件 24 行。`SettingsLoading / SettingsPanel` 的导航标题、`EmptyWorkspace / WorkspaceSidebar` 的 pane-head 最适合共用实际标记。空白可拖与 deep 的子树命中范围不能互换，窗口按钮、文字选择、滚动条、搜索框、拖文件夹和卡片不得被吞。`usePageSwap` 同一次 render 给出 in/out 防止墙宽瞬间变零，保留侧栏原位、详情内容淡变、飞图 over 和减少动效仅淡变。`ArtistCardFlight / SearchFlight / ViewerFlight` 可共用坐标读取与中断清理，禁止把视觉到达、弹簧尾巴、图像 ready 三件事折成一个 timeout。
- **弹窗与 Toast。** 沿用 `PageFrame / DialogShell / AlertDialog / MediaCardFrame`，保留 info、form、required 与破坏性确认的初始焦点、Esc 和关闭策略。DialogBody 的滚动只在正文，DialogHeight 只在需要的路径。Toast 保留 Bridge 的排队、更新和 onClose 一次语义，普通 5 秒、操作 8 秒、错误默认常驻。Stack 已用 Base UI 高度加每项 8 px，不能为了避让再量所有卡。撤销时保留正在输入的焦点，覆盖菜单、弹窗和底部浮条。仅当两个调用点都能删除本地状态才提炼新的共用行为。

## 4　可独立合并和回退的 PR

按表从左到右先写能暴露当前代价或缺口的测试，再做最小变更。01–03 可独立开工，后续依赖写在编号后。按单个行为提交，性能门槛是建议验收值，须在同机基线复跑后校准。

|顺序与依赖|本次只交付|验证与停止条件|
|---|---|---|
|**01**|`DeskGroupList` 用稳定的 id→首位置索引替代每行扫描，保持现有镜像和 DOM|`DeskGroupsPanel.more/page/tiles` 加空组、问题组、收藏移动、重命名、切安全代次。5,000 行查找含建表 P50 目标 <5 ms，另测整页 commit，不提前承诺整页倍率|
|**02**|`pageSizes + pixivViewerSource` 暴露逐页真尺寸并共享 pending。先覆盖一页坏图其余成功的情况|`pageSizes / PixivTray / pixivViewerSource` 实测成功页二次探测 0，旧序号不重开，失败重试只补缺，原图 dwell 不变。停用共享可退回整件查询|
|**03**|`useWallPages → MasonryWall` 在已确认追加时传不可变页块，先只增量更新 ids、position 和布局输入，保留现有完整回退|`layout / MasonryWall.viewport / Wall.paging` 比较随机追页与全排，旧块输入重投影 0，5 万追加同步 P50 目标 ≤20 ms。重排、删除、过期游标、列与断点变化必须切回原路径|
|04，接 03|在 `layout.ts` 用块化前缀消除 sizes 整份复制，先仅单段无断点|同一输入全框、列、总高和滚动锚点相等；堆峰值或 GC 上升就退回原存储。另开后续切片做段偏移查询|
|05，接 03|同代切库热返复用锚点与已有页，切换只持有一个受控旧层|`HeldWall / HeldViews / App.workspace-revision-race`，连续切换、部分离线、视角变更和 reduced motion。比较冷、热返回首可操作卡，任何越代显示直接回退|
|06|先将图库相邻翻页改为校验位置的游标，第二次接入订阅，保留各自获取下一页策略|`useViewerStep / usePixivViewing / App.viewer`，跨摞、跨段同作品、末页删除和翻页未回时关闭。常规相邻步进不扫前缀，单次开图不新建全量表|
|07，接 06|`ViewerShell / ViewerFlight` 共用到达与解码交接，来源分开适配|`ViewerFlight / Viewer.switch / PixivViewer.transition` 与 Windows `e2e/viewer-zoom-perf.mjs`。逐帧确认无错图、无空白，首帧和精确图均不回退|
|08，接 02|给测量任务加跨作品预算与最后消费者退出，优先当前页。后端尺寸批读另开实验|三件并行 18 个探测压至全局 ≤6 个，取消后不发新任务，共享者不中断。对照 403、429、503、清缓存、账号切换，冷开变慢则撤销限额策略|
|09，接 01|`DeskGroupList` 只订阅可见封面，固定焦点、菜单与编辑行，先不改协议|展开旧组时活跃键随视窗变化，全键盘遍历、焦点回退和读屏位置不变。仍有瓶颈才做后端摘要批读|
|10|`plateRows` 回溯改 push 后逆序。长段挂载窗口作为独立后续|`plateRows / DeskGroupsPanel.tiles` 与 `scripts/deskGroupPage.layout.test.mjs`。不同宽度、极端比例及旋转全框相同，普通截图历史不加窗口化|
|11|`useCollectedPages` 先复用未变页的投影，再验证是否需要改多键镜像|`useBackendMirror / backendMirror / handwrittenMirror.guard / PixivWall.perf`，100 页改 1 页只重算该页。重复 id、顺序变更、卸载、错误恢复与 accept 竞态必须等价|
|12|把两墙错误遮罩移入媒体底样，单独提交。下一片仅收拢重复 fieldset|`l1-primitives.styles / cardMarks.layout / PixivPreview`，比较遮盖、指针穿透、读屏、夜色和重读，保留 HeldWall 快照选择器|
|13|`CompassDock / useHostBox / densityTier` 共用宿主测量，另片将选择条与详情的动作投影接到现有 kit|`Dock / ViewerDock / SelectionBar / floatClearance / viewerDock.rendered`，无新强制布局、无工具丢失。验证窄窗、英语长文、托盘、键盘和多库冻结选择|
|14|设置加载态和实页共用导航拖区，再单独收拢两处侧栏标题|`SidebarDrag / App.topbar-fold / SettingsLoading` 加 Windows 拖动和双击实测。保留空白、深层与控件命中的差异|
|15|只合并重复弹窗正文与关闭反馈，Toast 队列测试单独先行|`DialogShell / DialogHeight / Toast / App.toast-undo-focus`，IME、Esc、危险确认、输入中撤销、重叠提示、焦点归还|
|16|为 `host::with / published_views` 采样发布量和耗时，先保持原实现|FakeShell 对照每批快照和效果序列。Windows 1、4、16、100 窗口，60/144/240 Hz 按设备实测，热路径不做磁盘记录。发布占比低就停止|
|17，接 16|只改 SEEN 差量发布，留全量重建。另片收口 Courier 的生命周期分发|对照移动、重开、关闭、换槽失败、跨 DPI、设备丢失和退出。任何票据丢失、回退帧、焦点抢占或锁等待恶化即撤销|
|18，接 16|`DeskLayout / edge_layout` 追踪一次排布后预览失效与确认，去除已证明冗余的同代重读|`DeskLayout / reference_group_edge_layout / native/orchestra/tests/group` 覆盖 2–4 张、锁定、跨屏、旧 token、部分未确认与恢复。不能提前报告成功|

另外四个可以随时插入的小 PR，对应 第 2.3 节 的四对代码，各自独立回退。纸层用 `stackPaper / Wall.stack / PixivTray` 对比预览请求和封印；解析用 `pixiv/browse` 与 `parse` 共同跑缺字段、数字和字符串 id、未知类别；页构造以同一作品对照手动与自动写入记录；剪贴板用无图、无效缓冲和正常 RGBA 验证同错码、不同落点。先证明行为相同，再删除旧构造逻辑。

**验收与回滚。** 先跑 `npm run check -- <文件过滤词>`，再跑 `npm run check`。涉及 Rust 时加 `npm run check -- --rust` 和 `cargo nextest run --workspace --exclude pin-render --locked`，另验 pin-render 离屏与 Windows 实机。新命令按 registry、CommandError、blocking verb 与绑定检查，core 保持无 Tauri。工作区锁序、VisibilityPermit 最终许可和不跨 await 持锁不可改变。键盘走 registry、noOverlayOpen、escapeKey 和 IME 守卫。前端保持 Chromium 131 基线。

每片保留同机、同夹具、同版本浏览器的前后原始数据。建议冷启动 5 轮、热交互每档至少 30 次，交错顺序，记录 P50/P95、长任务、峰值内存、每帧 React commit、测量、解码和 IPC 数。冷库与热库分报，Windows 跑 [wall journey](../../benchmarks/wall/README.md)、查看器、截图和原生逐帧工具。用中英、亮暗、普通和减少动效、100/125/150% 缩放、窄宽窗、键盘与指针比对关键帧和交互。像素差需解释，越权显示、错图、焦点丢失或输入吞掉直接阻断。性能回退超过同机重复波动时暂停，重跑定位。每片都能 revert，新增缓存可丢弃，先不迁移持久格式。合并后重算含新路径的生产净额、接口调用数和测试结果，不把同一收益记在两片。

## 5　逐文件账本与复核

每行依次为组号、Git 状态（A 新增，M 修改，D 删除）、生产旧/新/加/删、测试旧/新/加/删、完整路径。数字为十进制物理行。删除文件的终点为零。展开每组可直接复制，路径同时是范围清单。组 O 的“生产”列表示文案和生成文本，组 P 全在测试列。Git 2.56.1，默认 diff 上下文。以下脚本在仓库根目录复核路径唯一性、版本差异、两侧行数和总账，不依赖本次的临时文件。

```python
from pathlib import Path
import subprocess

report = Path("docs/v1.3.2/v13-slim-perf-domain4-ui-shell-pixiv.md")
def git(*args):
    return subprocess.check_output(["git", *args])

stats = {}
for line in git("diff", "--no-renames", "--numstat", "v1.2.3", "v1.3.1").decode().splitlines():
    add, drop, path = line.split("\t")
    stats[path] = (add, drop)

seen, total = set(), [0] * 8
for line in report.read_text(encoding="utf-8").splitlines():
    parts = line.split()
    if len(parts) != 11 or parts[0] not in list("ABCDEFGHIJKLMNOP") or parts[1] not in ("A", "M", "D"):
        continue
    group, status, path = parts[0], parts[1], parts[-1]
    assert path not in seen
    seen.add(path)
    values = list(map(int, parts[2:10]))
    p0, p1, pa, pd, t0, t1, ta, td = values
    assert stats[path] == (str(pa + ta), str(pd + td)), path
    for tag, count, missing in [("v1.2.3", p0+t0, status=="A"), ("v1.3.1", p1+t1, status=="D")]:
        assert count == (0 if missing else len(git("show", tag + ":" + path).splitlines())), path
    if group <= "M":
        total = [x + y for x, y in zip(total, values)]
assert len(seen) == 1008
assert total == [78097, 101592, 39633, 16124, 46280, 85173, 42675, 3796]
```

分类复查时，先按上面的文件规则标记，再遍历 Rust 语法树的 attribute_item，跳过紧随的其他属性和注释，取下一个具名语法项。把属性起始行至该项结束行加入测试行集合。逐个补丁块按旧新起始行推进，减行查旧集合、加行查新集合，未标记的归生产。保留默认上下文，`-U0` 可能改变重复文本的匹配位置。

<details>
<summary>A 订阅墙、托盘与浏览 · 82 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
A A 0 47 47 0 0 0 0 0 src/pixiv/BookmarkConfirm.tsx
A M 84 109 73 48 0 0 0 0 src/pixiv/FeedView.tsx
A A 0 0 0 0 0 149 149 0 src/pixiv/HeldViews.test.tsx
A A 0 117 117 0 0 0 0 0 src/pixiv/HeldViews.tsx
A M 105 81 41 65 0 0 0 0 src/pixiv/LibraryMenu.tsx
A M 0 0 0 0 150 229 88 9 src/pixiv/PixivCardCorners.test.tsx
A M 129 135 41 35 0 0 0 0 src/pixiv/PixivCardCorners.tsx
A M 0 0 0 0 148 568 433 13 src/pixiv/PixivCollect.batch.test.tsx
A A 0 0 0 0 0 355 355 0 src/pixiv/PixivCollect.expired.test.tsx
A M 0 0 0 0 159 164 6 1 src/pixiv/PixivCollect.fixtures.tsx
A M 0 0 0 0 127 449 341 19 src/pixiv/PixivCollect.hearts.test.tsx
A A 0 0 0 0 0 247 247 0 src/pixiv/PixivCollect.intent.test.tsx
A M 0 0 0 0 210 267 65 8 src/pixiv/PixivCollect.ledger.test.tsx
A M 0 0 0 0 380 340 29 69 src/pixiv/PixivCollect.test.tsx
A A 0 0 0 0 0 188 188 0 src/pixiv/PixivEmpty.test.tsx
A M 0 0 0 0 69 74 7 2 src/pixiv/PixivHome.fixtures.ts
A M 0 0 0 0 269 338 72 3 src/pixiv/PixivHome.test.tsx
A M 477 577 269 169 0 0 0 0 src/pixiv/PixivHome.tsx
A M 0 0 0 0 124 240 118 2 src/pixiv/PixivHome.walls.test.tsx
A M 209 189 53 73 0 0 0 0 src/pixiv/PixivInspector.tsx
A A 0 0 0 0 0 388 388 0 src/pixiv/PixivInspectorDetails.test.tsx
A M 399 687 617 329 0 0 0 0 src/pixiv/PixivInspectorDetails.tsx
A M 0 0 0 0 120 193 73 0 src/pixiv/PixivNoticeAnchor.test.tsx
A M 67 86 58 39 0 0 0 0 src/pixiv/PixivNoticeAnchor.tsx
A A 0 0 0 0 0 158 158 0 src/pixiv/PixivPreview.test.tsx
A A 0 77 77 0 0 0 0 0 src/pixiv/PixivPreview.tsx
A M 0 0 0 0 172 257 85 0 src/pixiv/PixivSeal.test.tsx
A M 0 0 0 0 352 746 406 12 src/pixiv/PixivSearch.test.tsx
A M 224 220 42 46 0 0 0 0 src/pixiv/PixivStack.tsx
A M 0 0 0 0 303 421 129 11 src/pixiv/PixivSubscribe.artistBar.test.tsx
A M 0 0 0 0 279 401 134 12 src/pixiv/PixivSubscribe.artists.test.tsx
A M 0 0 0 0 248 287 54 15 src/pixiv/PixivSubscribe.artistsBatch.test.tsx
A M 0 0 0 0 57 69 15 3 src/pixiv/PixivSubscribe.artistsConcurrency.test.tsx
A M 0 0 0 0 112 120 13 5 src/pixiv/PixivSubscribe.artistsFailure.test.tsx
A M 0 0 0 0 170 315 146 1 src/pixiv/PixivSubscribe.artistsLoginExpired.test.tsx
A A 0 0 0 0 0 38 38 0 src/pixiv/PixivSubscribe.artistsPreviews.test.tsx
A M 0 0 0 0 195 197 6 4 src/pixiv/PixivSubscribe.artistsRegression.test.tsx
A M 0 0 0 0 297 322 29 4 src/pixiv/PixivSubscribe.fixtures.tsx
A M 0 0 0 0 321 360 40 1 src/pixiv/PixivSubscribe.race.test.tsx
A M 0 0 0 0 162 175 17 4 src/pixiv/PixivSubscribe.test.tsx
A M 0 0 0 0 321 566 256 11 src/pixiv/PixivTray.test.tsx
A M 0 0 0 0 148 148 2 2 src/pixiv/PixivUncollected.test.tsx
A M 0 0 0 0 170 241 75 4 src/pixiv/PixivWall.perf.test.tsx
A M 298 336 71 33 0 0 0 0 src/pixiv/PixivWall.tsx
A M 146 185 102 63 0 0 0 0 src/pixiv/PixivWallCard.tsx
A M 495 522 58 31 0 0 0 0 src/pixiv/PixivWallParts.tsx
A M 117 208 181 90 0 0 0 0 src/pixiv/Search.tsx
A A 0 0 0 0 0 138 138 0 src/pixiv/SearchFlight.test.tsx
A A 0 52 52 0 0 0 0 0 src/pixiv/SearchFlight.tsx
A M 43 83 55 15 0 0 0 0 src/pixiv/Status.tsx
A M 0 0 0 0 86 166 89 9 src/pixiv/SubscriptionCanvasFrame.test.tsx
A M 124 123 49 50 0 0 0 0 src/pixiv/SubscriptionCanvasFrame.tsx
A M 0 0 0 0 175 288 114 1 src/pixiv/SubscriptionsMain.swr.test.tsx
A M 137 154 18 1 0 0 0 0 src/pixiv/SubscriptionsMain.tsx
A M 95 123 66 38 0 0 0 0 src/pixiv/WallView.tsx
A A 0 79 79 0 0 0 0 0 src/pixiv/collectIntent.ts
A M 54 31 3 26 0 0 0 0 src/pixiv/collectedLedger.ts
A M 32 34 3 1 0 0 0 0 src/pixiv/libraryWrites.ts
A A 0 0 0 0 0 156 156 0 src/pixiv/pageSizes.test.ts
A M 75 112 69 32 0 0 0 0 src/pixiv/pageSizes.ts
A A 0 126 126 0 0 0 0 0 src/pixiv/paperFlight.ts
A M 146 48 20 118 0 0 0 0 src/pixiv/pixiv-card.css
A M 544 580 209 173 0 0 0 0 src/pixiv/pixiv.css
A M 0 0 0 0 17 88 80 9 src/pixiv/pixiv.styles.test.ts
A M 113 120 25 18 0 0 0 0 src/pixiv/pixivCardAdapter.tsx
A M 72 87 15 0 0 0 0 0 src/pixiv/pixivWallItems.ts
A A 0 73 73 0 0 0 0 0 src/pixiv/placeEmpty.tsx
A M 29 33 15 11 0 0 0 0 src/pixiv/selectionReporting.tsx
A M 0 0 0 0 123 147 30 6 src/pixiv/subscriptionCanvas.styles.test.ts
A M 376 455 303 224 0 0 0 0 src/pixiv/useCollect.ts
A A 0 0 0 0 0 101 101 0 src/pixiv/useCollectedPages.test.tsx
A A 0 129 129 0 0 0 0 0 src/pixiv/useCollectedPages.ts
A M 183 312 165 36 0 0 0 0 src/pixiv/useFeedback.ts
A M 73 73 2 2 0 0 0 0 src/pixiv/usePendingKeyAction.ts
A M 177 197 21 1 0 0 0 0 src/pixiv/usePixivFeed.ts
A M 158 79 38 117 0 0 0 0 src/pixiv/usePixivSeal.ts
A A 0 119 119 0 0 0 0 0 src/pixiv/usePixivSearch.ts
A M 125 156 47 16 0 0 0 0 src/pixiv/usePixivTray.ts
A M 87 88 1 0 0 0 0 0 src/pixiv/usePixivViewing.ts
A M 432 382 61 111 0 0 0 0 src/pixiv/useSubscriptions.ts
A M 0 0 0 0 100 118 19 1 src/pixiv/workState.test.ts
A M 126 143 22 5 0 0 0 0 src/pixiv/workState.ts
~~~

</details>

<details>
<summary>B 画师、订阅管理与罗盘 · 68 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
B A 0 0 0 0 0 384 384 0 src/App.artist-jump.test.tsx
B M 0 0 0 0 192 341 151 2 src/App.subscriptions.test.tsx
B M 0 0 0 0 128 147 20 1 src/ipc/useArtistDirectory.receipts.test.ts
B M 0 0 0 0 276 326 51 1 src/ipc/useArtistDirectory.test.ts
B M 142 147 56 51 0 0 0 0 src/pixiv/AccountPanel.tsx
B A 0 28 28 0 0 0 0 0 src/pixiv/ArtistAvatar.tsx
B A 0 102 102 0 0 0 0 0 src/pixiv/ArtistCard.tsx
B A 0 0 0 0 0 154 154 0 src/pixiv/ArtistCardFlight.test.tsx
B A 0 43 43 0 0 0 0 0 src/pixiv/ArtistCardFlight.tsx
B M 289 197 67 159 0 0 0 0 src/pixiv/ArtistDirectoryCard.tsx
B M 294 299 78 73 0 0 0 0 src/pixiv/ArtistHeroCard.tsx
B A 0 92 92 0 0 0 0 0 src/pixiv/ArtistIdentity.tsx
B A 0 0 0 0 0 268 268 0 src/pixiv/ArtistIndex.layout.test.tsx
B M 354 468 261 147 0 0 0 0 src/pixiv/ArtistIndex.tsx
B M 173 129 41 85 0 0 0 0 src/pixiv/ArtistsView.tsx
B M 38 29 6 15 0 0 0 0 src/pixiv/FollowButton.tsx
B M 404 465 120 59 0 0 0 0 src/pixiv/artist-directory.css
B D 73 0 0 73 0 0 0 0 src/pixiv/artistCovers.ts
B A 0 0 0 0 0 51 51 0 src/pixiv/artistWriteReceipt.test.ts
B A 0 38 38 0 0 0 0 0 src/pixiv/artistWriteReceipt.ts
B M 184 177 68 75 0 0 0 0 src/pixiv/compass/ArtistQuickTray.tsx
B A 0 0 0 0 0 19 19 0 src/pixiv/compass/CompassDock.icons.test.tsx
B M 0 0 0 0 177 175 5 7 src/pixiv/compass/CompassDock.selection.test.tsx
B M 0 0 0 0 342 447 111 6 src/pixiv/compass/CompassDock.test.tsx
B M 456 557 141 40 0 0 0 0 src/pixiv/compass/CompassDock.tsx
B A 0 0 0 0 0 201 201 0 src/pixiv/compass/CompassSearch.recent.test.tsx
B M 123 240 186 69 0 0 0 0 src/pixiv/compass/CompassSearch.tsx
B M 0 0 0 0 230 385 167 12 src/pixiv/compass/CompassTop.test.tsx
B M 391 510 209 90 0 0 0 0 src/pixiv/compass/CompassTop.tsx
B A 0 0 0 0 0 89 89 0 src/pixiv/compass/DirectoryPill.test.tsx
B M 384 390 75 69 0 0 0 0 src/pixiv/compass/DirectoryPill.tsx
B A 0 143 143 0 0 0 0 0 src/pixiv/compass/RecentSearches.tsx
B M 112 146 68 34 0 0 0 0 src/pixiv/compass/SelectionDock.tsx
B M 0 0 0 0 43 78 36 1 src/pixiv/compass/densityTier.test.ts
B M 30 94 68 4 0 0 0 0 src/pixiv/compass/densityTier.ts
B M 95 232 202 65 0 0 0 0 src/pixiv/compass/libraries.tsx
B A 0 0 0 0 0 89 89 0 src/pixiv/compass/libraryRows.test.tsx
B A 0 0 0 0 0 85 85 0 src/pixiv/compass/searchHistory.test.ts
B A 0 106 106 0 0 0 0 0 src/pixiv/compass/searchHistory.ts
B M 139 143 6 2 0 0 0 0 src/pixiv/compass/types.ts
B A 0 0 0 0 0 110 110 0 src/pixiv/compass/useHoldSweep.test.ts
B A 0 97 97 0 0 0 0 0 src/pixiv/compass/useHoldSweep.ts
B M 36 36 4 4 0 0 0 0 src/pixiv/compass/useHostBox.ts
B M 104 101 6 9 0 0 0 0 src/pixiv/pixiv-account.css
B M 102 148 62 16 0 0 0 0 src/pixiv/pixiv-artist.css
B M 303 469 177 11 0 0 0 0 src/pixiv/pixiv-dock.css
B M 0 0 0 0 126 130 6 2 src/pixiv/pixiv-dock.styles.test.ts
B M 397 394 35 38 0 0 0 0 src/pixiv/useArtistDirectoryControl.ts
B A 0 0 0 0 0 72 72 0 src/pixiv/useArtistDirectoryView.test.ts
B M 84 85 23 22 0 0 0 0 src/pixiv/useArtistDirectoryView.ts
B M 323 297 24 50 0 0 0 0 src/subscriptions/ArtistDialog.tsx
B M 0 0 0 0 313 393 97 17 src/subscriptions/ArtistSubscribe.test.tsx
B A 0 0 0 0 0 13 13 0 src/subscriptions/FirstRunDialog.test.tsx
B M 112 118 37 31 0 0 0 0 src/subscriptions/FirstRunDialog.tsx
B A 0 0 0 0 0 421 421 0 src/subscriptions/PixivSource.test.tsx
B A 0 240 240 0 0 0 0 0 src/subscriptions/PixivSource.tsx
B A 0 72 72 0 0 0 0 0 src/subscriptions/SourceParts.tsx
B M 122 157 58 23 0 0 0 0 src/subscriptions/SubscriptionSection.tsx
B M 0 0 0 0 196 198 3 1 src/subscriptions/SubscriptionSettings.test.tsx
B M 252 248 4 8 0 0 0 0 src/subscriptions/SubscriptionSettings.tsx
B M 0 0 0 0 30 51 21 0 src/subscriptions/SubscriptionsEmpty.test.tsx
B M 60 58 2 4 0 0 0 0 src/subscriptions/SubscriptionsEmpty.tsx
B A 0 26 26 0 0 0 0 0 src/subscriptions/WindowIsland.tsx
B A 0 225 225 0 0 0 0 0 src/subscriptions/artistJump.tsx
B M 318 248 55 125 0 0 0 0 src/subscriptions/artistOptions.tsx
B A 0 102 102 0 0 0 0 0 src/subscriptions/bookmarkMemory.ts
B M 46 42 0 4 0 0 0 0 src/subscriptions/rankingNames.ts
B M 158 82 13 89 0 0 0 0 src/subscriptions/subscriptions.css
~~~

</details>

<details>
<summary>C 订阅协议与数据 · 48 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
C M 103 159 67 11 0 41 41 0 crates/kinshoko-core/src/library/subscription_import.rs
C A 0 170 170 0 0 0 0 0 crates/kinshoko-core/src/library/subscription_import/upgrade.rs
C A 0 207 207 0 0 0 0 0 crates/kinshoko-core/src/library/subscription_import/work_tags.rs
C M 414 427 138 125 0 37 37 0 crates/kinshoko-core/src/library/subscription_move.rs
C A 0 94 94 0 0 56 56 0 crates/kinshoko-core/src/single_flight.rs
C M 153 184 32 1 268 331 63 0 crates/kinshoko-core/src/subscription/by_hand.rs
C M 221 220 50 51 0 0 0 0 crates/kinshoko-core/src/subscription/check/bookmarks.rs
C M 468 473 15 10 0 0 0 0 crates/kinshoko-core/src/subscription/check/mod.rs
C A 0 167 167 0 0 2 2 0 crates/kinshoko-core/src/subscription/image_artist.rs
C A 0 0 0 0 0 474 474 0 crates/kinshoko-core/src/subscription/image_artist/tests.rs
C A 0 2 2 0 0 0 0 0 crates/kinshoko-core/src/subscription/migrations/1054_bookmark_owner.sql
C M 259 261 2 0 0 0 0 0 crates/kinshoko-core/src/subscription/mod.rs
C M 191 245 89 35 87 136 89 40 crates/kinshoko-core/src/subscription/pace.rs
C M 451 470 34 14 14 29 14 0 crates/kinshoko-core/src/subscription/pixiv/account.rs
C M 0 0 0 0 448 491 43 0 crates/kinshoko-core/src/subscription/pixiv/account/tests.rs
C M 363 401 41 3 164 17 1 148 crates/kinshoko-core/src/subscription/pixiv/api.rs
C A 0 0 0 0 0 146 146 0 crates/kinshoko-core/src/subscription/pixiv/api/tests.rs
C M 398 438 59 19 2 2 0 0 crates/kinshoko-core/src/subscription/pixiv/browse.rs
C M 0 0 0 0 274 392 121 3 crates/kinshoko-core/src/subscription/pixiv/browse/tests.rs
C M 293 302 17 8 0 0 0 0 crates/kinshoko-core/src/subscription/pixiv/directory/rows.rs
C M 357 333 1 25 0 0 0 0 crates/kinshoko-core/src/subscription/pixiv/directory/runs.rs
C M 209 217 9 1 0 0 0 0 crates/kinshoko-core/src/subscription/pixiv/directory/subscriptions.rs
C M 0 0 0 0 419 439 23 3 crates/kinshoko-core/src/subscription/pixiv/directory/tests/writes.rs
C M 162 243 109 28 83 268 193 8 crates/kinshoko-core/src/subscription/pixiv/images.rs
C A 0 73 73 0 0 8 8 0 crates/kinshoko-core/src/subscription/pixiv/images/flights.rs
C M 116 133 23 6 54 75 23 2 crates/kinshoko-core/src/subscription/pixiv/parse.rs
C M 115 115 0 0 93 105 14 2 crates/kinshoko-core/src/subscription/pixiv/requests.rs
C M 0 0 0 0 47 49 6 4 crates/kinshoko-core/src/subscription/pixiv/test_server.rs
C M 460 474 27 13 2 2 0 0 crates/kinshoko-core/src/subscription/relocate.rs
C M 140 155 26 11 0 0 0 0 crates/kinshoko-core/src/subscription/relocate/movable.rs
C M 0 0 0 0 110 111 2 1 crates/kinshoko-core/src/subscription/relocate/tests.rs
C M 465 473 9 1 0 0 0 0 crates/kinshoko-core/src/subscription/store/collection.rs
C M 95 104 12 3 0 0 0 0 crates/kinshoko-core/src/subscription/store/failures.rs
C M 137 195 79 21 0 39 39 0 crates/kinshoko-core/src/subscription/store/listed.rs
C M 457 471 15 1 2 2 0 0 crates/kinshoko-core/src/subscription/store/mod.rs
C A 0 0 0 0 0 502 502 0 crates/kinshoko-core/tests/pixiv_tags.rs
C A 0 0 0 0 0 206 206 0 crates/kinshoko-core/tests/pixiv_tags/identity.rs
C M 0 0 0 0 458 959 508 7 crates/kinshoko-core/tests/subscription/bookmarks.rs
C M 0 0 0 0 556 556 1 1 crates/kinshoko-core/tests/subscription/mod.rs
C M 0 0 0 0 335 399 66 2 crates/kinshoko-core/tests/subscription/relocate.rs
C M 313 376 117 54 0 61 61 0 src-tauri/src/subscription/browse.rs
C M 0 0 0 0 327 648 324 3 src-tauri/src/subscription/command_event_tests.rs
C M 249 318 153 84 0 44 44 0 src-tauri/src/subscription/login.rs
C M 494 558 115 52 12 6 0 5 src-tauri/src/subscription/mod.rs
C M 138 137 12 13 0 0 0 0 src-tauri/src/subscription/relocate.rs
C M 222 234 21 9 0 0 0 0 src-tauri/src/subscription/roster.rs
C M 0 0 0 0 167 188 26 5 src-tauri/src/subscription/startup_tests.rs
C M 82 99 22 5 0 0 0 0 src/ipc/pixivBrowse.ts
~~~

</details>

<details>
<summary>D 墙与动效 · 114 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
D M 0 0 0 0 69 68 14 15 src/App.density.test.tsx
D M 0 0 0 0 89 92 3 0 src/ipc/workspaceBrowsePack.test.ts
D M 73 75 3 1 0 0 0 0 src/ipc/workspaceBrowsePack.ts
D A 0 65 65 0 0 0 0 0 src/library/TrashWall.tsx
D M 0 0 0 0 213 206 7 14 src/wall/DensityIsland.test.tsx
D M 136 127 21 30 0 0 0 0 src/wall/DensityIsland.tsx
D M 166 165 35 36 0 0 0 0 src/wall/FrozenDelete.tsx
D A 0 0 0 0 0 14 14 0 src/wall/HeldWall.styles.test.ts
D A 0 0 0 0 0 284 284 0 src/wall/HeldWall.test.tsx
D A 0 169 169 0 0 0 0 0 src/wall/HeldWall.tsx
D A 0 40 40 0 0 0 0 0 src/wall/PointPicker.tsx
D M 0 0 0 0 133 133 2 2 src/wall/Wall.arrows.test.tsx
D M 0 0 0 0 190 209 19 0 src/wall/Wall.contextmenu.test.tsx
D D 0 0 0 0 107 0 0 107 src/wall/Wall.header.test.tsx
D A 0 0 0 0 0 132 132 0 src/wall/Wall.marks.test.tsx
D M 0 0 0 0 291 352 67 6 src/wall/Wall.paging.test.tsx
D M 0 0 0 0 95 176 83 2 src/wall/Wall.placeholder.test.tsx
D A 0 0 0 0 0 391 391 0 src/wall/Wall.readFailure.test.tsx
D M 0 0 0 0 206 209 5 2 src/wall/Wall.reflow-hold.test.tsx
D A 0 0 0 0 0 311 311 0 src/wall/Wall.remove-focus.test.tsx
D M 0 0 0 0 495 519 42 18 src/wall/Wall.remove.test.tsx
D A 0 0 0 0 0 22 22 0 src/wall/Wall.results.fixtures.tsx
D M 0 0 0 0 274 330 64 8 src/wall/Wall.seal-fx.test.tsx
D M 0 0 0 0 204 405 221 20 src/wall/Wall.settle.test.tsx
D M 0 0 0 0 72 101 32 3 src/wall/Wall.stack-whole.test.tsx
D M 0 0 0 0 448 498 51 1 src/wall/Wall.stack.test.tsx
D M 0 0 0 0 53 53 3 3 src/wall/Wall.test.tsx
D M 522 565 177 134 0 0 0 0 src/wall/Wall.tsx
D M 0 0 0 0 97 106 12 3 src/wall/Wall.uiScale.test.tsx
D M 0 0 0 0 70 337 268 1 src/wall/Wall.workspace-anchor.test.tsx
D M 0 0 0 0 262 286 24 0 src/wall/Wall.workspace.test.tsx
D M 281 304 129 106 0 0 0 0 src/wall/WallCard.tsx
D M 168 261 147 54 0 0 0 0 src/wall/WallFloats.tsx
D A 0 54 54 0 0 0 0 0 src/wall/WallFolderPicker.tsx
D M 0 0 0 0 281 562 293 12 src/wall/WallMenu.test.tsx
D M 370 555 225 40 0 0 0 0 src/wall/WallMenu.tsx
D A 0 28 28 0 0 0 0 0 src/wall/WallReadNotice.tsx
D M 0 0 0 0 43 74 47 16 src/wall/cardstates.styles.test.ts
D M 0 0 0 0 367 379 12 0 src/wall/core/MasonryWall.selection.test.tsx
D M 521 573 65 13 0 0 0 0 src/wall/core/MasonryWall.tsx
D M 0 0 0 0 298 450 155 3 src/wall/core/MasonryWall.viewport.test.tsx
D M 0 0 0 0 80 81 1 0 src/wall/core/boundary.test.ts
D M 81 82 2 1 0 0 0 0 src/wall/core/index.ts
D M 0 0 0 0 133 200 67 0 src/wall/core/layout.test.ts
D M 443 479 47 11 0 0 0 0 src/wall/core/layout.ts
D M 0 0 0 0 32 42 11 1 src/wall/core/motion.test.ts
D M 38 107 76 7 0 0 0 0 src/wall/core/motion.ts
D M 219 233 22 8 0 0 0 0 src/wall/core/types.ts
D M 529 540 35 24 0 0 0 0 src/wall/core/useWallInteractions.ts
D M 377 308 157 226 0 0 0 0 src/wall/core/useWallReflow.ts
D M 326 345 37 18 0 0 0 0 src/wall/core/useWallViewport.ts
D A 0 136 136 0 0 0 0 0 src/wall/drop-slot.css
D M 161 162 13 12 0 0 0 0 src/wall/editFrozen.ts
D A 0 0 0 0 0 26 26 0 src/wall/exit/colors.test.ts
D A 0 77 77 0 0 0 0 0 src/wall/exit/colors.ts
D A 0 50 50 0 0 0 0 0 src/wall/exit/exit-fx.css
D A 0 0 0 0 0 467 467 0 src/wall/exit/exitFx.regressions.test.ts
D A 0 0 0 0 0 540 540 0 src/wall/exit/exitFx.test.ts
D A 0 121 121 0 0 0 0 0 src/wall/exit/exitFx.ts
D A 0 55 55 0 0 0 0 0 src/wall/exit/fade.ts
D A 0 243 243 0 0 0 0 0 src/wall/exit/geometry.ts
D A 0 7 7 0 0 0 0 0 src/wall/exit/index.ts
D A 0 0 0 0 0 208 208 0 src/wall/exit/neighbors.test.ts
D A 0 96 96 0 0 0 0 0 src/wall/exit/neighbors.ts
D A 0 238 238 0 0 0 0 0 src/wall/exit/peelGl.ts
D A 0 236 236 0 0 0 0 0 src/wall/exit/peelMesh.ts
D A 0 356 356 0 0 0 0 0 src/wall/exit/peelShaders.ts
D A 0 0 0 0 0 207 207 0 src/wall/exit/snapshot.test.ts
D A 0 114 114 0 0 0 0 0 src/wall/exit/snapshot.ts
D A 0 37 37 0 0 0 0 0 src/wall/exit/types.ts
D A 0 53 53 0 0 0 0 0 src/wall/exit/useWallExit.ts
D M 128 109 8 27 0 0 0 0 src/wall/imageSets.ts
D D 0 0 0 0 170 0 0 170 src/wall/mountedCardNode.test.ts
D D 178 0 0 178 0 0 0 0 src/wall/mountedCardNode.ts
D M 0 0 0 0 45 215 171 1 src/wall/noticeAnchor.test.ts
D A 0 0 0 0 0 147 147 0 src/wall/putInFolder.test.tsx
D A 0 64 64 0 0 0 0 0 src/wall/putInFolder.ts
D A 0 0 0 0 0 236 236 0 src/wall/removal.test.tsx
D A 0 63 63 0 0 0 0 0 src/wall/removal.ts
D M 0 0 0 0 24 26 5 3 src/wall/scrollCost.styles.test.ts
D A 0 79 79 0 0 0 0 0 src/wall/selectionPin.tsx
D M 0 0 0 0 112 128 19 3 src/wall/stackActions.test.tsx
D M 0 0 0 0 71 132 64 3 src/wall/useFrozenActions.test.tsx
D M 102 138 38 2 0 0 0 0 src/wall/useFrozenActions.tsx
D M 0 0 0 0 97 136 43 4 src/wall/useSealRelease.test.tsx
D M 214 138 56 132 0 0 0 0 src/wall/useSealRelease.ts
D M 146 103 74 117 0 0 0 0 src/wall/useTrayGhosts.ts
D M 0 0 0 0 61 62 1 0 src/wall/useWallActions.fixtures.tsx
D M 0 0 0 0 262 300 44 6 src/wall/useWallActions.test.tsx
D M 0 0 0 0 145 145 2 2 src/wall/useWallActions.trash.test.tsx
D M 336 374 50 12 0 0 0 0 src/wall/useWallActions.tsx
D M 136 165 80 51 0 0 0 0 src/wall/useWallHandle.ts
D M 291 348 173 116 0 0 0 0 src/wall/useWallPages.ts
D M 240 252 17 5 0 0 0 0 src/wall/useWallSelectAll.ts
D M 408 459 108 57 0 0 0 0 src/wall/wall-floats.css
D M 462 503 186 145 0 0 0 0 src/wall/wall.css
D A 0 0 0 0 0 91 91 0 src/wall/wallCardAdapter.test.ts
D A 0 128 128 0 0 0 0 0 src/wall/wallCardAdapter.ts
D M 19 54 37 2 0 0 0 0 src/wall/wallFocus.ts
D M 106 102 11 15 0 0 0 0 src/wall/wallInteractions.ts
D A 0 0 0 0 0 65 65 0 src/wall/wallResults.test.tsx
D A 0 95 95 0 0 0 0 0 src/wall/wallResults.ts
D M 172 203 46 15 0 0 0 0 src/wall/wallShared.ts
D M 0 0 0 0 52 80 30 2 src/workspace/WallEmptyAction.test.tsx
D M 48 115 70 3 0 0 0 0 src/workspace/WallEmptyAction.tsx
D M 0 0 0 0 136 128 6 14 src/workspace/browseResults.test.ts
D M 179 173 8 14 0 0 0 0 src/workspace/browseResults.ts
D M 59 67 10 2 0 0 0 0 src/workspace/frozenConsumers.ts
D A 0 0 0 0 0 114 114 0 src/workspace/useBrowseResults.test.tsx
D M 177 187 46 36 0 0 0 0 src/workspace/useBrowseResults.ts
D M 77 100 24 1 0 0 0 0 src/workspace/useWallChoice.ts
D A 0 0 0 0 0 18 18 0 src/workspace/useWallHost.test.ts
D M 27 46 32 13 0 0 0 0 src/workspace/useWallHost.ts
D M 95 88 48 55 0 0 0 0 src/workspace/wallFloatBar.ts
~~~

</details>

<details>
<summary>E 查看器 · 53 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
E M 0 0 0 0 306 461 156 1 src/App.viewer.test.tsx
E M 0 0 0 0 454 457 6 3 src/App.workspace-viewer-revision.test.tsx
E A 0 0 0 0 0 177 177 0 src/pixiv/DirectWorkViewer.inspector.test.tsx
E M 60 69 16 7 0 0 0 0 src/pixiv/DirectWorkViewer.tsx
E M 0 0 0 0 225 388 168 5 src/pixiv/PixivViewer.test.tsx
E M 0 0 0 0 243 361 129 11 src/pixiv/PixivViewer.transition.test.tsx
E M 139 210 90 19 0 0 0 0 src/pixiv/PixivViewer.tsx
E M 27 34 7 0 0 0 0 0 src/pixiv/pixiv-viewer.css
E M 252 268 34 18 0 0 0 0 src/pixiv/pixivViewerActions.tsx
E A 0 0 0 0 0 134 134 0 src/pixiv/pixivViewerSource.test.tsx
E M 165 206 66 25 0 0 0 0 src/pixiv/pixivViewerSource.tsx
E A 0 0 0 0 0 23 23 0 src/viewer/CropDock.test.tsx
E M 56 62 19 13 0 0 0 0 src/viewer/CropDock.tsx
E A 0 155 155 0 0 0 0 0 src/viewer/EyedropperLayer.tsx
E M 0 0 0 0 363 428 92 27 src/viewer/Viewer.desktop.test.tsx
E A 0 0 0 0 0 220 220 0 src/viewer/Viewer.eyedropper.test.tsx
E A 0 0 0 0 0 93 93 0 src/viewer/Viewer.grayscale.capture.test.tsx
E A 0 0 0 0 0 221 221 0 src/viewer/Viewer.grayscale.test.tsx
E M 0 0 0 0 139 154 15 0 src/viewer/Viewer.lifecycle.test.tsx
E M 0 0 0 0 152 245 101 8 src/viewer/Viewer.menu.test.tsx
E M 0 0 0 0 87 88 3 2 src/viewer/Viewer.mirror.test.tsx
E M 0 0 0 0 234 345 157 46 src/viewer/Viewer.overflow.test.tsx
E M 0 0 0 0 98 138 40 0 src/viewer/Viewer.switch.test.tsx
E M 0 0 0 0 415 553 141 3 src/viewer/Viewer.test.tsx
E M 278 357 161 82 0 0 0 0 src/viewer/Viewer.tsx
E M 0 0 0 0 130 150 20 0 src/viewer/Viewer.ux.test.tsx
E A 0 0 0 0 0 358 358 0 src/viewer/ViewerBar.test.tsx
E M 158 465 403 96 0 0 0 0 src/viewer/ViewerBar.tsx
E A 0 0 0 0 0 173 173 0 src/viewer/ViewerDock.test.tsx
E M 203 205 176 174 0 0 0 0 src/viewer/ViewerDock.tsx
E A 0 0 0 0 0 103 103 0 src/viewer/ViewerFlight.grayscale.test.tsx
E M 0 0 0 0 487 770 285 2 src/viewer/ViewerFlight.test.tsx
E M 381 237 193 337 0 0 0 0 src/viewer/ViewerFlight.tsx
E M 52 67 23 8 0 0 0 0 src/viewer/ViewerLayer.tsx
E M 337 446 134 25 0 0 0 0 src/viewer/ViewerParts.tsx
E A 0 0 0 0 0 117 117 0 src/viewer/ViewerRecovery.test.tsx
E A 0 31 31 0 0 0 0 0 src/viewer/ViewerRecovery.tsx
E M 176 359 246 63 0 0 0 0 src/viewer/ViewerShell.tsx
E M 0 0 0 0 87 136 50 1 src/viewer/crop.test.ts
E M 71 79 10 2 0 0 0 0 src/viewer/crop.ts
E M 90 92 4 2 0 0 0 0 src/viewer/stagePointer.ts
E M 46 61 47 32 0 0 0 0 src/viewer/tileAnchor.ts
E A 0 126 126 0 0 0 0 0 src/viewer/useEyedropper.ts
E M 119 121 27 25 0 0 0 0 src/viewer/useViewerGeometry.ts
E M 111 113 7 5 0 0 0 0 src/viewer/useViewerSource.ts
E M 86 103 18 1 0 0 0 0 src/viewer/useViewerStage.ts
E M 394 679 446 161 0 0 0 0 src/viewer/viewer.css
E A 0 0 0 0 0 44 44 0 src/viewer/viewerBar.styles.test.ts
E A 0 0 0 0 0 31 31 0 src/viewer/viewerReturn.styles.test.ts
E M 20 9 5 16 0 0 0 0 src/viewer/viewerTransition.ts
E M 85 102 40 23 0 0 0 0 src/workspace/LibraryViewer.tsx
E M 0 0 0 0 85 119 35 1 src/workspace/useViewerStep.test.ts
E M 56 68 20 8 0 0 0 0 src/workspace/useViewerStep.ts
~~~

</details>

<details>
<summary>F 截图与参考组界面 · 68 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
F A 0 0 0 0 0 135 135 0 src/App.pin-selection.test.tsx
F D 262 0 0 262 0 0 0 0 src/desktop/ActiveDeskCard.tsx
F M 0 0 0 0 331 492 183 22 src/desktop/CaptureHistoryPanel.actions.test.tsx
F M 0 0 0 0 307 666 371 12 src/desktop/CaptureHistoryPanel.collect.test.tsx
F M 0 0 0 0 164 173 10 1 src/desktop/CaptureHistoryPanel.fixtures.tsx
F M 0 0 0 0 269 417 158 10 src/desktop/CaptureHistoryPanel.test.tsx
F M 371 454 183 100 0 0 0 0 src/desktop/CaptureHistoryPanel.tsx
F M 179 198 23 4 0 0 0 0 src/desktop/CaptureMenus.tsx
F M 0 0 0 0 426 511 89 4 src/desktop/CaptureOverlay.test.tsx
F M 316 326 47 37 0 0 0 0 src/desktop/CaptureOverlay.tsx
F M 184 180 13 17 0 0 0 0 src/desktop/CapturePreview.tsx
F A 0 37 37 0 0 0 0 0 src/desktop/CaptureRecovery.tsx
F M 211 220 75 66 0 0 0 0 src/desktop/CaptureTile.tsx
F A 0 57 57 0 0 0 0 0 src/desktop/DeskGroupDays.tsx
F A 0 229 229 0 0 0 0 0 src/desktop/DeskGroupList.tsx
F D 154 0 0 154 0 0 0 0 src/desktop/DeskGroupMembers.tsx
F M 66 74 12 4 0 0 0 0 src/desktop/DeskGroupMenu.tsx
F A 0 169 169 0 0 0 0 0 src/desktop/DeskGroupPage.tsx
F A 0 33 33 0 0 0 0 0 src/desktop/DeskGroupRename.tsx
F A 0 0 0 0 0 180 180 0 src/desktop/DeskGroupSwitcher.test.tsx
F A 0 130 130 0 0 0 0 0 src/desktop/DeskGroupSwitcher.tsx
F D 0 0 0 0 370 0 0 370 src/desktop/DeskGroupsPanel.card.test.tsx
F A 0 0 0 0 0 268 268 0 src/desktop/DeskGroupsPanel.fixtures.tsx
F M 0 0 0 0 370 208 157 319 src/desktop/DeskGroupsPanel.more.test.tsx
F A 0 0 0 0 0 316 316 0 src/desktop/DeskGroupsPanel.page.test.tsx
F M 0 0 0 0 336 376 326 286 src/desktop/DeskGroupsPanel.test.tsx
F M 0 0 0 0 323 192 138 269 src/desktop/DeskGroupsPanel.tiles.test.tsx
F M 399 427 311 283 0 0 0 0 src/desktop/DeskGroupsPanel.tsx
F A 0 0 0 0 0 137 137 0 src/desktop/DeskLayout.test.tsx
F A 0 199 199 0 0 0 0 0 src/desktop/DeskLayout.tsx
F A 0 25 25 0 0 0 0 0 src/desktop/DesktopMenuWindow.tsx
F M 74 74 4 4 0 0 0 0 src/desktop/GroupNameForm.tsx
F A 0 71 71 0 0 0 0 0 src/desktop/MemberPicture.tsx
F A 0 122 122 0 0 0 0 0 src/desktop/MemberPlates.tsx
F M 0 0 0 0 435 590 267 112 src/desktop/PinMenu.test.tsx
F M 219 241 107 85 0 0 0 0 src/desktop/PinMenu.tsx
F A 0 224 224 0 0 0 0 0 src/desktop/PinMenuSlot.tsx
F M 589 377 13 225 0 0 0 0 src/desktop/capture-history.css
F M 0 0 0 0 177 147 24 54 src/desktop/capture-history.styles.test.ts
F M 131 288 193 36 0 0 0 0 src/desktop/capture.css
F M 70 88 30 12 0 0 0 0 src/desktop/captureGallery.ts
F M 0 0 0 0 158 173 15 0 src/desktop/captureSources.test.ts
F M 231 233 2 0 0 0 0 0 src/desktop/captureSources.ts
F M 517 671 481 327 0 0 0 0 src/desktop/desk-groups.css
F M 56 56 1 1 0 0 0 0 src/desktop/deskFocus.ts
F A 0 0 0 0 0 17 17 0 src/desktop/deskGroups.styles.test.ts
F M 16 23 9 2 0 0 0 0 src/desktop/groupLabel.ts
F A 0 47 47 0 0 0 0 0 src/desktop/groupMembers.ts
F M 0 0 0 0 88 103 16 1 src/desktop/openInKinshoko.test.tsx
F M 43 19 3 27 0 0 0 0 src/desktop/openInKinshoko.ts
F A 0 0 0 0 0 90 90 0 src/desktop/pinMenuQueue.test.ts
F A 0 60 60 0 0 0 0 0 src/desktop/pinMenuQueue.ts
F M 0 0 0 0 139 151 13 1 src/desktop/pixels.test.ts
F M 103 103 6 6 0 0 0 0 src/desktop/pixels.ts
F A 0 0 0 0 0 66 66 0 src/desktop/plateRows.test.ts
F A 0 71 71 0 0 0 0 0 src/desktop/plateRows.ts
F M 147 149 43 41 0 0 0 0 src/desktop/useCaptureActions.ts
F A 0 0 0 0 0 491 491 0 src/desktop/useCaptureCollect.memory.test.tsx
F M 190 311 175 54 0 0 0 0 src/desktop/useCaptureCollect.tsx
F M 232 237 40 35 0 0 0 0 src/desktop/useDeskGroupActions.ts
F M 0 0 0 0 63 123 69 9 src/desktop/useDeskGroupStarted.test.tsx
F M 42 46 16 12 0 0 0 0 src/desktop/useDeskGroupStarted.ts
F A 0 0 0 0 0 214 214 0 src/desktop/windowRecovery.test.tsx
F M 7 8 2 1 0 0 0 0 src/entries/capture.tsx
F M 7 7 2 2 0 0 0 0 src/entries/desktop-menu.tsx
F M 16 17 1 0 0 0 0 0 src/entries/desktop.css
F M 225 222 4 7 0 0 0 0 src/ipc/desktop.ts
F M 225 237 13 1 0 0 0 0 src/ipc/groups.ts
~~~

</details>

<details>
<summary>G 桌面数据与命令 · 63 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
G M 131 131 0 0 55 61 15 9 crates/kinshoko-core/src/capture_move/barrier.rs
G M 198 204 10 4 0 0 0 0 crates/kinshoko-core/src/capture_move/forward.rs
G M 164 145 2 21 0 0 0 0 crates/kinshoko-core/src/capture_move/journal.rs
G M 400 428 36 8 0 0 0 0 crates/kinshoko-core/src/capture_move/mod.rs
G M 116 117 3 2 0 0 0 0 crates/kinshoko-core/src/capture_move/prepare.rs
G M 321 337 30 14 0 61 61 0 crates/kinshoko-core/src/desktop/capture.rs
G M 350 327 0 23 0 0 0 0 crates/kinshoko-core/src/desktop/collect_receipt.rs
G M 208 287 89 10 0 0 0 0 crates/kinshoko-core/src/desktop/edge.rs
G M 279 271 0 8 0 0 0 0 crates/kinshoko-core/src/desktop/history/batch.rs
G D 90 0 0 90 0 0 0 0 crates/kinshoko-core/src/desktop/history/thumbs/flight.rs
G M 516 506 10 20 2 2 0 0 crates/kinshoko-core/src/desktop/history/thumbs/mod.rs
G M 163 166 4 1 18 58 42 2 crates/kinshoko-core/src/desktop/menu.rs
G M 172 236 64 0 133 133 0 0 crates/kinshoko-core/src/desktop/screenshot.rs
G M 82 78 5 9 0 0 0 0 crates/kinshoko-core/src/desktop/veil.rs
G M 132 132 1 1 0 0 0 0 crates/kinshoko-core/src/library/capture_move/local.rs
G M 381 335 2 48 0 0 0 0 crates/kinshoko-core/src/library/capture_move/mod.rs
G M 244 224 20 40 0 0 0 0 crates/kinshoko-core/src/library/capture_move/source.rs
G M 366 439 117 44 0 0 0 0 crates/kinshoko-core/src/library/capture_move/target.rs
G M 462 446 6 22 0 0 0 0 crates/kinshoko-core/src/reference_groups/captures.rs
G M 483 490 7 0 0 0 0 0 crates/kinshoko-core/src/reference_groups/desk.rs
G A 0 299 299 0 0 0 0 0 crates/kinshoko-core/src/reference_groups/desk/edge_layout.rs
G A 0 66 66 0 0 0 0 0 crates/kinshoko-core/src/reference_groups/desk/layers.rs
G M 61 62 1 0 0 0 0 0 crates/kinshoko-core/src/reference_groups/desk/opening.rs
G M 161 165 4 0 0 0 0 0 crates/kinshoko-core/src/reference_groups/desk/reopen.rs
G M 88 88 2 2 0 0 0 0 crates/kinshoko-core/src/reference_groups/desk/state.rs
G M 140 140 3 3 0 0 0 0 crates/kinshoko-core/src/reference_groups/error.rs
G M 277 284 9 2 0 0 0 0 crates/kinshoko-core/src/reference_groups/member.rs
G M 474 476 5 3 0 0 0 0 crates/kinshoko-core/src/reference_groups/mod.rs
G M 394 394 1 1 0 0 0 0 crates/kinshoko-core/src/reference_groups/package.rs
G M 230 271 70 29 0 0 0 0 crates/kinshoko-core/src/reference_groups/package/import.rs
G M 236 242 9 3 0 0 0 0 crates/kinshoko-core/src/reference_groups/resolve.rs
G M 134 180 63 17 0 0 0 0 crates/kinshoko-core/src/reference_groups/trash.rs
G M 74 74 1 1 0 0 0 0 crates/kinshoko-core/src/reference_groups/usage.rs
G M 0 0 0 0 286 427 147 6 crates/kinshoko-core/tests/capture_move/cross.rs
G M 0 0 0 0 217 219 13 11 crates/kinshoko-core/tests/capture_move/local.rs
G M 0 0 0 0 155 260 117 12 crates/kinshoko-core/tests/edge_hide.rs
G M 0 0 0 0 206 212 10 4 crates/kinshoko-core/tests/reference_group_capture_backup.rs
G M 0 0 0 0 491 490 0 1 crates/kinshoko-core/tests/reference_group_capture_links.rs
G M 0 0 0 0 145 170 25 0 crates/kinshoko-core/tests/reference_group_desk_reopen.rs
G A 0 0 0 0 0 594 594 0 crates/kinshoko-core/tests/reference_group_edge_layout.rs
G M 0 0 0 0 722 847 127 2 crates/kinshoko-core/tests/reference_group_package.rs
G M 0 0 0 0 320 347 27 0 crates/kinshoko-core/tests/reference_groups.rs
G M 0 0 0 0 300 298 0 2 crates/kinshoko-core/tests/support/group_package.rs
G M 218 226 37 29 60 88 28 0 src-tauri/src/desktop/capture/finish.rs
G M 444 493 98 49 0 0 0 0 src-tauri/src/desktop/capture/mod.rs
G M 216 245 30 1 37 62 25 0 src-tauri/src/desktop/capture/overlay.rs
G M 210 350 150 10 2 50 48 0 src-tauri/src/desktop/capture/session.rs
G M 0 0 0 0 418 487 77 8 src-tauri/src/desktop/capture/session/tests.rs
G M 231 249 18 0 0 30 30 0 src-tauri/src/desktop/capture/sources.rs
G M 230 302 102 30 51 162 111 0 src-tauri/src/desktop/clipboard.rs
G M 300 278 8 30 23 23 0 0 src-tauri/src/desktop/collect_commands.rs
G M 474 479 5 0 2 2 0 0 src-tauri/src/desktop/desk_commands.rs
G M 208 216 69 61 0 19 19 0 src-tauri/src/desktop/edge.rs
G M 172 173 2 1 204 215 11 0 src-tauri/src/desktop/events.rs
G M 9 40 35 4 0 0 0 0 src-tauri/src/desktop/exit.rs
G M 200 202 9 7 0 0 0 0 src-tauri/src/desktop/image_actions.rs
G M 277 362 109 24 59 88 32 3 src-tauri/src/desktop/menu.rs
G M 376 400 28 4 0 0 0 0 src-tauri/src/desktop/mod.rs
G M 189 197 25 17 0 2 2 0 src-tauri/src/desktop/move_commands.rs
G A 0 0 0 0 0 265 265 0 src-tauri/src/desktop/move_commands/tests.rs
G A 0 152 152 0 0 0 0 0 src-tauri/src/desktop/win32/front.rs
G M 328 377 51 2 2 10 8 0 src-tauri/src/desktop/win32/mod.rs
G M 0 0 0 0 249 291 42 0 src-tauri/src/desktop/win32/tests.rs
~~~

</details>

<details>
<summary>H 钉图平台与绘制 · 20 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
H M 313 345 36 4 0 14 14 0 crates/pin-render/src/renderer/draw.rs
H M 0 0 0 0 165 188 23 0 crates/pin-render/tests/offscreen/geometry.rs
H M 58 66 10 2 75 89 15 1 crates/pin-shell/src/displays.rs
H M 0 0 0 0 443 629 202 16 crates/pin-shell/src/fake.rs
H M 338 534 239 43 293 560 271 4 crates/pin-shell/src/keys.rs
H M 86 142 62 6 0 0 0 0 crates/pin-shell/src/lib.rs
H A 0 45 45 0 0 22 22 0 crates/pin-shell/src/order.rs
H M 114 182 70 2 109 181 72 0 crates/pin-shell/src/slots.rs
H A 0 338 338 0 0 81 81 0 crates/pin-shell/src/trace.rs
H M 136 138 2 0 0 0 0 0 crates/pin-shell/src/types.rs
H M 161 168 53 45 0 12 11 0 crates/pin-shell/src/windows/clock.rs
H M 241 264 24 1 27 37 10 0 crates/pin-shell/src/windows/foreground.rs
H A 0 94 94 0 0 94 94 0 crates/pin-shell/src/windows/hit.rs
H M 488 970 619 137 0 2 2 0 crates/pin-shell/src/windows/hook.rs
H A 0 0 0 0 0 237 237 0 crates/pin-shell/src/windows/hook/tests.rs
H M 77 155 91 13 73 111 49 11 crates/pin-shell/src/windows/input.rs
H M 546 744 329 129 0 28 26 0 crates/pin-shell/src/windows/mod.rs
H M 146 153 10 3 0 0 0 0 crates/pin-shell/src/windows/monitors.rs
H M 420 486 112 46 0 19 19 0 crates/pin-shell/src/windows/proc.rs
H M 226 308 105 23 0 46 46 0 crates/pin-shell/src/windows/window.rs
~~~

</details>

<details>
<summary>I 钉图编排与帧 · 44 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
I M 136 141 21 16 83 84 1 0 crates/kinshoko-core/src/desktop/frame/anim.rs
I M 87 107 51 31 101 114 14 1 crates/kinshoko-core/src/desktop/frame/group.rs
I M 154 155 2 1 324 343 19 0 crates/kinshoko-core/src/desktop/frame/plan.rs
I M 163 200 46 9 382 447 65 0 crates/kinshoko-core/src/desktop/frame/view.rs
I M 514 510 5 9 0 0 0 0 crates/kinshoko-core/src/desktop/pin.rs
I M 338 467 152 23 2 2 0 0 crates/kinshoko-core/src/desktop/pin_colour/mod.rs
I M 0 0 0 0 307 373 66 0 crates/kinshoko-core/src/desktop/pin_colour/tests.rs
I M 0 0 0 0 82 98 16 0 crates/kinshoko-core/tests/pin_geometry.rs
I M 0 0 0 0 174 175 4 3 crates/kinshoko-core/tests/pin_menu_window.rs
I M 90 113 28 5 0 0 0 0 src-tauri/src/desktop/pin_state.rs
I M 353 423 87 17 34 34 0 0 src-tauri/src/desktop/pins.rs
I M 391 410 23 4 2 2 0 0 src-tauri/src/desktop/pins/alignment/mod.rs
I M 0 0 0 0 276 310 34 0 src-tauri/src/desktop/pins/alignment/tests.rs
I M 365 372 17 10 163 233 70 0 src-tauri/src/desktop/pins/commands.rs
I A 0 308 308 0 0 14 14 0 src-tauri/src/desktop/pins/edge_layout.rs
I M 217 270 88 35 0 86 86 0 src-tauri/src/desktop/pins/menu_actions.rs
I M 131 220 110 21 0 46 46 0 src-tauri/src/desktop/pins/motion.rs
I M 203 239 60 24 2 2 0 0 src-tauri/src/desktop/pins/native/caption.rs
I M 0 0 0 0 122 203 81 0 src-tauri/src/desktop/pins/native/caption/tests.rs
I M 173 239 134 68 24 102 94 16 src-tauri/src/desktop/pins/native/courier.rs
I M 163 99 40 104 31 28 9 12 src-tauri/src/desktop/pins/native/diagnostics.rs
I M 98 100 7 1 146 175 25 0 src-tauri/src/desktop/pins/native/draw.rs
I M 184 277 121 28 2 2 0 0 src-tauri/src/desktop/pins/native/host.rs
I M 0 0 0 0 128 132 5 1 src-tauri/src/desktop/pins/native/host/tests.rs
I A 0 182 182 0 0 2 2 0 src-tauri/src/desktop/pins/native/inbox.rs
I A 0 0 0 0 0 182 182 0 src-tauri/src/desktop/pins/native/inbox/tests.rs
I M 154 407 270 17 2 58 56 0 src-tauri/src/desktop/pins/native/mod.rs
I M 497 706 242 27 16 31 10 1 src-tauri/src/desktop/pins/native/orchestra.rs
I M 64 65 2 1 0 0 0 0 src-tauri/src/desktop/pins/native/orchestra/device.rs
I M 155 332 218 40 0 4 3 0 src-tauri/src/desktop/pins/native/orchestra/frames.rs
I M 372 435 99 36 0 0 0 0 src-tauri/src/desktop/pins/native/orchestra/gesture.rs
I M 199 193 21 27 0 0 0 0 src-tauri/src/desktop/pins/native/orchestra/group.rs
I M 178 178 1 1 0 0 0 0 src-tauri/src/desktop/pins/native/orchestra/notices.rs
I M 354 463 204 95 6 222 216 0 src-tauri/src/desktop/pins/native/orchestra/screen.rs
I M 0 0 0 0 581 779 212 14 src-tauri/src/desktop/pins/native/orchestra/tests.rs
I M 0 0 0 0 311 338 29 2 src-tauri/src/desktop/pins/native/orchestra/tests/caption.rs
I M 0 0 0 0 112 159 47 0 src-tauri/src/desktop/pins/native/orchestra/tests/failures.rs
I M 0 0 0 0 332 1093 781 20 src-tauri/src/desktop/pins/native/orchestra/tests/frames.rs
I M 0 0 0 0 242 466 226 2 src-tauri/src/desktop/pins/native/orchestra/tests/group.rs
I M 0 0 0 0 162 253 91 0 src-tauri/src/desktop/pins/native/orchestra/tests/motion.rs
I M 0 0 0 0 261 345 85 1 src-tauri/src/desktop/pins/native/orchestra/tests/pointer.rs
I M 72 73 4 3 0 0 0 0 src-tauri/src/desktop/pins/native/port.rs
I M 443 561 173 55 59 127 69 1 src-tauri/src/desktop/pins/native/render.rs
I M 193 253 76 16 0 25 25 0 src-tauri/src/desktop/pins/opening.rs
~~~

</details>

<details>
<summary>J 通用控件与样式 · 129 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
J M 64 75 11 0 0 0 0 0 src/styles.css
J M 172 151 10 31 0 0 0 0 src/styles/base.css
J M 0 0 0 0 59 145 128 42 src/styles/focus.styles.test.ts
J M 0 0 0 0 195 239 44 0 src/styles/layers.styles.test.ts
J M 0 0 0 0 53 67 14 0 src/styles/motion.styles.test.ts
J A 0 0 0 0 0 139 139 0 src/styles/nativeVisualPolish.styles.test.ts
J M 0 0 0 0 70 234 171 7 src/styles/scales.styles.test.ts
J M 175 287 116 4 0 0 0 0 src/styles/tokens-materials.css
J M 240 337 126 29 0 0 0 0 src/styles/tokens.css
J M 0 0 0 0 116 376 275 15 src/styles/tokens.styles.test.ts
J A 0 0 0 0 0 56 56 0 src/ui/CardMarks.test.tsx
J A 0 112 112 0 0 0 0 0 src/ui/CardMarks.tsx
J M 111 147 40 4 0 0 0 0 src/ui/Checkbox.tsx
J A 0 0 0 0 0 61 61 0 src/ui/ChoiceGroup.test.tsx
J A 0 44 44 0 0 0 0 0 src/ui/ChoiceGroup.tsx
J M 0 0 0 0 310 354 45 1 src/ui/Combobox.test.tsx
J M 335 378 58 15 0 0 0 0 src/ui/Combobox.tsx
J M 0 0 0 0 185 174 72 83 src/ui/DialogHeight.test.tsx
J M 138 121 70 87 0 0 0 0 src/ui/DialogHeight.tsx
J M 0 0 0 0 186 402 220 4 src/ui/DialogShell.test.tsx
J M 152 196 58 14 0 0 0 0 src/ui/DialogShell.tsx
J A 0 0 0 0 0 26 26 0 src/ui/Disclosure.test.tsx
J A 0 27 27 0 0 0 0 0 src/ui/Disclosure.tsx
J M 0 0 0 0 152 205 53 0 src/ui/Dock.test.tsx
J M 287 302 30 15 0 0 0 0 src/ui/Dock.tsx
J M 0 0 0 0 51 56 5 0 src/ui/EmptyState.test.tsx
J M 32 36 7 3 0 0 0 0 src/ui/EmptyState.tsx
J A 0 0 0 0 0 389 389 0 src/ui/ErrorBoundary.test.tsx
J A 0 86 86 0 0 0 0 0 src/ui/ErrorBoundary.tsx
J A 0 0 0 0 0 173 173 0 src/ui/FluidList.test.tsx
J M 75 23 11 63 0 0 0 0 src/ui/FluidList.tsx
J M 96 96 3 3 0 0 0 0 src/ui/ImportButton.tsx
J M 53 44 5 14 0 0 0 0 src/ui/MediaCardFrame.tsx
J A 0 0 0 0 0 93 93 0 src/ui/Menu.test.tsx
J M 568 606 117 79 0 0 0 0 src/ui/Menu.tsx
J M 19 42 29 6 0 0 0 0 src/ui/Name.tsx
J A 0 0 0 0 0 35 35 0 src/ui/NameInput.test.tsx
J M 23 31 11 3 0 0 0 0 src/ui/NameInput.tsx
J A 0 0 0 0 0 59 59 0 src/ui/ObjectSummary.test.tsx
J A 0 59 59 0 0 0 0 0 src/ui/ObjectSummary.tsx
J A 0 0 0 0 0 28 28 0 src/ui/PathText.test.tsx
J A 0 13 13 0 0 0 0 0 src/ui/PathText.tsx
J A 0 0 0 0 0 131 131 0 src/ui/PickerField.test.tsx
J A 0 78 78 0 0 0 0 0 src/ui/PickerField.tsx
J A 0 0 0 0 0 116 116 0 src/ui/PickerPopover.test.tsx
J A 0 315 315 0 0 0 0 0 src/ui/PickerPopover.tsx
J A 0 0 0 0 0 83 83 0 src/ui/PointerMenu.test.tsx
J A 0 61 61 0 0 0 0 0 src/ui/Recovery.tsx
J A 0 0 0 0 0 55 55 0 src/ui/RetryNotice.test.tsx
J A 0 52 52 0 0 0 0 0 src/ui/RetryNotice.tsx
J A 0 12 12 0 0 0 0 0 src/ui/RiskNote.tsx
J A 0 0 0 0 0 328 328 0 src/ui/ScrollArea.test.tsx
J A 0 120 120 0 0 0 0 0 src/ui/ScrollArea.tsx
J M 0 0 0 0 72 123 60 9 src/ui/Segmented.test.tsx
J M 93 62 10 41 0 0 0 0 src/ui/Segmented.tsx
J A 0 0 0 0 0 28 28 0 src/ui/SegmentedControl.test.tsx
J A 0 71 71 0 0 0 0 0 src/ui/SegmentedControl.tsx
J M 88 91 23 20 0 0 0 0 src/ui/Select.tsx
J M 0 0 0 0 67 120 58 5 src/ui/SettingsList.test.tsx
J M 152 263 117 6 0 0 0 0 src/ui/SettingsList.tsx
J M 60 64 4 0 0 0 0 0 src/ui/Tip.tsx
J M 0 0 0 0 253 495 243 1 src/ui/Toast.test.tsx
J M 266 313 124 77 0 0 0 0 src/ui/Toast.tsx
J M 0 0 0 0 78 108 30 0 src/ui/WinCtrls.test.tsx
J M 140 145 13 8 0 0 0 0 src/ui/WinCtrls.tsx
J A 0 416 416 0 0 0 0 0 src/ui/card-marks.css
J A 0 0 0 0 0 165 165 0 src/ui/card-marks.styles.test.ts
J M 0 0 0 0 31 28 13 16 src/ui/checkbox.guard.test.ts
J A 0 0 0 0 0 78 78 0 src/ui/codeStyle.scan.ts
J A 0 0 0 0 0 190 190 0 src/ui/dialog-shell.styles.test.ts
J M 0 0 0 0 223 325 111 9 src/ui/dialogOrigin.test.ts
J M 251 155 87 183 0 0 0 0 src/ui/dialogOrigin.ts
J M 536 481 66 121 0 0 0 0 src/ui/dialogs-tasks.css
J M 244 259 114 99 0 0 0 0 src/ui/dialogs.css
J A 0 0 0 0 0 44 44 0 src/ui/disclosure.guard.test.ts
J M 50 62 12 0 0 0 0 0 src/ui/empty-state.css
J M 0 0 0 0 153 164 11 0 src/ui/empty-state.styles.test.ts
J A 0 0 0 0 0 214 214 0 src/ui/emptyState.guard.test.ts
J M 311 327 48 32 0 0 0 0 src/ui/fields.css
J M 0 0 0 0 19 77 58 0 src/ui/fields.styles.test.ts
J M 0 0 0 0 30 38 8 0 src/ui/followPlacement.test.ts
J M 27 27 2 2 0 0 0 0 src/ui/followPlacement.ts
J M 0 0 0 0 92 94 5 3 src/ui/headings.styles.test.ts
J M 0 0 0 0 105 219 123 9 src/ui/icons.guard.test.ts
J A 0 0 0 0 0 47 47 0 src/ui/icons.motion.test.tsx
J M 0 0 0 0 272 284 89 77 src/ui/l1-primitives.styles.test.ts
J M 0 0 0 0 200 171 6 35 src/ui/low-emphasis-buttons.styles.test.ts
J M 217 191 35 61 0 0 0 0 src/ui/media-card.css
J M 155 169 26 12 0 0 0 0 src/ui/menu.css
J M 42 37 0 5 0 0 0 0 src/ui/menu/timing.ts
J A 0 0 0 0 0 66 66 0 src/ui/motion.test.ts
J M 12 70 58 0 0 0 0 0 src/ui/motion.ts
J A 0 20 20 0 0 0 0 0 src/ui/nightTheme.ts
J M 0 0 0 0 43 44 2 1 src/ui/noEllipsis.styles.test.ts
J M 0 0 0 0 176 190 26 12 src/ui/note-error.styles.test.ts
J A 0 275 275 0 0 0 0 0 src/ui/paper-controls.css
J M 0 0 0 0 125 131 10 4 src/ui/popup.styles.test.ts
J A 0 0 0 0 0 409 409 0 src/ui/popupWizard.guard.test.ts
J A 0 0 0 0 0 358 358 0 src/ui/popupWizard.scan.test.ts
J A 0 0 0 0 0 849 849 0 src/ui/popupWizard.scan.ts
J A 0 7 7 0 0 0 0 0 src/ui/recovery.css
J A 0 9 9 0 0 0 0 0 src/ui/recoveryText.ts
J A 0 0 0 0 0 110 110 0 src/ui/retryNotice.guard.test.ts
J A 0 0 0 0 0 56 56 0 src/ui/retryNotice.styles.test.ts
J A 0 146 146 0 0 0 0 0 src/ui/scroll-area.css
J A 0 358 358 0 0 0 0 0 src/ui/scroll/engine.ts
J A 0 0 0 0 0 84 84 0 src/ui/scroll/geometry.test.ts
J A 0 67 67 0 0 0 0 0 src/ui/scroll/geometry.ts
J A 0 0 0 0 0 65 65 0 src/ui/scroll/probe.test.ts
J A 0 50 50 0 0 0 0 0 src/ui/scroll/probe.ts
J A 0 0 0 0 0 168 168 0 src/ui/scrollArea.styles.test.ts
J A 0 39 39 0 0 0 0 0 src/ui/segmentThumb.ts
J M 0 0 0 0 117 124 8 1 src/ui/settingsRow.styles.test.ts
J M 0 0 0 0 79 79 2 2 src/ui/subscriptions-shared.styles.test.ts
J A 0 0 0 0 0 23 23 0 src/ui/switch.styles.test.ts
J M 26 27 2 1 0 0 0 0 src/ui/text-select.css
J M 0 0 0 0 49 50 1 0 src/ui/text-select.styles.test.ts
J M 214 305 130 39 0 0 0 0 src/ui/toast.css
J M 0 0 0 0 55 193 155 17 src/ui/toast.styles.test.ts
J M 288 363 80 5 0 0 0 0 src/ui/token.css
J M 0 0 0 0 203 204 9 8 src/ui/token.styles.test.ts
J M 446 591 183 38 0 0 0 0 src/ui/ui-dock.css
J M 725 831 144 38 0 0 0 0 src/ui/ui.css
J A 0 0 0 0 0 46 46 0 src/ui/useCut.test.tsx
J A 0 15 15 0 0 0 0 0 src/ui/useCut.ts
J A 0 39 39 0 0 0 0 0 src/ui/useFoldPresence.ts
J M 44 2 2 44 0 0 0 0 src/ui/vendor/fluid/springs.ts
J M 609 110 97 596 0 0 0 0 src/ui/vendor/fluid/use-fluid-hover.ts
J A 0 0 0 0 0 168 168 0 src/ui/wizardParts.styles.test.ts
~~~

</details>

<details>
<summary>K 窗口与导航 · 114 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
K A 0 0 0 0 0 383 383 0 src/App.error-boundary.test.tsx
K M 0 0 0 0 29 50 23 2 src/App.startup-pages.test.tsx
K A 0 0 0 0 0 168 168 0 src/App.toast-undo-focus.test.tsx
K A 0 0 0 0 0 156 156 0 src/App.topbar-fold.test.tsx
K M 428 499 237 166 0 0 0 0 src/App.tsx
K M 162 162 2 2 0 0 0 0 src/RuntimeSupport.tsx
K M 53 57 7 3 0 0 0 0 src/entries/bootstrap.tsx
K M 0 0 0 0 256 307 54 3 src/keymap/KeymapRegistry.test.ts
K M 192 203 12 1 0 0 0 0 src/keymap/KeymapRegistry.ts
K A 0 0 0 0 0 74 74 0 src/keymap/destructiveRepeat.guard.test.ts
K M 19 22 4 1 0 0 0 0 src/keymap/escape.ts
K M 0 0 0 0 146 184 46 8 src/keymap/keydown.guard.test.ts
K M 13 20 9 2 0 0 0 0 src/keymap/overlay.ts
K M 363 457 97 3 0 0 0 0 src/keymap/registry.ts
K A 0 0 0 0 0 27 27 0 src/keymap/usePageKeymap.test.tsx
K M 29 27 6 8 0 0 0 0 src/keymap/usePageKeymap.ts
K A 0 173 173 0 0 0 0 0 src/library/FolderRow.tsx
K M 0 0 0 0 73 100 29 2 src/library/LibraryPicker.test.tsx
K M 347 372 177 152 0 0 0 0 src/library/LibraryPicker.tsx
K A 0 0 0 0 0 102 102 0 src/library/SidebarMenus.delete.test.tsx
K M 0 0 0 0 122 129 19 12 src/library/SidebarMenus.fixtures.tsx
K A 0 0 0 0 0 18 18 0 src/library/SidebarMenus.icons.test.tsx
K A 0 0 0 0 0 34 34 0 src/library/SidebarMenus.smart.test.tsx
K M 0 0 0 0 404 370 22 56 src/library/SidebarMenus.test.tsx
K A 0 28 28 0 0 0 0 0 src/library/SidebarNameInput.tsx
K M 387 470 249 166 0 0 0 0 src/library/SidebarPane.tsx
K A 0 0 0 0 0 36 36 0 src/library/WorkspacePane.draft.test.tsx
K M 0 0 0 0 74 75 2 1 src/library/WorkspacePane.fixtures.tsx
K M 0 0 0 0 73 143 71 1 src/library/WorkspacePane.fold.test.tsx
K A 0 0 0 0 0 138 138 0 src/library/WorkspacePane.frozen-drop.test.tsx
K M 0 0 0 0 44 224 186 6 src/library/WorkspacePane.motion.test.tsx
K M 0 0 0 0 172 230 80 22 src/library/WorkspacePane.scope.test.tsx
K M 0 0 0 0 331 455 136 12 src/library/WorkspacePane.test.tsx
K M 381 321 105 165 0 0 0 0 src/library/WorkspacePane.tsx
K M 136 173 53 16 0 0 0 0 src/library/WorkspacePaneRows.tsx
K M 392 415 73 50 0 0 0 0 src/library/folderDrag.ts
K A 0 0 0 0 0 159 159 0 src/library/folderDragMotion.test.ts
K M 89 102 43 30 0 0 0 0 src/library/folderDragMotion.ts
K M 25 26 1 0 0 0 0 0 src/library/folderDragRows.ts
K M 54 49 19 24 0 0 0 0 src/library/useFolded.ts
K M 49 120 112 41 0 0 0 0 src/library/useIndicatorSlide.ts
K A 0 0 0 0 0 57 57 0 src/library/useSpringFolders.test.tsx
K A 0 23 23 0 0 0 0 0 src/library/useSpringFolders.ts
K M 28 32 5 1 0 0 0 0 src/main.tsx
K A 0 0 0 0 0 52 52 0 src/settings/SettingsLoading.test.tsx
K A 0 30 30 0 0 0 0 0 src/settings/SettingsLoading.tsx
K M 0 0 0 0 134 155 28 7 src/settings/SettingsPanel.diagnostics.test.tsx
K M 0 0 0 0 29 29 1 1 src/settings/SettingsPanel.fixtures.ts
K M 0 0 0 0 288 289 3 2 src/settings/SettingsPanel.general.test.tsx
K A 0 0 0 0 0 149 149 0 src/settings/SettingsPanel.restore.test.tsx
K M 0 0 0 0 89 102 14 1 src/settings/SettingsPanel.tabs.test.tsx
K M 0 0 0 0 403 561 214 56 src/settings/SettingsPanel.test.tsx
K M 331 378 236 189 0 0 0 0 src/settings/SettingsPanel.tsx
K M 721 860 275 136 0 0 0 0 src/settings/settings.css
K M 120 146 86 60 0 0 0 0 src/shell/EmptyWorkspace.tsx
K A 0 59 59 0 0 0 0 0 src/shell/InspectorDetails.tsx
K A 0 0 0 0 0 198 198 0 src/shell/InspectorFrame.test.tsx
K A 0 119 119 0 0 0 0 0 src/shell/InspectorFrame.tsx
K M 0 0 0 0 82 91 10 1 src/shell/InspectorResizer.test.tsx
K A 0 71 71 0 0 0 0 0 src/shell/InspectorSize.tsx
K A 0 75 75 0 0 0 0 0 src/shell/MainSettingsDialog.tsx
K M 0 0 0 0 156 186 47 17 src/shell/Rail.test.tsx
K M 118 142 57 33 0 0 0 0 src/shell/Rail.tsx
K M 117 124 18 11 0 0 0 0 src/shell/RailIcons.tsx
K A 0 67 67 0 0 0 0 0 src/shell/RecoveryPage.tsx
K M 0 0 0 0 78 88 10 0 src/shell/StartupSplash.test.tsx
K M 225 231 8 2 0 0 0 0 src/shell/StartupSplash.tsx
K M 0 0 0 0 63 116 57 4 src/shell/WindowSheets.test.tsx
K M 64 78 32 18 0 0 0 0 src/shell/WindowSheets.tsx
K A 0 26 26 0 0 0 0 0 src/shell/WindowTopbar.tsx
K M 73 101 36 8 0 0 0 0 src/shell/frame.css
K A 0 428 428 0 0 0 0 0 src/shell/inspector-specimen.css
K M 137 136 0 1 0 0 0 0 src/shell/inspector-tags.css
K M 417 653 331 95 0 0 0 0 src/shell/inspector.css
K A 0 0 0 0 0 70 70 0 src/shell/inspector.styles.test.ts
K M 62 91 67 38 0 0 0 0 src/shell/page-swap.css
K A 0 0 0 0 0 65 65 0 src/shell/page-swap.styles.test.ts
K M 0 0 0 0 150 205 58 3 src/shell/paneFit.test.ts
K M 167 190 31 8 0 0 0 0 src/shell/paneFit.ts
K M 232 282 51 1 0 0 0 0 src/shell/rail.css
K A 0 7 7 0 0 0 0 0 src/shell/safeIntent.ts
K M 0 0 0 0 90 96 6 0 src/shell/safeLens.test.ts
K M 79 81 4 2 0 0 0 0 src/shell/safeLens.ts
K M 172 169 0 3 0 0 0 0 src/shell/sealbook.ts
K M 0 0 0 0 104 203 100 1 src/shell/sealfx.test.ts
K M 373 278 242 337 0 0 0 0 src/shell/sealfx.ts
K M 841 825 183 199 0 0 0 0 src/shell/sidebar.css
K A 0 0 0 0 0 29 29 0 src/shell/sidebarAlign.styles.test.ts
K A 0 43 43 0 0 0 0 0 src/shell/snugEnd.ts
K M 0 0 0 0 27 27 6 6 src/shell/sourcechip.styles.test.ts
K M 235 226 15 24 0 0 0 0 src/shell/topbar.css
K A 0 0 0 0 0 100 100 0 src/shell/useCaptureRequest.test.tsx
K M 44 24 3 23 0 0 0 0 src/shell/useCaptureRequest.ts
K M 0 0 0 0 82 126 49 5 src/shell/usePageSwap.test.ts
K M 48 62 26 12 0 0 0 0 src/shell/usePageSwap.ts
K M 0 0 0 0 187 94 74 167 src/shell/usePanelSlide.test.tsx
K M 94 32 28 90 0 0 0 0 src/shell/usePanelSlide.ts
K A 0 19 19 0 0 0 0 0 src/shell/useReferenceNavigation.ts
K A 0 0 0 0 0 55 55 0 src/shell/useSafeMode.intent.test.tsx
K M 64 72 33 25 0 0 0 0 src/shell/useSafeMode.ts
K M 0 0 0 0 80 80 2 2 src/shell/useShellSettings.density.test.ts
K M 0 0 0 0 65 89 27 3 src/shell/useShellSettings.test.ts
K M 270 273 6 3 0 0 0 0 src/shell/useShellSettings.ts
K M 195 243 117 69 0 0 0 0 src/shell/welcome.css
K M 0 0 0 0 76 161 89 4 src/shell/windowSheets.styles.test.ts
K M 0 0 0 0 14 124 112 2 src/workspace/LibraryWorkspace.scope.test.ts
K M 486 653 411 244 0 0 0 0 src/workspace/LibraryWorkspace.tsx
K A 0 0 0 0 0 56 56 0 src/workspace/SidebarDrag.test.tsx
K A 0 116 116 0 0 0 0 0 src/workspace/WorkspacePanes.tsx
K M 119 101 50 68 0 0 0 0 src/workspace/WorkspaceSidebar.tsx
K M 178 379 264 63 0 0 0 0 src/workspace/WorkspaceTopbar.tsx
K A 0 0 0 0 0 172 172 0 src/workspace/useReferenceRequest.test.tsx
K M 46 83 55 18 0 0 0 0 src/workspace/useReferenceRequest.ts
K D 56 0 0 56 0 0 0 0 src/workspace/useWorkspacePanes.ts
~~~

</details>

<details>
<summary>L 选择与详情 · 37 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
L A 0 0 0 0 0 184 184 0 src/App.inspector-note.test.tsx
L A 0 0 0 0 0 241 241 0 src/App.inspector-states.test.tsx
L M 0 0 0 0 191 203 13 1 src/App.inspector.fixtures.tsx
L M 0 0 0 0 414 426 14 2 src/App.inspector.test.tsx
L M 0 0 0 0 338 410 74 2 src/App.selection-across-libraries.frozen.test.tsx
L M 0 0 0 0 142 143 8 7 src/App.selection-across-libraries.test.tsx
L M 0 0 0 0 50 230 180 0 src/App.selection-tray.test.tsx
L A 0 99 99 0 0 0 0 0 src/library/FactRows.tsx
L A 0 107 107 0 0 0 0 0 src/library/ImageFacts.tsx
L A 0 0 0 0 0 351 351 0 src/library/ImageLook.test.tsx
L A 0 247 247 0 0 0 0 0 src/library/ImageLook.tsx
L A 0 20 20 0 0 0 0 0 src/library/InspectorFit.tsx
L A 0 0 0 0 0 112 112 0 src/library/InspectorNote.discard.test.tsx
L A 0 222 222 0 0 0 0 0 src/library/InspectorNote.tsx
L M 0 0 0 0 315 552 262 25 src/library/SelectionBar.test.tsx
L M 269 333 94 30 0 0 0 0 src/library/SelectionBar.tsx
L A 0 185 185 0 0 0 0 0 src/library/SelectionFolderPicker.tsx
L A 0 0 0 0 0 228 228 0 src/library/SelectionPanel.note-races.test.tsx
L A 0 0 0 0 0 39 39 0 src/library/SelectionPanel.note.fixtures.tsx
L M 0 0 0 0 332 321 37 48 src/library/SelectionPanel.note.test.tsx
L A 0 0 0 0 0 89 89 0 src/library/SelectionPanel.safe-mode.test.tsx
L M 0 0 0 0 156 156 10 10 src/library/SelectionPanel.switching.test.tsx
L M 0 0 0 0 344 370 110 84 src/library/SelectionPanel.test.tsx
L M 471 249 120 342 0 0 0 0 src/library/SelectionPanel.tsx
L A 0 16 16 0 0 0 0 0 src/library/inspectorActions.ts
L A 0 110 110 0 0 0 0 0 src/library/inspectorNoteDrafts.ts
L M 46 87 61 20 0 0 0 0 src/library/selection.css
L A 0 18 18 0 0 0 0 0 src/library/useSelectionOverview.ts
L A 0 0 0 0 0 18 18 0 src/workspace/InspectorAcross.test.tsx
L A 0 56 56 0 0 0 0 0 src/workspace/InspectorAcross.tsx
L M 32 32 1 1 0 0 0 0 src/workspace/InspectorEmpty.tsx
L A 0 121 121 0 0 0 0 0 src/workspace/InspectorIdle.tsx
L M 153 215 166 104 0 0 0 0 src/workspace/WorkspaceInspector.tsx
L A 0 0 0 0 0 34 34 0 src/workspace/inspectorCards.test.ts
L A 0 66 66 0 0 0 0 0 src/workspace/inspectorCards.ts
L M 0 0 0 0 189 248 63 4 src/workspace/useWorkspaceInspector.test.ts
L M 239 227 65 77 0 0 0 0 src/workspace/useWorkspaceInspector.ts
~~~

</details>

<details>
<summary>M 镜像与广播 · 41 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
M M 192 217 35 10 159 187 28 0 src-tauri/src/window_events.rs
M M 36 53 22 5 0 0 0 0 src/desktop/desktopMirrors.ts
M M 0 0 0 0 375 607 232 0 src/ipc/backendMirror.test.ts
M M 251 288 78 41 0 0 0 0 src/ipc/backendMirror.ts
M M 0 0 0 0 218 376 169 11 src/ipc/commandError.test.ts
M M 212 511 340 41 0 0 0 0 src/ipc/commandError.ts
M M 0 0 0 0 199 255 114 58 src/ipc/handwrittenMirror.guard.test.ts
M M 11 39 28 0 0 0 0 0 src/ipc/invoke.ts
M M 303 313 30 20 0 0 0 0 src/ipc/shell.ts
M M 0 0 0 0 177 349 229 57 src/ipc/stateEvents.test.ts
M M 191 212 107 86 0 0 0 0 src/ipc/stateEvents.ts
M A 0 0 0 0 0 87 87 0 src/ipc/useBackendMirror.test.tsx
M M 102 122 22 2 0 0 0 0 src/ipc/useBackendMirror.ts
M A 0 54 54 0 0 0 0 0 src/ipc/usePendingRequest.ts
M M 63 52 4 15 0 0 0 0 src/library/imageTagsMirror.ts
M M 0 0 0 0 258 301 44 1 src/library/tagCatalogMirrors.test.ts
M D 2 0 0 2 0 0 0 0 src/library/tagCatalogMirrors.ts
M M 0 0 0 0 66 170 106 2 src/library/workspaceDirectoriesMirror.test.ts
M M 44 142 106 8 0 0 0 0 src/library/workspaceDirectoriesMirror.ts
M M 206 207 14 13 0 0 0 0 src/state/artistDirectory.ts
M A 0 63 63 0 0 0 0 0 src/state/colors.ts
M M 71 97 29 3 0 0 0 0 src/state/desk.ts
M A 0 0 0 0 0 14 14 0 src/state/eagleSmartFolders.test.ts
M A 0 67 67 0 0 0 0 0 src/state/eagleSmartFolders.ts
M A 0 0 0 0 0 23 23 0 src/state/imageSetTags.test.ts
M M 121 198 78 1 0 0 0 0 src/state/library.ts
M A 0 7 7 0 0 0 0 0 src/state/pinDiagnostics.ts
M M 44 67 26 3 0 0 0 0 src/state/search.ts
M M 113 139 44 18 0 0 0 0 src/state/settings.ts
M A 0 9 9 0 0 0 0 0 src/state/sharePackage.ts
M A 0 0 0 0 0 76 76 0 src/state/smartFolders.test.ts
M A 0 110 110 0 0 0 0 0 src/state/smartFolders.ts
M M 116 107 9 18 0 0 0 0 src/state/subscriptions.ts
M M 186 179 19 26 0 0 0 0 src/state/tagCatalog.ts
M A 0 0 0 0 0 92 92 0 src/state/tagging.test.ts
M M 58 79 28 7 0 0 0 0 src/state/tagging.ts
M M 26 34 8 0 0 0 0 0 src/state/update.ts
M M 0 0 0 0 29 153 124 0 src/subscriptions/subscriptionListMirror.test.ts
M M 92 150 82 24 0 0 0 0 src/subscriptions/subscriptionListMirror.ts
M M 44 15 3 32 0 0 0 0 src/subscriptions/subscriptionPreviewsMirror.ts
M D 7 0 0 7 0 0 0 0 src/workspace/workspaceStatusMirror.ts
~~~

</details>

<details>
<summary>N 外围混合接线 · 43 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
N M 221 313 132 40 0 20 20 0 crates/kinshoko-core/src/diagnostics/log_event.rs
N M 307 248 22 81 7 7 0 0 crates/kinshoko-core/src/diagnostics/mod.rs
N M 308 406 107 9 21 21 0 0 crates/kinshoko-core/src/diagnostics/run_log.rs
N M 94 110 17 1 0 0 0 0 crates/kinshoko-core/src/diagnostics/timing.rs
N M 396 437 66 25 0 0 0 0 crates/kinshoko-core/src/shortcuts.rs
N A 0 37 37 0 0 0 0 0 crates/kinshoko-core/src/shortcuts/game.rs
N M 99 86 3 16 0 0 0 0 crates/kinshoko-core/src/ui_scale.rs
N M 121 122 1 0 53 58 6 1 crates/kinshoko-core/src/workspace/browse/pack.rs
N M 177 204 32 5 0 0 0 0 crates/kinshoko-core/src/workspace/browse/page.rs
N M 344 436 107 15 0 0 0 0 crates/kinshoko-core/src/workspace/browse/result.rs
N M 167 169 9 7 0 0 0 0 crates/kinshoko-core/src/workspace/browse/result/frozen.rs
N M 112 148 36 0 0 0 0 0 crates/kinshoko-core/src/workspace/image_access.rs
N M 174 353 190 11 0 0 0 0 crates/kinshoko-core/src/workspace/image_read.rs
N M 147 150 3 0 2 2 0 0 crates/kinshoko-core/src/workspace/wall_index/chunk.rs
N M 68 74 8 2 0 0 0 0 src-tauri/src/app_notice.rs
N M 263 296 35 2 0 0 0 0 src-tauri/src/command_registry.rs
N M 205 200 2 7 34 34 0 0 src-tauri/src/commands.rs
N M 207 220 14 1 98 98 0 0 src-tauri/src/diagnostics.rs
N M 28 28 2 2 0 0 0 0 src-tauri/src/file_drop.js
N M 141 173 61 29 60 118 78 20 src-tauri/src/file_drop.rs
N M 175 226 79 28 0 0 0 0 src-tauri/src/lib.rs
N M 16 16 0 0 71 72 1 0 src-tauri/src/library/selection_commands.rs
N M 87 127 51 11 199 291 94 2 src-tauri/src/library/thumbnails.rs
N M 530 589 60 1 6 6 0 0 src-tauri/src/library/workspace.rs
N M 122 127 5 0 0 0 0 0 src-tauri/src/library/workspace/frozen_delete.rs
N M 189 211 60 38 68 340 272 0 src-tauri/src/run_log.rs
N M 342 451 132 23 0 11 11 0 src-tauri/src/shell.rs
N A 0 108 108 0 0 2 2 0 src-tauri/src/shell/game_watch.rs
N A 0 0 0 0 0 175 175 0 src-tauri/src/shell/game_watch/tests.rs
N A 0 0 0 0 0 429 429 0 src-tauri/src/shell/game_watch/tests/delivery.rs
N M 51 102 52 1 37 102 65 0 src-tauri/src/shell/window_state.rs
N M 101 155 104 50 223 133 75 165 src-tauri/src/shell/windows_autostart.rs
N M 169 195 27 1 30 49 19 0 src-tauri/src/ui_text.rs
N A 0 169 169 0 0 0 0 0 src/colors/Trays.tsx
N A 0 102 102 0 0 0 0 0 src/colors/useWallPick.tsx
N M 252 291 40 1 0 0 0 0 src/ipc.ts
N M 0 0 0 0 286 584 306 8 src/ipc/fileDrop.test.ts
N M 99 199 148 48 0 0 0 0 src/ipc/fileDrop.ts
N M 335 378 48 5 0 0 0 0 src/ipc/workspace.ts
N A 0 54 54 0 0 0 0 0 src/library/usePalette.ts
N M 0 0 0 0 116 129 13 0 src/startupGate.test.ts
N M 94 100 6 0 0 0 0 0 src/startupGate.ts
N M 26 31 6 1 0 0 0 0 src/startupTiming.ts
~~~

</details>

<details>
<summary>O 文案与生成物 · 37 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
O A 0 8 8 0 0 0 0 0 src/bindings/DeskLayoutPreview.ts
O A 0 3 3 0 0 0 0 0 src/bindings/DeskLayoutResult.ts
O M 47 51 4 0 0 0 0 0 src/bindings/GroupMember.ts
O A 0 3 3 0 0 0 0 0 src/bindings/LayoutAction.ts
O M 30 34 4 0 0 0 0 0 src/bindings/PinMenu.ts
O M 41 42 4 3 0 0 0 0 src/bindings/PixivWork.ts
O A 0 9 9 0 0 0 0 0 src/bindings/SelectionOverview.ts
O A 0 11 11 0 0 0 0 0 src/bindings/SelectionTag.ts
O A 0 14 14 0 0 0 0 0 src/bindings/WorkTag.ts
O M 23 23 1 1 0 0 0 0 src/bindings/WorkspaceCard.ts
O M 13 18 6 1 0 0 0 0 src/bindings/WorkspacePage.ts
O M 61 58 0 3 0 0 0 0 src/bindings/commands/desktop.ts
O M 24 31 7 0 0 0 0 0 src/bindings/commands/pins.ts
O M 97 99 5 3 0 0 0 0 src/bindings/commands/subscription.ts
O M 83 97 14 0 0 0 0 0 src/bindings/commands/workspace.ts
O M 0 0 0 0 267 317 69 19 src/i18n/desktop.en.test.tsx
O M 46 55 12 3 0 0 0 0 src/i18n/locales/en/common.ts
O M 41 48 9 2 0 0 0 0 src/i18n/locales/en/compass.ts
O M 178 202 34 10 0 0 0 0 src/i18n/locales/en/desktop.ts
O A 0 15 15 0 0 0 0 0 src/i18n/locales/en/errors/render.ts
O M 90 84 19 25 0 0 0 0 src/i18n/locales/en/errors/shell.ts
O M 71 123 58 6 0 0 0 0 src/i18n/locales/en/inspector.ts
O M 63 64 1 0 0 0 0 0 src/i18n/locales/en/shell.ts
O M 393 443 65 15 0 0 0 0 src/i18n/locales/en/subscriptions.ts
O M 48 51 5 2 0 0 0 0 src/i18n/locales/en/viewer.ts
O M 103 134 37 6 0 0 0 0 src/i18n/locales/en/wall.ts
O M 45 54 13 4 0 0 0 0 src/i18n/locales/zh-CN/common.ts
O M 35 42 9 2 0 0 0 0 src/i18n/locales/zh-CN/compass.ts
O M 173 198 34 9 0 0 0 0 src/i18n/locales/zh-CN/desktop.ts
O A 0 11 11 0 0 0 0 0 src/i18n/locales/zh-CN/errors/render.ts
O M 85 81 19 23 0 0 0 0 src/i18n/locales/zh-CN/errors/shell.ts
O M 67 120 61 8 0 0 0 0 src/i18n/locales/zh-CN/inspector.ts
O M 61 62 1 0 0 0 0 0 src/i18n/locales/zh-CN/shell.ts
O M 347 394 64 17 0 0 0 0 src/i18n/locales/zh-CN/subscriptions.ts
O M 45 48 5 2 0 0 0 0 src/i18n/locales/zh-CN/viewer.ts
O M 84 110 31 5 0 0 0 0 src/i18n/locales/zh-CN/wall.ts
O M 0 0 0 0 123 123 1 1 src/i18n/subscriptions.en.test.tsx
~~~

</details>

<details>
<summary>P 外部验证 · 47 个文件</summary>

~~~text
组 状态 生产旧 新 加 删 测试旧 新 加 删 路径
P A 0 0 0 0 0 136 136 0 benchmarks/wall/density.mjs
P A 0 0 0 0 0 190 190 0 benchmarks/wall/density.tsx
P M 0 0 0 0 359 361 6 4 e2e/button-material.mjs
P D 0 0 0 0 119 0 0 119 e2e/image-sets-418.fixture.mjs
P D 0 0 0 0 499 0 0 499 e2e/image-sets-418.mjs
P M 0 0 0 0 388 406 24 6 e2e/viewer-zoom-perf.mjs
P M 0 0 0 0 33 33 2 2 e2e/viewer.helpers.mjs
P M 0 0 0 0 44 48 5 1 e2e/viewer.import.mjs
P M 0 0 0 0 314 316 7 5 e2e/viewer.mjs
P M 0 0 0 0 327 279 59 107 scripts/captureHistory.layout.test.mjs
P A 0 0 0 0 0 121 121 0 scripts/cardMarks.layout.test.mjs
P D 0 0 0 0 180 0 0 180 scripts/deskCard.layout.test.mjs
P A 0 0 0 0 0 152 152 0 scripts/deskGroupPage.layout.test.mjs
P A 0 0 0 0 0 172 172 0 scripts/floatClearance.fixture.tsx
P A 0 0 0 0 0 298 298 0 scripts/floatClearance.rendered.test.mjs
P A 0 0 0 0 0 88 88 0 scripts/inspectorFit.fixture.tsx
P A 0 0 0 0 0 251 251 0 scripts/inspectorFit.rendered.test.mjs
P A 0 0 0 0 0 199 199 0 scripts/inspectorHeader.rendered.test.mjs
P A 0 0 0 0 0 309 309 0 scripts/inspectorMulti.fixture.tsx
P A 0 0 0 0 0 625 625 0 scripts/inspectorMulti.rendered.test.mjs
P A 0 0 0 0 0 188 188 0 scripts/inspectorPixiv.panels.tsx
P D 0 0 0 0 266 0 0 266 scripts/inspectorRating.rendered.test.mjs
P A 0 0 0 0 0 314 314 0 scripts/inspectorSpecimen.rendered.test.mjs
P M 0 0 0 0 86 86 1 1 scripts/perf/capture-sources.html
P M 0 0 0 0 86 57 3 32 scripts/perf/capture-timing-capture.mjs
P M 0 0 0 0 29 28 1 2 scripts/perf/capture-timing-summary.mjs
P M 0 0 0 0 389 405 33 17 scripts/perf/capture-timing.mjs
P M 0 0 0 0 136 165 131 102 scripts/pinMenu.layout.test.mjs
P M 0 0 0 0 177 105 10 82 scripts/viewerDock.fixture.tsx
P M 0 0 0 0 222 171 121 172 scripts/viewerDock.rendered.test.mjs
P A 0 0 0 0 0 230 230 0 scripts/visualPolish.rendered.test.mjs
P M 0 0 0 0 129 133 4 0 src/i18n/mainWindow.en.test.tsx
P M 0 0 0 0 67 68 1 0 src/i18n/mainWindow.inspector.en.test.tsx
P M 0 0 0 0 133 145 12 0 src/i18n/mainWindow.library.en.test.tsx
P M 0 0 0 0 261 268 8 1 src/test/backend.ts
P M 0 0 0 0 47 37 0 10 src/test/commandContract.test.ts
P A 0 0 0 0 0 13 13 0 src/test/fileDrop.ts
P A 0 0 0 0 0 74 74 0 src/test/jsxTags.ts
P A 0 0 0 0 0 43 43 0 src/test/offscreenImage.ts
P A 0 0 0 0 0 67 67 0 src/test/picker.ts
P M 0 0 0 0 248 291 44 1 src/test/platform.ts
P A 0 0 0 0 0 34 34 0 src/test/rejectStateListen.ts
P A 0 0 0 0 0 4 4 0 src/test/settingsPanel.ts
P M 0 0 0 0 38 42 4 0 src/test/setup.ts
P M 0 0 0 0 32 32 2 2 src/test/stateChanged.ts
P A 0 0 0 0 0 4 4 0 src/test/subscriptionsPage.ts
P M 0 0 0 0 557 564 8 1 tools/pin-frame-check/src/app.rs
~~~

</details>
