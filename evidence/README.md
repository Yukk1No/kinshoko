# 新手教程：真实界面的截图和录屏

对应 PR [#1696](https://github.com/Yukk1No/kinshoko/pull/1696)（`feat/v14-guide-ui`）。这个分支只放证据，不合并。画面拍自 `dfce67239`。

- `recording/first-run.mp4`：从第一次打开做到教程结束，一镜到底。
- `shots/`：按顺序编号的截图，1440 × 900 桌面、两倍像素。
- `harness/`：拍这些画面用的替身桌面和脚本。

## 哪些是真的，哪些是替身

画面在 Linux 上的 Chromium 里拍，**不是 Windows 录屏**。

| 画面里的东西 | 来源 |
| --- | --- |
| 图库窗口里的一切：开场页、图片墙、导入、调色盘、大图、设置、红铅笔 | 真的 `src/` 界面 |
| 教程条 | 真的 `src/guide/GuideStrip.tsx`，和图库窗口是两个页面，靠事件说话，与正式程序一样 |
| 截图时的框选界面 | 真的 `src/` 界面；底下那张“屏幕”是替身画的 |
| 做成了哪一步的判断 | 教程流程是真的；信号由替身桌面按 `GuideActivity` 的规则数，正式程序里由 Rust 数 |
| 教程条摆在哪里、多高 | 替身照 `src-tauri/src/shell/guide/layout.rs` 的尺寸摆 |
| 钉图窗口、任务栏、右下角图标和 ^、绘画软件、选文件窗口 | 替身。正式程序里分别由 Windows 和原生钉图画 |
| 图库里存图、数颜色 | 替身后端 |
| 录屏里的鼠标箭头和“按 P”提示 | 脚本画上去的 |

Windows 上还要看的：教程条真窗口的位置和置顶、点教程条不抢焦点、截图时它藏起来、最小化图库、从右下角图标打开、输入法开着时按 P、125% 和 150% 缩放。

## 截图目录

| 编号 | 内容 |
| --- | --- |
| 01–18 | 从第一次打开到结束，每一步一张，用画师自己的图 |
| 20–27 | 走错和抢先做：只打了字没按回车、没找到、看大图时也能钉、按错键、没找图就先钉、钉图被关掉、取消截图、点成复制 |
| 30–34 | 走开再回来：开着设置、关了图库、退出后下次打开接着做、跳过一步、收起教程 |
| 40–47 | 跳过教程、设置里的两项和“新手教程”页、没讲到的功能（43、43b、44）、画的出处、单独练一步、老用户升级后什么都不弹 |
| 50–54 | 夜间，用示例图；最后一张是选了“关掉就退出” |
| 60–65 | 英文 |
| 70–74 | 矮屏幕（1092 × 614，教程条变矮）和最小窗口（640 × 480） |
| 80–83 | 教程条的每一幕排成一页：日间、夜间、矮屏幕、英文 |

## 重新拍

放进 `feat/v14-guide-ui` 的工作区后：

```sh
npx vite build --config evidence/harness/vite.config.ts
NO_OPEN=1 npx vite preview --config evidence/harness/vite.config.ts --port 1436 &
URL=http://127.0.0.1:1436/ node evidence/harness/shots.cjs main   # 其他段：wrong back settings night english small
URL=http://127.0.0.1:1436/ node evidence/harness/record.cjs
URL=http://127.0.0.1:1436/ node evidence/harness/strips.cjs
```

`harness/art/` 里的画来自 David Revoy 与 Anastasia Majzhegisheva，CC BY 4.0，出处在 `harness/art/CREDITS.md`。
