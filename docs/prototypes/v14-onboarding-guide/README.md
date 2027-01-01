# 新手教程和首次设置：可操作原型

在仓库根目录运行。第一次先装依赖：

```
npm ci
```

然后：

```
node design/prototype/v14-onboarding-guide/start.mjs
```

打包完会打开 <http://127.0.0.1:1435/>，就是第一次打开 Kinshoko 的样子。浏览器窗口至少 1280 × 800，按 F11 全屏更像真实桌面。停下按 Ctrl+C。

- 想从头再来：点模拟桌面任务栏上的开始按钮，选“从头开始，像第一次打开”。同一个菜单里还能换成老用户、换日夜间。没换过的话，日夜间跟着电脑的设置走。
- 进度存在浏览器里，刷新或关掉再开都接着上次的。自己放进去的图只留在本机。
- 快捷键被浏览器或电脑拦住时（比如笔记本的 F1），先点一下页面再按，或按住 Fn 再按。

---

下面给审阅的人看。试用者到这里就可以开始了。设计思路在 [DESIGN.md](DESIGN.md)，真实软件要改的地方在 [REAL-APP.md](REAL-APP.md)。

## 截图

都在 [shots/](shots/)，2 倍像素。除 53、54 外屏幕都是 1280 × 800。重拍：先开着原型，再运行 `node design/prototype/v14-onboarding-guide/shots.cjs`（要能找到 playwright，全局安装时先设 `NODE_PATH=$(npm root -g)`）。

| 编号 | 内容 |
| --- | --- |
| [01](shots/01-first-open.jpg) | 第一次打开 |
| [02](shots/02-add.jpg)、[03](shots/03-add-menu.jpg)、[05](shots/05-add-confirm.jpg) | 放图：导入、菜单、确认 |
| [06](shots/06-find.jpg)、[07](shots/07-find-palette.jpg) | 找图：点调色盘、点颜色 |
| [08](shots/08-pin-choose.jpg)、[09](shots/09-pin-key.jpg)、[10](shots/10-pin-floating.jpg)、[11](shots/11-pin-move.jpg) | 钉图：挑一张、按 P、关图库、拖到画旁边 |
| [12](shots/12-shot.jpg)、[13](shots/13-shot-select.jpg) | 截图：按 F1、框一块、点图钉 |
| [14](shots/14-call-back.jpg)、[15](shots/15-call-back-icon.jpg)、[16](shots/16-all-done.jpg) | 关了再开：点 ^、点图标，图库回来了 |
| [17](shots/17-finish.jpg)、[18](shots/18-drawing.jpg) | 点“去画画”后定两项设置、回去画画 |
| [20](shots/20-wrong-key.jpg)、[21](shots/21-wrong-page.jpg)、[22](shots/22-window-away.jpg) | 走错：按错键、跑到设置、图库收起来了 |
| [23](shots/23-come-back-later.jpg) | 中途关掉再回来，还记得选过哪张 |
| [24](shots/24-shot-cancelled.jpg)、[25](shots/25-pin-closed-undo.jpg) | 取消了截图；关错钉图可以放回原处 |
| [26](shots/26-picked-before-finding.jpg)、[27](shots/27-pinned-before-finding.jpg)、[28](shots/28-pinned-come-back.jpg) | 还没找图就先选了一张、先钉了一张、刷新回来 |
| [29](shots/29-skipped-no-pictures.jpg) | 一张图都没放就跳过 |
| [30](shots/30-skipped.jpg)、[31](shots/31-settings.jpg)、[32](shots/32-tutorial-list.jpg) | 跳过之后、设置里的重看入口、打开教程 |
| [33](shots/33-upgraded-no-popup.jpg)、[34](shots/34-closed-quits.jpg) | 老用户升级后不弹；关掉常驻后，关窗就退出 |
| [35](shots/35-practice-find-result.jpg) | 单独练找图，结果留在眼前 |
| [40](shots/40-night-first-open.jpg) 到 [45](shots/45-night-finish.jpg) | 夜间 |
| [50](shots/50-min-window-find.jpg)、[51](shots/51-min-window-pin.jpg)、[52](shots/52-min-window-settings.jpg) | 窗口缩到最小（640 × 480） |
| [53](shots/53-min-screen-first-open.jpg)、[54](shots/54-min-screen-pin.jpg) | 整块屏幕只有 640 × 480 |

