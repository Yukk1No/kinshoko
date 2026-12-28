# 欢迎页错误恢复与导入撤销

业务提交 `d58ec78d0177a3e20a00577a7ceca4d9834d6693`。共 16 张本轮 2× PNG，均通过 view_image 逐张核对。另见 [4 组改前改后原图](../README.md) 和 [3 张中英文焦点图](../focus/README.md)。本目录的 5 张图使用同一真实 App 和合成 IPC。只在原型分支保存。

| 原图 | 操作和结果 |
|---|---|
| [640×480 选错文件夹](f6-new.png) | 用键盘打开普通图片文件夹。按 F6 再按两次 Tab，右下“新建图库”出现黄色焦点框。按 Enter 进表单，没有提前建库。 |
| [未归类的结果卡](ordinary.png) | 从顶栏“导入”进入“导入任务”。右下显示放到参考 / 未归类、新增 4 张。结果卡无撤销按钮。 |
| [指定文件夹的撤销失败](undo-failed.png) | 给出一份合成的结束回执，新增 3 张、未导入 1 张。点“查看”再按回执的“撤销”。模拟 staleLibrary，原卡片保留，下面的错误提示给出“重试”。 |
| [键盘进入重试](f6-retry.png) | 在提示区外时，按角色找“重试”没有匹配。F6、Tab、Tab 后按原名精确定位成功，Enter 触发重试。 |
| [部分撤销](undo-kept.png) | 鼠标和键盘两条路径各自首次与重试都发送 undo_import_batch，参数始终是 L2 和 folder-batch。模拟撤销两张、保留一张。提示说明保留原因，结果卡不再提供第二次撤销。 |

**核对边界**　只看合成回执与按钮发出的命令。样例不模拟撤销后真实文件和图片墙的同步，不用背景卡片计数判定实际数据。没有接触磁盘图库。首次直接按角色定位错误提示内的按钮超时，查明高优先级提示默认以 alert 单独公布文字，F6 移入焦点后显示可操作的按钮。见 `src/ui/Toast.tsx` 的 content 和 Stack、`src/ui/Toast.test.tsx` 的 F6 用例以及 Base UI 的 ToastRoot 和 ToastViewport。不据此推断真机读屏效果。提示内没有列出这个键盘入口。共享提示未改。

回执能否撤销见 `src/library/ImportBarParts.tsx:286–290,365–372`。失败重试和部分撤销见 `src/library/useImportUndo.ts:61–103`。欢迎页的错误处理仍在 `src/library/LibraryPicker.tsx:127–145`。

## 复验

使用[单分支取回方法](../focus/README.md)在独立工作树中取出脚本并应用 `replay.patch`。接着从同一证据提交依次应用本目录的两个脚本补丁。第一份包含样例回执和鼠标验证，第二份切到键盘验证。已从六个原始脚本重放补丁并与实际运行文件逐字节核对。

```bash
git show "$evidence:$e/formal-1229/recovery/receipt.patch" | git apply -
node "$e/run.cjs" undoresults2
git show "$evidence:$e/formal-1229/recovery/keyboard.patch" | git apply -
node "$e/run.cjs" f6
```

除前述 7 文件 95 项外，以下 4 个文件 22 项也通过，共 117 项。仅运行定向检查。

```bash
npm run check -- src/library/LibraryPicker.test.tsx src/i18n/mainWindow.library.en.test.tsx src/i18n/importing.en.test.tsx src/library/useImportUndo.test.tsx --maxWorkers=2
```
