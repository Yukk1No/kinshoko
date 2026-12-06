# 首个本地版本的验收约定

2026-10-05。来源：[#4 确定首个本地版本的验收样本与指标](https://github.com/Yukk1No/kinshoko/issues/4) 的第十一轮访谈（Q44～Q67，记录见 [alignment.md](../discovery/alignment.md#第十一轮已确认)）；桌面钉图一节按第十二轮（Q68～Q73）修订，内容分级与安全模式一节按第十四轮（Q97～Q111）修订。图片还原度与近似查找两节按 [#9](https://github.com/Yukk1No/kinshoko/issues/9) 新增（2026-10-06）。本文供 [#6](https://github.com/Yukk1No/kinshoko/issues/6)、[#7](https://github.com/Yukk1No/kinshoko/issues/7)、[#8](https://github.com/Yukk1No/kinshoko/issues/8) 等原型使用，不是实现规格；表中数值均为尚未实测的假设，原型结果可以修正，修正前后两版都要保留。

## 验收原则

- **客观门槛与定性反馈分开。** 能复现的项目写成门槛，跑之前确定；交互体验由画师试用给出定性反馈，作为迭代输入，不作通过与否的判断。
- **交互体验先按最佳实践做，再迭代。** 项目没有测试用户群体，首版不对找参考时间或体验做定量验收。画师找参考的方式是筛选后浏览、看到合适的再选取，“找到一张图花多久”不作指标。
- **只记录的项目不设门槛。** 后台耗时、容量等数据照实记录，用于后续比较与规格。
- **每份结论分三档：** 可用／需改进／尚未验证，并写明依据与仍未覆盖的部分。

## 硬件与环境基线

| 项目 | 约定 |
|---|---|
| 验收机器 | 画师实际绘画的电脑：AMD 独显、单显示器、绘王数位板、优动漫。CPU、内存、GPU 型号、分辨率与系统缩放在首次试用时记录 |
| 降级档 | 同一台机器强制 CPU 推理；没有独显时允许体验降级，例如换较小模型或打标较慢 |
| 开发机 | 用于反复运行与 100%／150% 缩放复测，结果不作验收依据 |
| GPU 路线 | 产品只走 ONNX Runtime + DirectML／Windows ML。ZLUDA 等 CUDA 兼容层不进产品，可作个人机器的附加实验 |

## 样本

- 来源为 pixiv 等站点的公开作品，以及构造的 Eagle 样本；覆盖不足时再补画师电脑中的小批真实素材（Q44）。
- 规模 200～300 张，覆盖单人／多人、头像／全身、遮挡、线稿、厚涂、灰度、复杂光照、局部裁切、极长图、透明图，以及常用发色、发长、齐刘海与中分。
- 另含 R-18 作品，用于分级验收，由发起者自行下载。R-18 真值只用 pixiv 的 R-18 标记，不再区分 questionable 与 explicit（2026-10-04 修订，原约定为约 30 张并由下载者分两档）。
- 图片不能再分发，仓库只提交[样本清单](sample-manifest.schema.json)：作品 ID、页码、SHA-256、覆盖维度、pixiv 作者标签和 R-18 标记。原图放在仓库外，或放在已忽略的 `samples/` 目录，由脚本按清单校验。
- 不做人工标签标注。pixiv 作者标签与 R-18 标记作为免费的弱真值。
- 社区贡献者按同一清单格式建立自己的样本；跨机器结果只比较流程，不比较数值。
- Eagle 样本在画师电脑的 Eagle 中构造：一图多文件夹、标签、URL、备注、区域评论，以及两个资料库含相同原图。

### 首批全年龄样本（2026-10-04）

[sample-manifest.pixiv.json](sample-manifest.pixiv.json) 记录 238 张，用 `python scripts/samples/fetch_pixiv.py` 按清单下载并校验到 `samples/pixiv/`。

- 质量：主要取自最近 12 周的 pixiv 周榜。排行榜标签稀疏的维度（刘海、多人、半身、线稿、灰度、中分、极长图），从标签搜索的热门作品和带 `1000users入り`／`5000users入り` 标签的作品补齐。每张收藏数 ≥ 1000，中位数约 5200。
- 过滤：全年龄、非 AI 生成（pixiv 未标 AI 且作者标签不含 `AIイラスト`；早于 pixiv AI 标注的作品按非 AI 处理），每位作者一张，多页作品取第 1 页。
- 校准集按作品 ID 的哈希固定划出约 20%。
- 其中 28 张是 pixiv 标为敏感（`sl` ≥ 4）的全年龄作品，覆盖维度含 `sensitive`，作分级测试中“敏感但非 R-18”的样本。未登录时作品接口不给原图地址，脚本改用 `/pages` 接口取得。
- R-18 子集由发起者手动下载 14 张，保留 pixiv 文件名（`<作品ID>_p<页码>.<扩展名>`，允许作品 ID 后带 `-<哈希>`），放入 `samples/pixiv-r18/`，运行 `python scripts/samples/import_r18.py` 生成 [sample-manifest.pixiv-r18.json](sample-manifest.pixiv-r18.json)。分级门槛只用 R-18 标记，不需要作者标签。
- 透明图未从 pixiv 取得，后续以自制图补充。

## 导入与数据保护（#8）

客观门槛，全部通过才算可用：

- 约定字段清单上的每一项往返后完全一致；字段清单由 #8 提交，发起者评审。
- 原文件 SHA-256 在导入、备份、恢复、组包往返后一致。
- 一次写入中断和一次部分失败都能按 Q38 重试：保留成功项，不重复创建记录。
- 备份范围按 Q43 计算，A/B、B/C 关联链结果可核对。

只记录：导入、备份、恢复耗时，备份容量。

画师反馈：恢复后浏览确认素材与参考组都在。

### 选定结果（2026-10-06）

- **门槛全部通过**：在画师电脑上用 Eagle 真实写出的库检查，44/44 项通过。样本是主库 2126 项中的 300 张；检查程序与结果见 [PR #37](https://github.com/Yukk1No/kinshoko/pull/37) 和 [#8](https://github.com/Yukk1No/kinshoko/issues/8)。
- **画师确认**：恢复后的图片显示正常，参考组的局部正确。
- **字段保留清单**：已由发起者评审，见 `prototype/storage-roundtrip/字段保留清单.md`。
  - **收集时间**：用 `btime`，没有时退回 `modificationTime`，再没有时用导入时间。字段含义按名称推断，未经 Eagle 界面核实。
  - **回收站**：首次导入时，回收站里的图用 `deletedTime` 作为本库的删除时间。
  - **主色**：`palettes` 首版只保存，不解析。
- **Eagle 版本**：画师用的是 Eagle **1.8.2**，字段结构与公开的 4.0 格式基本一致。
  - 首版支持 1.8.x 与 4.x；
  - 不按 `applicationVersion` 拒绝导入，按字段是否存在来解析；
  - 枚举条目以 `images/` 目录为准，不信 `mtime.json` 的计数。
- **移出首版验收**：区域评论的坐标基准。画师的库里没有区域评论；这类数据仍原样保存并往返。

## 自动标签与内容分级（#6）

模型选型跟随社区：默认 PixAI，WD SwinV2 v3 作后备。#6 回答“PixAI 能否在验收机器上以可接受的方式运行”，不再证明哪个模型最好。2026-10-04 修订：PixAI v1.0 已发布，默认改为 v1.0 的社区 ONNX，结果见下文“选定结果”。

1. **首个实验**：使用 PixAI 认可、无门禁的 [DeepGHS ONNX](https://huggingface.co/deepghs/pixai-tagger-v0.9-onnx)（见[标签模型调查](../research/tagger-model-comparison.md)），在 AMD 显卡上用 DirectML 运行；核对与 CPU 结果一致，确认没有算子静默回落 CPU。该 ONNX 在 DirectML 上无法正确运行时，GPU 档先用 WD 官方 ONNX，PixAI 只在 CPU 档提供。实验以 [打标探测程序](https://github.com/Yukk1No/kinshoko/tree/v1.2.0-beta.4/tools/tagger-probe/README.md) 在验收机器上运行。PixAI v0.9 只输出一般与角色标签，没有内容分级；当时计划同时运行 WD SwinV2 v3 取得分级。改用 v1.0 后分级来源见“选定结果”。
2. **选定条件**：能运行、分级达标、对照报告没有明显问题时选定 PixAI；否则退到 WD；两者都不满足时回到 [#9](https://github.com/Yukk1No/kinshoko/issues/9)。

### 选定结果（2026-10-04）

- **默认模型**：PixAI v1.0 FP16（[Mexes 社区 ONNX](https://huggingface.co/Mexes/pixai-tagger-v1.0-onnx-fp32-fp16-int8)，固定版本），在本机改写为分块注意力后用 DirectML 运行。原版在 4 GB 显卡上显存溢出（约 14 秒一张），分块后结果与原版一致，显存峰值约 1.6 GB。验收机器（RX 6500 XT 4 GB）上约 2.75 秒一张，238 张未出错，没有计算密集算子回落 CPU。
- **分级来源**：使用 PixAI v1.0 自带的 `rating` 输出，不再另跑 WD。
- **模型切换**：设置中允许用户切换模型，并注明各模型的显存需求。候选与需求以探测结果为准：v1.0 FP16 约 1.6 GB 显存；v1.0 FP32 约 3.1 GB 显存（4 GB 显卡上超出系统额度，不可用）；没有独显时 v1.0 FP32 在 CPU 上约 29 秒一张、约 4.6 GB 内存，WD 约 1.2 秒一张。
- **门槛结论：达标**。开发机上 v1.0 对 14 张 R-18 检出 12 张。未检出的 146794587_p0 与 148019241_p0 最高类为 sensitive（0.71、0.80），发起者复核后确认这两页本身只是擦边程度；pixiv 的 R-18 标记针对整个作品而非单页，因此不计为漏判，按 12/12 视为达标（2026-10-04）。后续扩充 R-18 样本时，以单页内容为准复核正例。
- **暂缓项**：画师逐条查询反馈、打标期间优动漫是否卡顿，这两项暂定为默认可接受，不阻碍开发；之后有机会再补测，结果补记于此（2026-10-04）。#6 据此关闭。

客观门槛：

| 项目 | 假设门槛 | 依据 |
|---|---|---|
| 分级漏判 | 正例为带 pixiv R-18 标记的样本；模型判为 questionable 或 explicit 即算检出。召回率 ≥ 95%；首批仅 14 张时等于全部检出（13/14 ≈ 93%），结果只作初步证据。复核为单页擦边的作品（清单覆盖维度 `r18-page-borderline`）不计入正例，首批按 12 张单页正例判定 | 漏判会让 R-18 图在安全模式下露出；宁可多模糊 |

只记录：

- 发色、发型等标签与 pixiv 作者标签的对照报告，用于发现几乎不出现或明显错位的标签。作者标签本身有遗漏，不作严格真值。
- 已知词表缺口，例如 PixAI v0.9 与 WD v3 都没有 `middle_part`。PixAI v1.0 词表有 `middle_part`，但首批 4 张作者标了中分的样本都没有输出。
- 无 R-18 标记的样本被判为 questionable 或 explicit 的比例。pixiv 全年龄作品本身可能含擦边内容，这一比例不作严格错误率。
- 每档硬件的首次加载、单张推理 p50／p95、300 张批量总耗时、峰值 RAM／VRAM，以及打标期间优动漫是否卡顿。首次自动打标允许较慢（Q45）。

画师反馈：约 12 条查询，其中约 8 条来自画师最近的真实需求；另补单条件、2～3 条件组合、含排除、中分与中文别名各一类，分别标注来源。每条查询回答“筛选后这一屏值得刷吗”：值得／一般／不值得。

## 桌面钉图（#7）

2026-10-04 按 [#7](https://github.com/Yukk1No/kinshoko/issues/7) 原型试用修订（Q68～Q73，记录见 [alignment.md](../discovery/alignment.md#第十二轮已确认)）：鼠标穿透改为贴边隐藏，取消 1:1，钉图可以来自截图。原型与交互方案见 [PR #21](https://github.com/Yukk1No/kinshoko/pull/21)。

客观门槛：画师在优动漫中正常绘画约 30 分钟，用截图钉住 2～3 张网上找的参考，再钉 1 个库内局部。以下各项在 WinTab 与 Windows Ink 两种数位板模式下分别通过／不通过：

- 钉图始终位于优动漫上层，包括优动漫全屏时。
- 优动漫或钉图有焦点时按贴边隐藏键，全部钉图收到屏幕边、只露细边；数位笔随即能在画布上作画，不需要先点一下优动漫。
- 再按一次，钉图回到原位。
- SDR 桌面上，截图钉图在未缩放、未翻转旋转时，显示的像素与截取时屏幕一致；库内局部按原图像素显示，边界不随移动、缩放、翻转或旋转改变。开发机另在 100% 与 150% 缩放下复测。
- 重新打开后恢复钉图位置、裁切、翻转与旋转。
- 全局快捷键与优动漫冲突时能更换。

以上各项与开发机上的模拟键鼠检查一起列入[发布前检查清单](release-checklist.md)。

清晰度由画师判断。翻转、旋转等操作的入口（如右键菜单）、动画手感，以及指针碰到屏幕边时是否单张滑出，属于定性反馈，不作门槛。其他品牌、多显示器、混合缩放和其他绘画软件进入[兼容性矩阵](../../.github/ISSUE_TEMPLATE/compatibility.yml)，由社区填报，不作首版门槛。

<details>
<summary>修订前的约定（2026-10-04 Q59、Q63、Q64）</summary>

先依据[参考板实践调查](../research/reference-board-practices.md)及 PureRef 一类工具的常见做法，定出打开、锁定、穿透切换和退出方式，再做原型。

客观门槛：画师在优动漫中正常绘画约 30 分钟，钉 2～3 个局部。以下各项在 WinTab 与 Windows Ink 两种数位板模式下分别通过／不通过：

- 钉图始终位于优动漫上层，包括优动漫全屏时。
- 开启鼠标穿透后，数位笔笔触落到画布。
- 能可靠退出穿透。
- 局部清晰，边界不随移动或缩放改变；开发机另在 100% 与 150% 缩放下复测。
- 重新打开后恢复钉图位置与裁切。

清晰度由画师对照 1:1 原图判断。其他品牌、多显示器、混合缩放和其他绘画软件进入[兼容性矩阵](../../.github/ISSUE_TEMPLATE/compatibility.yml)，由社区填报，不作首版门槛。

</details>

## 图片还原度（#9）

管线见 [ADR-0005](../adr/0005-two-path-display-pipeline.md) 与[图片还原度管线核查](../research/image-fidelity-pipeline.md)。门槛实验是第一颗 tracer bullet 的一部分，在开发机与画师电脑上执行，记录 GPU、驱动、Windows 与 WebView2 Runtime 版本、显示器 ICC、HDR 与自动色彩管理状态。

客观门槛（数值为假设）：

- 原文件 SHA-256 在导入、显示、备份后不变（原图不重编码）。
- 以 WebView2 对同一原图的解码为基准，在 `display-p3` canvas 中读回，缩略图色块的 ΔE2000 < 1。样本按核查“尚未验证”一节构造：ICC v2／v4、Display P3、Adobe RGB、LUT 型 ICC、CMYK JPEG、16 位 PNG、只有 gAMA 的 PNG、透明边缘、EXIF 方向 1～8、细线。
- 普通 SDR 显示器（未开 Windows 自动色彩管理）上，广色域图在钉图中不被裁到 sRGB。自动色彩管理与 HDR 状态下 WebView2 的行为由 WebView2 决定（核查 1.2：自动色彩管理下会把显示器当作 sRGB），首版只记录结果，不作门槛。
- 动图（GIF、动态 WebP、APNG）在缩略图、查看器各缩放档与钉图中都是静止的首帧。
- HDR 显示器开启 HDR 时，增益图 JPEG 与 PQ/HLG 图片在缩略图、查看器 1:1 与钉图中亮度一致，都按 SDR 显示。
- SDR 桌面上，截图钉图未缩放、未翻转旋转时，显示的像素与截取时屏幕一致（同 #7 一节）。HDR 桌面的截图恒等需要 FP16 采集与 WebGPU 回显，随 HDR 显示与采集留在 roadmap，首版只记录 8 位采集的结果。

画师反馈：线性光与编码值空间两种缩小方式的缩略图对比，由画师在自己的屏幕上选择；选定结果补记于此。

### 缩小对比探测程序（#48）

- **程序**：`tools/downscale-probe`，CI 的 `downscale-probe` 工作流打包为 artifact `kinshoko-downscale-probe-<提交>`（exe＋`使用说明.md`），免安装，双击运行。两种缩略图都由应用的还原度管线生成（`kinshoko_core::fidelity::render_sdr`），只换缩小所在的空间（`Downscale::LinearLight`／`Downscale::EncodedValue`）。
- **样本**：程序画的 5 张线稿（0.5～6 px 黑线、排线与网点、彩色线、深色底上的浅线、草图笔画，字节固定）与公开样本清单里 8 张全年龄线稿（`coverage` 含 `lineart`，下载后按 SHA-256 校验）；每张缩小到宽度的 1/3 与 1/7.5 各一组，共 26 组。左右与组的顺序按随机种子打乱。
- **显示**：sRGB float16 画布按设备像素 1:1 复制缩略图（与钉图相同）。开发机 110%（DPR 1.104）上用 CDP 截屏核对：屏幕像素与缩略图逐像素一致（最大差 0）。
- **报告**：桌面上的 `kinshoko-缩小对比报告-<数字>.zip`（`report.json`、`报告.md`）：每组的样本 id、比例、左右各是哪种算法、选择、留言、用时、缩略图哈希，随机种子与环境（DPR、分辨率、色域、HDR、WebView2 与 Windows 版本）；不含文件名、路径与图片。
- **默认值**：画师选定前按核查建议用线性光（`fidelity::DEFAULT_DOWNSCALE`）。改默认值时缩略图管线版本随之改变（`v1` ↔ `v1-encoded`），旧缓存整体作废、按需重建。

画师的选择（待补记）：

| 日期 | 线性光 | 编码值空间 | 看不出区别 | 未选 | 结论与默认值 |
|---|---|---|---|---|---|
| | | | | | |

只记录：缩略图生成耗时与体积。

### 门槛实验的运行方式（#45）

- **样本**：由 `kinshoko_core::fidelity::gate::samples()` 生成，字节固定，任何机器上重新生成都相同；共 38 张，覆盖核查“尚未验证”一节的实验 1～8、13 与动图：ICC v4／v2 Display P3、Adobe RGB、LUT 型 ICC（lut16，PCS 为 XYZ 与 Lab 各一；XYZ 的 A2B0 与 A2B1 不同）、颜色模型不符的 ICC、CMYK／YCCK JPEG（合成 CMYK 配置文件，PCS 为 XYZ 与 Lab 各一；Lab 的按 FOGRA39 的结构：ICC v2.1、lut16、旧式 16 位 Lab 编码；FOGRA39 本身不可再分发）与无配置文件的 CMYK、gAMA 0.45455／1/1.8、gAMA＋cHRM、sRGB 块＋矛盾 gAMA、cICP、cICP＋iCCP、16 位 PNG、灰度 ICC、细线与网点、透明边（PNG／WebP）、EXIF 方向 1～8（另有带 eXIf 的 PNG）、GIF／APNG／动态 WebP、增益图标记、PQ／HLG。每个样本的 SHA-256 写在报告里。
- **开发机（无人值守）**：`node e2e/fidelity-gate.mjs target/release/kinshoko.exe [报告目录]`，CI 每次构建都跑并上传报告与样本；门槛未通过是要由人判断的实验结果，不让 CI 变红（该步骤 `continue-on-error`）。
- **画师电脑**：运行 `kinshoko.exe --fidelity-gate`（可加报告目录，默认在桌面的“Kinshoko 还原度报告”）。程序在报告目录下新建只放样本的资料库，不碰画师的资料库；跑完后按 Windows 设置填写 HDR、自动色彩管理与显示器 ICC，点“保存报告”，把生成的 `fidelity-report-*.json` 与 `.md` 发回。
- **读法**：WebView2 用 `createImageBitmap` 分别解码应用在 1:1 时显示的图（`Library::display`：原图，或原尺寸 `sdr` 派生图）与 128 px 缩略图，画到 `display-p3` canvas 读回，比较色块平均值的 ΔE2000（门槛 < 1）与 alpha（±0.02）。显示派生图的样本（动图、HDR、查找表型 ICC 与 CMYK，见 ADR-0005）还须“派生图 vs 标称” < 1。直接显示原图时“1:1 显示 vs 标称”是 WebView2 自己的解释，只记录；“缩略图 vs 标称”用来区分偏的是哪一边。细线、16 位灰度渐变与 PQ／HLG 只记录，由画师目视。
- **已知差异：查找表型 ICC 与 CMYK 在 WebView2 中直接显示**：这类原图不直接显示（ADR-0005），报告里“WebView2 直接显示原图 vs 标称”一栏只记录。Chromium 对它们建不出精确色彩空间，解码时转换到 sRGB，广色域被裁掉（`skia/ext/color_profile.cc` 的 `ComputeSkColorSpace`）；skcms 读 lut16（mft2）时，XYZ PCS 按 v/65535 取值、没有乘 u1Fixed15 的 65535/32768（`read_tag_mft2`；mAB 的矩阵才乘），Lab PCS 按 v4 编码读旧式编码（`src/Transform_inl.h` 的 `lab_to_xyz`）。WebView2 更新后复查。
- **环境记录**：WebView2 Runtime 版本、Windows 版本与内部版本号、GPU 与驱动版本、显示器及其 ICC 关联（注册表）、页面的 `color-gamut`／`dynamic-range` 媒体查询、WebGL 渲染器、DPR，以及画师填写的 HDR、自动色彩管理与显示器 ICC。
- **Rust 侧**：`cargo test -p kinshoko-core --test fidelity` 用同一组样本检查缩略图色块与标称 Lab 的 ΔE2000 < 1，与 WebView2 无关。

结果（开发机与画师电脑各一份）补记于此。

**开发机，2026-10-07**（Windows 11 25H2 26200.9550，RTX 4070 SUPER 驱动 32.0.16.1714，WebView2 154.0.4258.53，`color-gamut: srgb`，SDR，DPR 1.104；HDR／自动色彩管理未填写）：38 个样本，34 个计入门槛，全部通过；12 个在 1:1 时显示 `sdr` 派生图。查找表型 ICC 与 CMYK 样本：

| 样本 | 派生图 vs 缩略图 | 派生图 vs 标称 | WebView2 直接显示原图 vs 标称（只记录） |
|---|---|---|---|
| lut-a2b0.png（lut16，XYZ PCS） | 0.00 | 0.89 | 16.43 |
| cmyk-profile.jpg（XYZ PCS） | 0.00 | 0.31 | 16.36 |
| ycck-profile.jpg（XYZ PCS） | 0.00 | 0.33 | 16.36 |
| lut-lab.png（lut16，Lab PCS，v2.1） | 0.00 | 0.57 | 6.55 |
| cmyk-lab.jpg（Lab PCS，v2.1） | 0.00 | 0.57 | 6.55 |
| ycck-lab.jpg（Lab PCS，v2.1） | 0.00 | 0.66 | 6.55 |

- WebView2 直接显示原图的偏差：XYZ PCS 的线性亮度正好是 0.50 倍（skcms 读 lut16 XYZ 时不乘 u1Fixed15 系数）；Lab PCS 的 P3 原色被裁成 sRGB 原色（原图红色读回 Lab 54.29／80.85／70.16，与 sRGB 红相同），中性灰 a* 约偏 −1（旧式 Lab 编码按 v4 读）。原图确实解码了（384×256）。
- 标称值另用 LittleCMS 2.17（Pillow ImageCms）核对：Lab PCS 的两种配置文件与标称值相差 ΔE2000 ≤ 0.74（受 8 位 Lab 精度限制）。
- gama-045455.png 已改为与 Chromium 一致（没有 cHRM 时，与 1/2.2 相差不到 5% 的 gAMA 按 sRGB），现为 0.00。
- 本机的 WmiMonitorID 与显示器 ICC 关联读不到（非管理员），以页面上手填为准。