图里的三张山景是脚本画的，充当画师自己的图。其余插画出自 David Revoy，出处和许可见 `design/prototype/v14-onboarding-guide/art/CREDITS.md`。

## 哪些是真的，哪些是替身

主窗口里的图库、查找、调色盘、导入确认、设置、右键菜单和截图框选，用的都是 `src/` 里的正式界面代码。下面这些是替身：

| 替身 | 和真实的差别 |
| --- | --- |
| Windows 桌面、任务栏、右下角图标、通知 | 网页画的。通知的样式、图标收进 ^ 的时机由 Windows 决定 |
| 绘画软件 | 只有样子，画布可以画几笔。画会随教程一点点完成 |
| 桌面上的钉图 | 网页画的，只有移动、缩放、透明度、翻转、旋转、锁定、关闭。正式软件是原生窗口 |
| 截图 | 把网页重画一遍再裁，不是取屏幕像素，细小处可能差一点 |
| 选图窗口 | 点“图片”打开的是浏览器自己的选图窗口。选文件夹的窗口是仿的 |
| 导入、按颜色找、按名字找 | 在浏览器里算，快慢和正式软件无关。自带图的颜色和标签是事先备好的 |
| 原来的图库 | 只有“旧电脑的图库”能打开，里面是自带的图 |
| 开机启动 | 只记下选了什么，没有写进 Windows |
| 自动标签下载 | 假的进度，没有下载东西 |
| 关窗后再打开 | 页面一直留着，所以马上出来。现在的正式软件要重新建窗口，见 REAL-APP.md |
| F1、F4 | 只在这个网页里管用 |

另外，有几处正式界面按建议的改法演示（导入按钮带字、自动标签按钮换图标、小窗口自动收起侧栏等），现在的软件还不是这样，逐条写在 REAL-APP.md。

## 没有验证的

- 没有在 Windows 和 WebView2 里跑过。只在 Linux 的无头 Chromium 里用鼠标和键盘走过。
- 没有用数位笔试过，也没有试多显示器、125% 或 150% 的系统缩放。
- 英文界面没有翻译，教程文字只有中文。
- 没有用读屏软件走过。
- 搜较长的图名时，查找框里的词仍会缩成“+1”，原型只解决了短词，见 REAL-APP.md 第 10 条。
- 走查是写原型的人做的，没有新的试用者看过这一版。第 3 轮试用看的是上一版（1073a1fd）。
- 刷新后要等图库的启动画面放完才接着做，调色盘展开也要一会儿。试用时分别量到约 5 秒和 2.7 秒，这一版没有改，也没有重新量；正式软件要多久没有量过。
- 刚导入的图有一小会儿是灰的，再出来颜色，这一版没有改。

## 需要 owner 决定的

1. **关窗后页面要不要留着。** 留着，点图标马上出来，但多占内存；照现在这样关掉，就得等它重新打开。教程里要关一次窗，原型按“留着”演示。这和 ADR 0004 相反，要先量内存和等待时间。
2. **钉图刚出来时多大。** 现在每边最多占屏幕的五分之三，原型改成五分之二，少挡画布。
3. **老用户要不要知道有新教程。** 现在完全不提示，只在设置里有入口。
4. **示例图用什么。** 原型用 David Revoy 的画（CC BY 4.0，要署名）。正式版要定下用哪些图、署名放在哪里。
5. **教程里那幅画。** 同样出自他的作品，用到线稿、明暗、铺色和完成四层。正式版可以继续用，也可以另请人画。
6. **两项设置要不要非选不可。** 现在做完五件事、点“去画画”之后才出现，已有现成的选择（关窗留着、开机不启动），在画布上落笔或点 × 就算答完；中途离开教程的人不会被问，只能去设置里改。最初的要求是第一次启动时就要求配置。
7. **日夜间跟着系统走。** 和正式软件一样，软件里没有切换的地方，试用者在设置里找过没找到。要不要加一项，由 owner 定。原型的开始菜单里能换。
