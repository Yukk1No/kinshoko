# 键盘和点击说明的补充复验

以下三张为正式提交 `d58ec78d0177a3e20a00577a7ceca4d9834d6693` 的 2× 全窗实拍，均已逐张用 view_image 检查。与[改前改后四组对照](../README.md)使用相同的 App、样例和浏览器。三张均按 Tab 逐个经过四个入口，从最后一行按两次 Shift+Tab 回到第二行“打开图库”。

| 原图 | 核对结果 |
|---|---|
| [640×480 中文日间](zh-light-open.png) | 玫红焦点环完整。直接点第一行说明进建库表单，返回时没有创建。直接点第二行说明发起一次选目录，等待时四项都禁用，取消后四项恢复且没有登记图库。 |
| [640×480 英文夜间](en-dark-open.png) | 最长一句说明仍在一行。空格键打开普通目录，只发一次登记命令。点击原有提示能进入建库表单。 |
| [1280×800 中文夜间](zh-dark-open.png) | 第二行黄色焦点框与留白完整。Shift+Tab 回第一行，空格键只进入建库表单。 |

用 Playwright 的 toHaveAccessibleName、toHaveAccessibleDescription 和 toBeFocused 断言每个按钮的动作名、说明和焦点顺序。第三、四项的说明为空。每行高 64 CSS 像素。没有使用真机读屏器。没有未模拟 IPC、页面异常或控制台警告和错误。

## 从单分支检出复验

在正式提交的干净独立工作树内，使用上一级所列依赖。下面通过 FETCH_HEAD 取证据，不依赖本地已经存在原型的远端跟踪分支。六个样例文件和补丁都放在临时的原型目录中。第一组图用上一级的 run.cjs 生成，附加的三张图用 focus.cjs 生成。两个脚本都使用同一个回环端口，依次单独运行。

```bash
git fetch origin proto/astra-entry-1229
evidence=$(git rev-parse FETCH_HEAD)
e=design/prototype/entry-evidence
git archive f68d6bfc166ca208e7423bb309535fe06d2237dd "$e"/{index.html,fixture.jsx,run.cjs,steps.cjs,more.cjs,extra.cjs} | tar -xf -
git show "$evidence:$e/formal-1229/replay.patch" | git apply -
git show "$evidence:$e/formal-1229/focus/focus.cjs" > "$e/focus.cjs"
node "$e/run.cjs" after
node "$e/focus.cjs" morechecks
```
