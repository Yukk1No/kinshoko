# 欢迎页正式实现复验

基线 `cd56545a64506e8a0d66035246401f47e9446e27`。实现 `d58ec78d0177a3e20a00577a7ceca4d9834d6693`。五个业务文件的完整 diff 与获批的 `3ea8090330a93537a1d3580e4d2b86dd4bfab132` 逐字节一致。原来的[入口、设计判断和流转图](../README.md)保留在上一级。

| 本轮实拍 | 改前 | 改后 | 原图核对 |
|---|---|---|---|
| 1280×800 中文日间 | [原图](before/desktop.png) | [原图](after/desktop.png) | 托盘位置不变。次行说明与动作名左对齐，图标、分隔线和箭头留在原位。 |
| 640×480 中文夜间 | [原图](before/small.png) | [原图](after/small.png) | 从打开按 Shift+Tab 回新建。黄色焦点框完整，四个按钮各高 64 CSS 像素。 |
| 640×480 选错普通文件夹 | [原图](before/wrong.png) | [原图](after/wrong.png) | Tab、Enter 后焦点在打开。右下提示仍遮住第四行右端，点提示内的新建能继续。 |
| 640×480 英文日间 | [原图](before/english.png) | [原图](after/english.png) | 第二句说明仍在一行，右侧箭头前有空隙。用键盘进入新建表单。 |

8 张均为 2× PNG，已逐张通过 view_image 查看。与原型旧图对比，日间桌面两张和英文改后图完全相同，夜间两组差异仅在前两行的图标区域。图片和脚本的[校验值](SHA256SUMS)随附。

本轮使用真实 App、variant=now、合成图库及四个图片来源。欢迎页 4/4，已有库加号与管理入口 4/4，普通图片与文件夹 7/7，剪贴板与模拟拖入 3/3。按入口到达确认或取消计数，恢复备份和导入图库文件只取消选择。两种语言都按按钮角色和原动作名精确定位，并检查浏览器可访问性树。前两行的说明通过 aria-describedby 关联。

改前改后都从建库失败改名重试，经 Esc 取消、Ctrl+O 重选、开始导入和完成提示的打开，在春日图库的全部图片与未归类各找到四张。首次脚本在弹层退场时就发出快捷键，一次未打开确认。复验等弹层卸载后再按。启动失败重试两次均发往 L2，成功后仅记一次目标，取消指向 L2/T1。另核对移除图库后撤销会重新登记原路径。未模拟的 IPC、页面异常、控制台警告及错误均为零。未使用真实文件、Windows 选择器、读屏器或 WebView2。

## 复现

在基线和实现各自的独立干净工作树中，按上一级所列 Linux 前端环境准备依赖。使用包含本目录的原型提交作为 `evidence`，从仓库根目录取原来的六个文件，再应用本轮仅用于取证的[脚本增量](replay.patch)。前后两轮串行执行，输出目录需尚不存在。

```sh
e=design/prototype/entry-evidence
evidence=$(git rev-parse origin/proto/astra-entry-1229)
git archive f68d6bfc166ca208e7423bb309535fe06d2237dd "$e"/{index.html,fixture.jsx,run.cjs,steps.cjs,more.cjs,extra.cjs} | tar -xf -
git show "$evidence:$e/formal-1229/replay.patch" | git apply -
# 基线用 before，正式实现用 after
node "$e/run.cjs" before
```

本轮定向检查只执行以下七个测试文件，共通过 95 项。

```sh
npm run check -- src/App.libraries.test.tsx src/App.import.test.tsx src/App.import-recovery.test.tsx src/ui/wizardParts.styles.test.ts src/library/ImportMenu.test.tsx src/library/ImportMenu.prefill.test.tsx src/library/CreateLibrary.test.tsx --maxWorkers=2
```
