# 发布前检查清单

首版发布前人工执行、逐项记录通过／不通过的检查。自动测试覆盖不到、需要真机、真笔或画师电脑的项目放在这里；门槛的来源见 [验收约定](acceptance.md)。每次发布复制本清单，填上日期、版本、机器与结果。

## 桌面钉图

开发机上的脚本检查（逐帧核对、截图钉图像素、贴边隐藏、背后的程序照常绘制、全屏判定、设备丢失）、门槛实验“钉图 vs 查看器 1:1”、菜单与动画、数位笔，以及多显示器、设备丢失、核显等真机项目见[钉图部分](release-checklist-pins.md)。

## 发布与自动更新（#70）

### 一次性准备（只有仓库所有者能做）

更新签名私钥只放在 GitHub 仓库的 Actions secret 里，**不进仓库、不发给别人**；公钥写进 `src-tauri/tauri.conf.json`。没有这两样时，发布工作流照常构建安装包，但跳过更新包签名与 `latest.json`（日志里有警告），已安装的 Kinshoko 也不会检查更新（设置里显示“此构建未启用自动更新”）。

1. 在自己的电脑上生成密钥对（设一个密码；私钥文件放在仓库目录之外，并另外备份——丢了私钥或密码，已安装的用户就再也收不到更新）：
   ```
   npx tauri signer generate -w %USERPROFILE%\.tauri\kinshoko-updater.key
   ```
2. 仓库 **Settings → Secrets and variables → Actions → New repository secret**，建两个 secret：
   - `TAURI_SIGNING_PRIVATE_KEY`：`kinshoko-updater.key` 文件的全部内容；
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`：第 1 步设的密码。
3. 把 `kinshoko-updater.key.pub` 的内容（一行 base64）填进 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`，提交。公钥可以公开。
4. **更新地址必须能匿名访问。** `plugins.updater.endpoints` 指向 `https://github.com/Yukk1No/kinshoko/releases/latest/download/latest.json`。仓库是公开的，现在满足；仓库改为私有后这个地址会返回 404，已安装的 Kinshoko 就收不到更新。

工作流的配对检查：有私钥没公钥时失败；推送标签时有公钥没私钥也失败（否则这个版本的更新包没有签名，已安装的用户收不到）。

### 每次发布

测试版、候选版、正式版都逐项做完下面每一条。

- [ ] 在 GitHub 的分支菜单里从 `main` 新建分支 `release/v<版本号>`（例如 `release/v1.1.0-beta.1`）；维护分支上的补丁版本从 `maint/<主>.<次>` 建（例如从 `maint/1.0` 建 `release/v1.0.1`）。`v1.0.0` 标签里还是以 `integration/v1` 为主干的旧发布工作流，`maint/1.0` 第一次发版前先经 PR 把 `main` 上的 `.github/workflows/` 与 `scripts/release/` 搬过去；`v1.1.0` 起的标签都带新工作流，不需要这一步。`prepare-release` 会在这个分支上改好 `Cargo.toml`、`Cargo.lock`、`package.json`、`package-lock.json` 的版本号，运行摘要里给出开 PR 的链接，PR 的目标是建分支时的来源分支。
- [ ] 打开这个 PR、等 CI 通过后合并。合并后 `tag-release` 打标签（例如 `v1.1.0-beta.1`）并调用 `release`。带 `-` 的版本建成预发布；预发布不算 `releases/latest`，正式版通道收不到，测试版通道经 `channel-beta` 收到（见下面 `beta-channel` 一条）。维护分支发的补丁版本，发布后把维护分支合回 `main`。
- [ ] `release` 工作流检查标签与版本一致，构建、静默安装检查（`kinshoko.exe` 与 `DirectML.dll` 都在安装目录），建一个**草稿** Release，附件为安装包、`.sig` 与 `latest.json`，说明文字只有自动生成的变更列表。
- [ ] 第一个带智能文件夹的版本（测试版、候选版、正式版都算）：发布前在草稿 Release 的说明文字开头加一句“用过这个版本的图库，旧版 Kinshoko 打不开。”（ADR-0022，[智能文件夹](release-checklist-smart-folders.md)）。之后的版本不再写。
- [ ] 在 GitHub 上发布这个草稿 Release（发布前 updater 看不到它）。
- [ ] 发布后 Actions 里的 `beta-channel` 工作流成功，`channel-beta` Release 的 `latest.json` 是这个版本（测试版、候选版、正式版都会更新它；比通道里旧的版本只记一条说明、不更新）。`channel-beta` 必须保持预发布、不能标成 latest，不要手动删除。工作流失败时日志第一条错误说明原因（例如这个版本没有 `latest.json`），修好后把这个 Release 转回草稿再发布，工作流会重跑。打标签的提交里必须有 `.github/workflows/beta-channel.yml`（`release` 事件用标签提交里的工作流文件，不看默认分支）。
- [ ] 装着上一版的电脑上打开 Kinshoko（发布的是测试版或候选版时，“设置 → 更新 → 更新通道”要选测试版；装着测试版的电脑默认就是测试版通道）：主窗口底部提示新版本；“安装并重启”后自动退出、静默安装、重新打开，主窗口底部状态栏的版本号是新版本；钉图位置保留。
- [ ] “设置 → 更新 → 检查更新”显示“已是最新版本”。

### 数据文件夹（#145，ADR-0009）

