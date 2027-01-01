# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

个人插画师，优先照顾画二次元插画的人。闲时收图，画到某个细节时回来找。

## Product Purpose

画到眼睛时，几秒找到以前存的那几张，把想看的部分钉到画布旁，接着画。下次还能直接用这组参考。

## Positioning

收图时自动打标，找图时少靠手工整理，钉到画布旁还能看清原图、准确取色。

## Operating Context

绘画软件和图库同时开着。画师也可能正在直播、共享屏幕，或身边有人。

## Capabilities and Constraints

- Windows 10/11 x64。主窗口用 WebView2，[钉图用原生窗口](docs/adr/0013-native-pin-windows-wgpu.md)。
- 可联网，无 Kinshoko 账号和云端。关闭订阅就隐藏入口，停止相关联网。说明 pixiv 接口非官方及账号风险。

## Brand Commitments

名称和定位语见 [README](README.md)。遵循[品牌不变项](design/ui-system/brand-invariants.md)、[界面文字规则](design/ui-system/interface-text-rules.md)和[术语表](GLOSSARY.md)。

## Evidence on Hand

[查找](docs/readme/search.zh-CN.jpg) · [钉图](docs/readme/pin.jpg) · [标识](design/logo-kit/)。没有数据时，不推断使用比例或编造评价。

## Product Principles

1. 优先解决收到、找到、钉住、复用时的中断。画画时少弹提示。
2. 安全模式默认开启，控制屏幕显示，不提供保密保证。
3. 保留原文件，钉图用原始像素。
4. [保存时由画师选目标](docs/adr/0008-no-current-library-for-the-artist.md)。人工整理优先，不自动替画师收藏或关注 pixiv 内容。
