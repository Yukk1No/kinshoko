<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../design/logo-kit/lockups/horizontal-night.svg">
    <img alt="Kinshoko" src="../../design/logo-kit/lockups/horizontal-day.svg" width="320">
  </picture>
</p>

<p align="center">
  画师的禁书库：藏得再多，也找得到。
</p>

<p align="center">
  <a href="https://github.com/Yukk1No/kinshoko/releases"><img alt="最新版本" src="https://img.shields.io/github/v/release/Yukk1No/kinshoko?label=release"></a>
  <a href="../../LICENSE"><img alt="许可证：GPL-3.0-or-later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue"></a>
  <img alt="平台：Windows 10/11 x64" src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-lightgrey">
</p>

<p align="center">
  <a href="../../README.md">English</a> · <b>简体中文</b>
</p>

---

Kinshoko 是给画师用的参考图库：图收进来自动打标签，想画什么一搜就有，找到就钉在画布旁边。

Kinshoko 主要由 AI 编程 agent 在维护者主导下开发，详见[这个项目怎样开发](../CONTRIBUTING.zh-CN.md#这个项目怎样开发)。

> [!NOTE]
> 支持 Windows 10/11 x64，界面支持简体中文和英文。

## 自动打标签，图再多也找得到

发色、服装、动作这类标签自动打好，不用手填。搜“粉发 撑伞 蹲下”，几千张图里马上筛出来；搜“粉发”还会带上“紫发”这样相近的图。标签错了随时改。

<p align="center"><img alt="用“女巫帽”和“猫”两个标签找到的图" src="search.zh-CN.jpg" width="800"></p>
<p align="center"><sub>图里找的是“女巫帽”和“猫”。这张和下一张截图里的插画：David Revoy，<a href="https://www.peppercarrot.com">Pepper&amp;Carrot</a>，<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>。</sub></p>

## 只记得颜色，也能找

想不起标签、只记得颜色时，选一种或几种颜色，图片墙就只留下带这些颜色的图。看大图时，也可以用吸管从画面上取色，找出同色的图。

<p align="center"><img alt="按颜色找到的图" src="color.zh-CN.jpg" width="800"></p>

## 钉在画布旁边

整张图、图的一块或屏幕上任意区域，都能钉在绘画软件上层，可以翻转、旋转、调淡、贴边收起。

钉上去的是原图：在 Kinshoko 里框选一块，拿到的是原图分辨率，放大也清楚；吸管取色和原图一致。

<p align="center"><img alt="画画时把 Switch 照片钉在画布旁边当参考" src="pin.jpg" width="800"></p>
<p align="center"><sub>钉图里的 Switch 照片：Evan-Amos，公有领域，来自 <a href="https://commons.wikimedia.org/wiki/File:Nintendo-Switch-wJoyCons-BlRd-Standing-FL.jpg">Wikimedia Commons</a>。</sub></p>

## 还有

- **随手收图**：拖进来、粘贴、截图，或导入整个文件夹。
- **图片格式**：支持 JPEG、PNG、WebP 和 GIF，动图只显示第一帧。PSD 和 AVIF 暂时不能导入，请先导出成 PNG 或 JPEG。
- **智能文件夹**：把一次查找存成文件夹，以后收进来的图符合条件就自动出现在里面。
- **参考组**：一张画一桌钉图，切换就整桌换过去，改动随手记下。
- **安全模式**：默认开启，隐藏分级为敏感和成人的图；还没分级的图照常显示。
- **pixiv 订阅**：你选的画师、自己的收藏夹和榜单有了新作，自动收进资料库。可以不用；它走的不是官方接口，用之前先看[账号风险](#会联网的几件事)。
- **都在本地**：不用注册，不联网也能用，从不改动原图。
- **从 Eagle 搬家**：连同标签、文件夹和智能文件夹一起搬进来。

以图搜图、语义搜索、多设备同步等后续方向记录在 [roadmap](../discovery/roadmap.md) 中。

## 安装

1. 从 [Releases](https://github.com/Yukk1No/kinshoko/releases) 下载 `Kinshoko_<版本>_x64-setup.exe`。
2. 双击运行。安装包只装到当前用户，不需要管理员权限。电脑上没有 Microsoft Edge WebView2 运行时时会联网安装（Windows 11 自带）。
3. 安装包暂时没有代码签名，Windows SmartScreen 可能显示“Windows 已保护你的电脑”。确认是从本仓库 Releases 页面下载的之后，点“更多信息 → 仍要运行”。

Kinshoko 从 GitHub Releases 检查更新，安装前校验更新包的签名。卸载不会删除你的资料库。

打标模型不随安装包附带。第一次自动打标时，Kinshoko 会先告诉你下载大小，再从 Hugging Face 下载。

## 隐私

收图、打标签、搜索、钉图、参考组和缩略图都在你的电脑上完成，不需要联网。图和标签存在你自己选的资料库文件夹里。从 Eagle 搬家时读的是本机的 Eagle 资料库文件；找 Eagle 资料库时，也会问一下本机正在运行的 Eagle，只连本机地址（127.0.0.1），不出你的电脑。

Kinshoko 没有遥测、使用统计和崩溃上报，也没有自己的账号或服务器。你资料库里的图、标签、文件名，以及你怎么用 Kinshoko，都不会被发出去。

### 会联网的几件事

下面几件事会联网。每一件只和写明的地方通信，不经过我们的任何服务器。

- **检查更新**：每次打开 Kinshoko，都会从 GitHub Releases 读取一个公开的版本信息文件，看有没有新版本。请求里只有更新组件自带的名称和版本号，不带你的资料库、账号或电脑信息。有新版本时，你点“安装并重启”才会下载，下载后先校验签名再安装。目前没有关掉自动检查的开关。
- **下载打标模型**：模型不随安装包附带。第一次自动打标时，Kinshoko 先告诉你下载大小，你点了才从 Hugging Face 下载，下好的模型留在本机。没网的电脑可以用“导入模型包…”从文件导入。
- **pixiv 订阅和浏览**：登录 pixiv 之前，Kinshoko 不会连 pixiv。登录在一个单独的窗口里进行，打开的是 pixiv 自己的登录网页，账号和密码由你直接交给 pixiv，Kinshoko 只收下 pixiv 发回的登录凭据。登录后，Kinshoko 带着这个凭据向 pixiv 读取作品和画师、显示和下载图片，并按时检查订阅的新作，收进你的资料库。收藏、关注只在你亲手点的时候才发给 pixiv。在“设置 → 订阅”关掉订阅功能后，不再连 pixiv。这里用的是 pixiv 手机客户端的接口，不是 pixiv 官方开放的接口，账号有被警告或停用的可能，建议用小号。
- **安装 WebView2**：电脑上没有 Microsoft Edge WebView2 运行时时，安装包会从微软下载它。

### 数据存在哪里、怎么删

- **图和标签**：在你自己选的资料库文件夹里。卸载 Kinshoko 不会删除它们。
- **设置、截图历史、图片的颜色数据、打标模型和运行日志**：在安装目录下的 `data` 文件夹。卸载时会问是否一起删除，默认保留。
- **pixiv 登录**：pixiv 发回的登录凭据（refresh token）和账号名称、头像地址存在 `data\subscriptions\pixiv-account.json`。refresh token 用 Windows DPAPI 加密，绑定这台电脑和当前 Windows 用户，换一个 Windows 用户，或没有这台电脑机器标识与你的 Windows 用户密钥的电脑，都解不开，Kinshoko 会要求重新登录；首次迁移写不进加密文件时，为保住登录会先保留原来的明文文件，下次启动再迁移；账号名称和头像地址仍是明文。登录窗口的 cookie 存在 `data\subscriptions\pixiv-webview`。它们只在这台电脑上，不进设置备份。在“设置 → 订阅”点“退出登录”，登录和 cookie 都会删掉；卸载 Kinshoko 时也会删掉，即使选择保留其他数据。
- **浏览 pixiv 时缓存的图**：在 `data\subscriptions\browse-images`。退出登录不会清掉它；想清的话，从托盘退出 Kinshoko 后删掉这个文件夹。

“设置 → 诊断”生成的诊断信息只有系统、显卡、WebView2 与显示器信息，不含文件名、路径和图片，可以直接贴进问题反馈。“存成文件…”把它连同最近 7 天的运行日志打包成 zip；运行日志只记出错、警告和截图、钉图、打标、窗口的时间点与耗时，不记文件名、路径、标签文字和图片，只留在本机，最多 7 天、20 MB，测试版默认开启。诊断信息和运行日志都不会自动上传，发不发由你决定。

## 反馈

现阶段最有用的贡献是画师的使用反馈。请用模板[提交 issue](https://github.com/Yukk1No/kinshoko/issues/new/choose)：

- **交互反馈**：用着别扭、找不到，或者打断绘画的地方。
- **标签识别错误**：自动标签或内容分级明显不对。
- **兼容性结果**：钉图在你的数位板、显示器和绘画软件组合上的表现。

中文或英文都可以。安全问题请按 [SECURITY.md](../../.github/SECURITY.md) 报告。

## 参与开发

开发环境、目录结构和提交改动的流程见 [CONTRIBUTING.zh-CN.md](../CONTRIBUTING.zh-CN.md)。领域术语见 [GLOSSARY.md](../../GLOSSARY.md)，重要决定记录在 [docs/adr/](../adr/)。

## 许可证

Kinshoko 是自由软件，按 [GNU 通用公共许可证第 3 版或更新版本](../../LICENSE)（GPL-3.0-or-later）发布。

按 GPLv3 第 7 条附加一项许可：Kinshoko 可以与 ONNX Runtime 及 Microsoft DirectML 链接并一起分发（打标子进程随应用附带这两个库），见 [LICENSE-EXCEPTION](../../LICENSE-EXCEPTION)。

随仓库分发的第三方内容保留各自的许可证：

- [`public/fonts/`](../../public/fonts/) 里的 Inter 与思源黑体（Source Han Sans SC）字体及其[托盘菜单子集](../../crates/tray-menu/assets/)按 SIL Open Font License 1.1 授权。
- [`src/ui/vendor/fluid/`](../../src/ui/vendor/fluid/) 里的 Fluid Functionalism 代码按 MIT 许可证授权，见其 [`LICENSE`](../../src/ui/vendor/fluid/LICENSE)。
- 界面图标来自 [Kubai Icons](https://icons.kubai.design/)（[kubai087/kubai-icons](https://github.com/kubai087/kubai-icons)），通过 `kubai-icons-react` 包使用，按 MIT 许可证授权，Copyright (c) 2026 Kubai087 and the Kubai Icons contributors，见其 [`LICENSING.md`](https://github.com/kubai087/kubai-icons/blob/main/LICENSING.md)。
- [`.claude/skills/`](../../.claude/skills/) 里的 agent skills 按 MIT 许可证授权，见 [`LICENSE-mattpocock-skills`](../../.claude/skills/LICENSE-mattpocock-skills)。其中 `board` skill（`.claude/skills/board/` 和 `.agents/skills/board/`）来自 Vercel，按 Apache License 2.0 授权，见 [`LICENSE-vercel-board`](../../.agents/skills/LICENSE-vercel-board)。
- [`search.zh-CN.jpg`](search.zh-CN.jpg)、[`color.zh-CN.jpg`](color.zh-CN.jpg) 和 [`color.en.jpg`](color.en.jpg) 里的插画是 David Revoy 的 [Pepper&Carrot](https://www.peppercarrot.com)，按[知识共享署名 4.0](https://creativecommons.org/licenses/by/4.0/) 许可证授权，截图里经过缩小和界面裁切。
- 打标模型不随 Kinshoko 分发，在运行时下载，适用各自模型卡上写明的许可证。
