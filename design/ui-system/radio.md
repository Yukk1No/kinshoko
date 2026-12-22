# 单选

单选是原生 `<input type="radio">` 放在 `<label class="k-radio-card">` 里，一组放在 `.k-radio-cards` 里。样式在 `src/ui/dialogs.css`，检查在 `src/ui/wizardParts.styles.test.ts`。

- 弹窗里二选一的范围（如智能文件夹的“收图范围”）用纸感分段 `SegmentedControl`，不用单选卡片，见 [components.md](components.md)“分段控件”。
- 对话框里不出现只有一个选项的单选：只有一个可选时直接写出那一项（胶囊按钮或文字），`src/ui/popupWizard.guard.test.ts` 检查智能文件夹表单里没有单选卡片。

## 共同的部分

- 整行可点，点标题或说明都会选中；方向键在组内换选项。
- 未选的圆圈和勾选框的空框同一圈 `--ink-3`（对弹窗底亮 4.58:1、暗 5.02:1）；选中是 `--accent-strong` 实心圈。圆圈 16 px，对准第一行文字，圈到文字 10 px。
- 焦点环画在圆圈上（`--focus-ring`、`--focus-offset`），和选中的样子分开。
- 主行 13 px、500；说明 12 px、`--ink-2`。
- Windows 强制颜色模式会去掉 `box-shadow`，用阴影画的圆圈和卡片边都会消失：这时单选回到系统外观（`appearance: auto`）。

## 带说明的单选

每项有标题和一行说明，画师要比较几种结果时用：组上加 `is-detailed`，每项一张细边框卡片。现在用在“从 Eagle 导入”的“删过的图”和“确认旧名称”。

| 部位 | 样式 |
| --- | --- |
| 卡片 | 圆角 `--r`（12 px），上下 8、左右 12；整组不加外框 |
| 间距 | 项间 `--dialog-gap-in`（8 px）；组标题（如“删过的图”）下也留 8 px |
| 未选 | 底色和弹窗一样，1 px 内线 `--choice-line` = `color-mix(in srgb, var(--ink-3) 80%, var(--surface))` |
| 悬停 | 加 `--hover` 底 |
| 选中 | `--accent-soft` 底，边线换成 1 px `--accent`，不加粗，切换时卡片不动 |

未选边线对弹窗底 `--surface` 约 3:1：亮色 3.16:1，暗色 3.74:1。现有的 `--line`（1.36:1、1.24:1）和 `--line-2`（1.61:1、1.58:1）都太淡，未选的卡片边看不清，所以用 `--ink-3` 混入弹窗底，比圆圈（4.58:1、5.02:1）略浅一档。

## 订阅画师的“同步范围”

“仅同步新作 / 最近几张 / 全部”横排、中间嵌数字框，不加 `is-detailed`，样式另在 `src/subscriptions/subscriptions.css`。
