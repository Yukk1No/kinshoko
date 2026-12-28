# 截图历史｜收藏两张，只存下一张

**保留现在的浏览态。只改批量收藏的结果提示。** 画师要把两张色调不同的参考留给同一张画。第一次收藏后，界面左边写“已选 1”，右边写“已收藏 1 张”。两处的“1”指向不同的图。原型把这批的成功数、没存下的张数和原因放在一起。剩下那张补存成功后，旧提示自行收起。

[逐图总览](overview.html)　[复现与合成断言摘要](REPLAY.md)　[四个文件的完整差异](history.patch)　[原型源码](../../../src/desktop/useCaptureCollect.tsx#L48)

| 原版，最上面只有成功 | 选用版，一次说清结果 |
| --- | --- |
| [![日间改前](before/wide-detail.png)](before/wide.png) | [![日间改后](after/wide-detail.png)](after/wide.png) |
| [![夜间改前](before/small-detail.png)](before/small.png) | [![夜间改后](after/small-detail.png)](after/small.png) |

上面四张是 Chromium 从视窗右下角直接截的局部，点击看全窗。[日间原局部](before/wide-detail.png) / [原型](after/wide-detail.png)　[夜间原局部](before/small-detail.png) / [原型](after/small-detail.png)。全部截图均为设备像素 2×，未拼接、重绘或标注。

## 最值得改的一处

**先看图，再决定要不要把两张都留下。** 在 [1280×800 日间](before/select.png)，按住 Ctrl 点第一张日落，再点第三张红日。右上勾和粉色外圈标出两张，第二张色条左下角的钉子与图库标记仍可辨认。点左下“已选 2”右侧的收藏。给同一批模拟第一张成功、第三张失败。

1. **画面确有遗漏。** [原版](before/wide.png)左边日落新增图库标记，红日仍有外圈。右下只露出成功提示和后一条的上沿。要把指针从左下移到右下[悬停展开](before/expanded.png)，或等前面一条退场，才看得到“无法写入图库”。这是反馈先后问题。底层选择和传出的 ID 都正确，不能据此认定有错存或丢图。
2. **补存后还会误报。** 不改选择，第二次点收藏只发出 `s3`。等带“换位置”的成功提示退场，[原版的旧失败](returns-before/23-later.png)又出现，这时已没有选中图。两张都已成功，界面却让人想再操作一次。模拟失败用来进入这一状态，旧提示的叠放和退出来自真实组件。
3. **原型处理同一条反馈的出现和退出。** [改后](after/wide.png)第一行写“已收藏 1 张，1 张没存下”，原因在下一行，最后才是可公开的位置。[补存](after/retry.png)沿用原来的入口，只在同一图库、同一文件夹的后续成功回执覆盖这批所有未完成 ID 时收起旧提示。[等 8.6 秒后](returns-after/23-later.png)画面恢复干净。没有增加确认框、批量重试按钮或自动重发。

| 我用来取舍的标准 | 看图后的判断 |
| --- | --- |
| 画师看得懂 | 原版容易把右下对号理解为这次全做完。也试过“已收藏 1 / 2 张”，读起来像进度。选用版把两种结果写全，在 640×480 仍是一行。 |
| 操作顺手 | 可以沿着第三张外圈找到要处理的图，不必展开堆叠。等待时还能改选，因而提示只陈述本批结果，不能承诺“已选的都是失败项”。[晚到的回执](returns-after/22-late.png)里本批两张已存，后加的色条仍选中。 |
| 图像与节奏 | [原版夜间](before/small.png)更矮。[原型夜间](after/small.png)右边从三行变四行，约多占 18 CSS px。长图库名换成两行，原因留在上面，未压住左栏图片和操作条。提示会挡到右侧图片墙一角。日常浏览、单张成功和多选外圈保持原样。 |

### 证据与执行位置

基线 `41a40afc7d9dd808114535515678c30e6657e065`。原版 [useCaptureCollect.tsx 第 59–81 行](https://github.com/Yukk1No/kinshoko/blob/41a40afc7d9dd808114535515678c30e6657e065/src/desktop/useCaptureCollect.tsx#L59-L81) 先发失败，再发成功。[Toast.tsx 第 82–91 行](../../../src/ui/Toast.tsx#L82)决定错误常驻、普通成功约 5 秒、带操作约 8 秒。[toast.css 第 4–5、41–79 行](../../../src/ui/toast.css#L41)规定旧提示只露出 8 px。三入口的选择收尾均走 [CaptureHistoryPanel.tsx 第 118–130 行](../../../src/desktop/CaptureHistoryPanel.tsx#L118)。

**改动与删除清单**　只动 [useCaptureCollect.tsx 第 48、60–104 行](../../../src/desktop/useCaptureCollect.tsx#L60)、[中文](../../../src/i18n/locales/zh-CN/desktop.ts#L159)和[英文](../../../src/i18n/locales/en/desktop.ts#L158)的 `desktop.history.partlyCollected`，以及[同模块测试](../../../src/desktop/CaptureHistoryPanel.collect.test.tsx#L227)。去掉同一批先报失败再报成功的分支。未删文件。只在该面板存活期间记提示编号、目标和未完成 ID，关闭提示即释放。首个失败原因仍经 `errorText`，跳过也计入没存下的张数。受保护的摘要不写位置。另有警告仍按原规则逐条提示。

**回归与可逆性**　新断言放在原实现上，收藏组 20 项中 5 项失败。第一版能说明部分成功，补存后收尾的新断言仍失败。完成后截图历史定向检查 **98/98**。没有改接口、数据、保存目标记忆、快捷键、业务流程或共享控件。只回退源码提交 `0d411476`，或在原型上反向应用 [history.patch](history.patch)，即可恢复旧提示。原型无迁移，无需回滚资料库。

## 从名单到反悔

以下为我逐张查看 2× PNG 后的判断。画师意图是操作假设，未做真人访谈。坐标均为 CSS 像素。编号对应总览。

**01–05　查看后收藏一张**　[静止](audit/01-rest.png)时，左栏从 x=56 开始，宽 248，图片左缘 x=66 和“今天”对齐。横图、色条、竖图的节奏比统一裁切更利于认构图。只有色条左下留下两个状态图标。我会保留这份留白。[悬停](audit/02-hover.png)后右上勾、右下四个操作出现，删除在最左并有分隔。主体提示“钉住”。第一次用时，右端下箭头也可能被理解为下载，先点图想看大图的人会钉上桌面。这属于预期风险。

我点击卡片底条的双箭头[查看大图](audit/03-view.png)，按 Esc 回到第一张，再从卡片点[收藏](audit/04-collected.png)。右下写出“工作参考 / 未归类”。点[换位置](audit/05-move.png)，在文件夹输入“背景”并按 Enter，确认后收到目标 L1/F3 的移动请求。原图查看区仍露出左栏，右上动作有钉住、复制、删除，未提供独立收藏按钮。没有增改查看器。见 [CaptureTile.tsx 第 73–81、115–197 行](../../../src/desktop/CaptureTile.tsx#L73) 和 [CapturePreview.tsx 第 77–127 行](../../../src/desktop/CapturePreview.tsx#L77)。

**06–08、18–19　指定图库、重试、取消**　[单张右键](audit/06-menu.png)把“收藏”和“收藏到…”上下并列，后一项先选位置。小窗的[失败对话框](audit/07-denied.png)还保留日落缩略图、11:35、1080 × 675 和两个字段，错误紧挨字段下方，底部两键都能点。长图库名在“动作”后截断，若两个名字前缀相同，确认前容易犹豫。[再点收藏](audit/08-long.png)使用同一个请求编号和 L2/G3，完整位置换行可见。[整次请求失败](edges/18-direct-error.png)则在提示右端点“重试”。第一张有键盘焦点、指针落在第二张时两条卡片操作条都会出现。已收藏的色条可从卡片“再收藏到…”按 Esc 取消，也可从[右键](edges/19-again.png)再次选位置。不同入口刻意区分直存、另选位置和移动本次收藏。

**09–13、20　等待读取和存到参考组**　[加载](audit/09-loading.png)是暗色占位，[读取失败](audit/10-readerror.png)在左上显示原因和重试，点击后回到名单。[空态](audit/11-empty.png)才出现框选入口。F1 仅是样例键名。按当前产品规则，点图[钉住](audit/12-pin.png)即把截图放进桌面上的参考组，空桌面第一张会开新组。已钉住时可提到最前，另有“再钉一张”。这条路没有选组或另存弹窗，也不同于把图收藏进资料库。Space [看图](audit/13-view.png)再按一次回原卡，未额外钉住。[两张的菜单](edges/20-batch.png)明确写张数，批量钉住按名单顺序发出两个请求。这里只核对了模拟 IPC 和角标。依据为 [术语第 142 行](../../ui-system/interface-terms.md#L142)、[词汇表第 142、152、179 行](../../../GLOSSARY.md#L142)和 [pin_capture 第 148–215 行](../../../src-tauri/src/desktop/pins/commands.rs#L148)。

**14–17、21　多选、删除、撤销**　点日落右上勾，Shift+↓ 两次。[已选三张](audit/14-three.png)的黄圈连续，小窗下方 y=420–460 的操作条盖住红日水面和部分下沿，尚能看见勾和主体。按 Delete 后[焦点移到第四张](audit/15-delete.png)，角标从 10 变 7，右边说明桌面钉图会保留。弯箭头能撤销。[撤销失败](audit/16-undo-error.png)后仍可点同一图标，使用原令牌，[十张恢复](audit/17-restored.png)。长按 Delete 未连删。再单击 Backspace 删下一张时，只能撤销后一批。指针停在撤销上，模拟时钟越过回执的 8 秒硬截止后按钮消失。空白处右键[清理未收藏](edges/21-clean.png)保留已收藏和状态未知两张，撤销后回到十张。

## 两件留作独立验证的事

- **键盘功能风险**　相同的两张、Delete、第一次撤销报错、再点弯箭头、等 1.15 秒、按空格。[对照摘要](edges/run.json)的 `focus-control` 分别是立即返回时 `BODY → BODY / 0` 和延迟 480 ms 时 `s1 → SECTION / 1`。前者没有打开大图。线索在 [useCaptureActions.ts 第 60–103 行](../../../src/desktop/useCaptureActions.ts#L60) 和 [deskFocus.ts 第 24–52 行](../../../src/desktop/deskFocus.ts#L24)，恢复时若提示按钮还持有焦点，面板会先让开。具体竞态尚未在 Windows 证明。建议先用实际事件时序复核，要求不抢走已转到别处的焦点。共享焦点代码未动。
- **视觉取舍**　第三张图片底部被浮条遮住，紧凑栏还会将“已选 1”压成[单独的数字](after/compact.png)。可以在后续独立试验里仅给多选时的聚焦目标留出滚动边距，对照 Shift+↑↓ 和鼠标滚动，避免为此给每张图添加常驻字条。见 [CaptureHistoryPanel.tsx 第 273–282 行](../../../src/desktop/CaptureHistoryPanel.tsx#L273) 和 [capture-history.css 第 296–374 行](../../../src/desktop/capture-history.css#L296)。此次未改布局。

## 入口核对

统计单位是截图名单中能独立发起动作的控件或快捷键，菜单键与鼠标打开同一菜单算一项，按单张和成批分开。只计下表的意图，未把通用查看器内部工具、复制和原生窗口并入分母。

| 意图 | checked / total | 入口、对象和结果 |
| --- | --- | --- |
| 批量收藏 | **3 / 3** | 操作条直存、选中卡右键收藏、选中卡右键收藏到…。均用 s1+s3，失败只剩 s3。前两项由记忆定位置，后一项确认 L2/G3。[宽](before/wide.png) / [窄栏](before/compact.png) / [选位置](before/destination.png) |
| 单张收藏 | 5 / 5 | 未收藏卡片底条、右键直存、右键选位置，已收藏底条打开后取消、右键再收藏。确认前取消没有写入。 |
| 查看大图 | 3 / 3 | 卡片底条、右键、Space。Esc 或 Space 返回原卡。 |
| 钉到参考组 | 7 / 7 | 点主体、Enter、右键钉住、提到最前、再钉一张、批量操作条、批量菜单。复制一份用 `duplicate`，其余用 `recallOrPin`。 |
| 删除和清理 | 9 / 9 | 单张底条、单张菜单，批量操作条、批量菜单，单张与多选的 Delete/Backspace 各两种，空白菜单清理。 |
| 失败与反悔 | 5 / 5 | 读取重试、直存重试、对话框原位重试、成功后换位置、删除或清理后的撤销。整次重试沿用编号，补存剩余项是新的操作。 |
| 外部收藏请求 | 0 / 1 | 原生钉图送来的 `collect` 请求只读代码和跑已有单测，未从原生窗口发起。 |

删除键与退格键在 [registry.ts 第 355–360 行](../../../src/keymap/registry.ts#L355) 为同一动作。另一次让指针停在 s2，焦点留在 s1。单张 Delete 只发出 s1，多选 Backspace 只发出 s1、s2。第六张[图库状态未知](keys/24-disabled.png)时，悬停灰色箭头说明原因，点击没有发出写请求。其余入口对应 [CaptureMenus.tsx 第 46–196 行](../../../src/desktop/CaptureMenus.tsx#L46)、[CaptureHistoryPanel.tsx 第 183–220、257–352、423–435 行](../../../src/desktop/CaptureHistoryPanel.tsx#L183)、[IPC 第 181–214 行](../../../src/ipc/desktop.ts#L181)。未实测范围和结构化摘要见 [复现说明](REPLAY.md)。