- [ ] 从旧版本（数据在 `%APPDATA%\dev.kinshoko` 与 `%LOCALAPPDATA%\dev.kinshoko`）升级后第一次启动：设置、资料库、钉图、截图历史、参考组和已下载的模型都在；安装目录下出现 `data\`（含 `settings.json`、`device.json`、`tag-catalog.sqlite`、`models\`、`logs\`、`webview\`）；两个旧目录里各有一份 `MOVED.txt`，写明新位置；看图背景与墙的滚动位置也还在（WebView2 数据随之改名到 `data\webview`）。再启动一次不会重复迁移
- [ ] 覆盖安装同一版本或新版本、自动更新后：`data\` 原样保留
- [ ] 交互式卸载：弹出“同时删除设置与打标模型？（资料库不受影响）”，默认“否”；选“否”后 `data\` 保留，选“是”后清掉设置和打标模型等已知程序文件，只移除已空的目录。旧数据勾选框对两个旧根做同样的定点清理
- [ ] 在三个根各放一个未登记的多层图库（含 `练习\子目录\originals\ab\画.png`），另在 `models\`、`webview\` 和登录目录里放图库和未知文件。交互卸载勾选清理旧数据并选“是”后，核对图库数据库与原图内容不变，未知文件、目录联接和目标都保留
- [ ] 静默卸载 `uninstall.exe /S` 和被动卸载 `uninstall.exe /P`：`data\` 保留
- [ ] 手动运行新版安装包、在“已安装”页选“先卸载再安装”：旧版卸载程序会问同一句，选默认的“否”后 `data\` 保留

### 诊断（#70）

- [ ] “设置 → 诊断 → 显示诊断信息”列出系统、处理器、内存、显卡、WebView2 版本、每台显示器的型号、分辨率、缩放、SDR／自动色彩管理／HDR 与配置文件名称；全文没有用户名、路径与文件名。在开着 HDR 或自动色彩管理的显示器上各看一次模式是否正确。
- [ ] 打开“强制 sRGB”：设置里提示重启生效，当前窗口颜色不变；从托盘退出再启动后，任务管理器“详细信息”里 `msedgewebview2.exe` 的命令行带 `--force-color-profile=srgb`，诊断信息里“强制 sRGB：已开启”。在广色域显示器上，广色域测试图在强制 sRGB 下变得更艳（不再按显示器配置文件转换）。关掉后再重启恢复。
- [ ] 运行日志（#219）：测试版新安装默认开启。导入、查找、截图、钉图、贴边隐藏、暂停与恢复打标各做一次，“诊断信息 → 存成文件…”得到的 zip 里有 `诊断信息.txt` 与 `logs/run-<日期>.jsonl`；日志每行有本地时间、级别与事件，耗时有毫秒数，资料库只写成“资料库 #n”，全文没有用户名、路径、文件名与标签文字。关掉后不再增加；“清除日志”后再存，zip 里没有日志。

## 画师电脑：缩小对比（#48，验收约定“图片还原度”一节）

发布前必须完成一次，结果决定缩略图的默认缩小方式。

1. 从 CI 的 `downscale-probe` 工作流下载 artifact `kinshoko-downscale-probe-<提交>`，整个文件夹发给画师。
2. 画师在平时作画的显示器设置下双击 `kinshoko-downscale-probe.exe`，按 `使用说明.md` 做完 26 组，点“保存报告”，把桌面上的 `kinshoko-缩小对比报告-<数字>.zip` 发回。
3. 开发者看 `报告.md` 的计数与留言，把结果填进验收约定“图片还原度”一节的表格。
4. 只有画师明确更偏好编码值空间时才改默认值：把 `crates/kinshoko-core/src/fidelity/render.rs` 的 `DEFAULT_DOWNSCALE` 改成 `Downscale::EncodedValue`，并改 `crates/kinshoko-core/tests/downscale.rs` 里写着默认值的测试。缩略图管线版本随之变为 `v1-encoded`，旧缩略图在打开资料库时作废、按需重建。偏好线性光或看不出区别时保持现状。

- [ ] 已收到画师的报告（日期、显示器、缩放比例）：
- [ ] 结果已补记到验收约定，默认值：线性光／编码值空间（划掉一个）

## 画师电脑（验收约定“桌面钉图”一节）

画师在优动漫中正常绘画约 30 分钟，用截图钉住 2～3 张网上找的参考，再钉 1 个库内局部。在 **WinTab** 与 **Windows Ink** 两种数位板模式下分别记录：

| 门槛 | WinTab | Windows Ink |
|---|---|---|
| 钉图始终位于优动漫上层，包括优动漫全屏时 | | |
| 优动漫或钉图有焦点时按贴边隐藏键，全部钉图收到屏幕边、只露细边；数位笔随即能在画布上作画 | | |
| 再按一次，钉图回到原位 | | |
| 数位笔能拖动、缩放钉图 | | |
| 数位笔能打开钉图右键菜单（侧键或按住），翻转、旋转、透明度、锁定都能用；锁定后笔拖不动、缩放不了 | | |
| 缩放与贴边滑动不一抖一抖（#7 的反馈）；滚轮、拖角缩放时钉图不抽、不闪（#193） | | |
| 钉图钉着、按 F1 截图、开钉图菜单时，背后最大化的优动漫、浏览器与 Kinshoko 主窗口照常刷新，不出现“能点但画面不动”（#275） | | |
| SDR 桌面上，截图钉图未缩放、未翻转旋转时像素与截取时屏幕一致 | | |
| 重新打开后恢复钉图位置、裁切、翻转与旋转 | | |
| 全局快捷键与优动漫冲突时能更换 | | |

清晰度、动画手感、单张滑出是否顺手属于定性反馈，记在备注里，不作门槛。

## 功能逐项

库内钉图、参考组、标签整理、参考组包与本地备份的逐项检查见[功能逐项](release-checklist-features.md)。智能文件夹见[智能文件夹](release-checklist-smart-folders.md)；第一个带智能文件夹的版本，发布说明要写明用过它的图库旧版打不开。
