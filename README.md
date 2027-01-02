# 右下角通知统一：改前与改后

对应草稿 PR [#1698](https://github.com/Yukk1No/kinshoko/pull/1698)。

全部是真实界面代码在浏览器里跑出来的 2x 截图（1440 × 900 窗口的右下角 560 × 520），后端数据是样例。系统窗口框与真实导入速度要在 Windows 版里看。

## 看这几处

1. **几条一起出现并展开时**：改前，上面的提示盖住进度卡的“后台进行”，宽度也各不相同；改后，进度卡往上让，所有通知一样宽。
2. **操作的位置**：改前，进度卡和结果卡的按钮在左下，提示的按钮在右边；改后都在右边。
3. **关闭键**：改前，结果卡的 × 在右上角，提示的在左上角；改后都在左上角。
4. **图标**：改前，提示的图标竖着居中，卡片的图标靠上；改后都和标题对齐。
5. **圆按钮**：通知始终停在圆按钮上方 12 px，不压住它们。

## 几条同时出现，悬停展开

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/pile-hover-light.png) | ![](after/pile-hover-light.png) |
| 夜间 | ![](before/pile-hover-dark.png) | ![](after/pile-hover-dark.png) |

## 几条同时出现，收起

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/pile-light.png) | ![](after/pile-light.png) |
| 夜间 | ![](before/pile-dark.png) | ![](after/pile-dark.png) |

## 导入进行中，加一条更新提示

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/multi-light.png) | ![](after/multi-light.png) |
| 夜间 | ![](before/multi-dark.png) | ![](after/multi-dark.png) |

## 导入进行中

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/running-light.png) | ![](after/running-light.png) |
| 夜间 | ![](before/running-dark.png) | ![](after/running-dark.png) |

## 导入完成

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/finished-toast-light.png) | ![](after/finished-toast-light.png) |
| 夜间 | ![](before/finished-toast-dark.png) | ![](after/finished-toast-dark.png) |

## 有文件没进来的导入结果

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/receipt-failed-light.png) | ![](after/receipt-failed-light.png) |
| 夜间 | ![](before/receipt-failed-dark.png) | ![](after/receipt-failed-dark.png) |

## 普通提示

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/plain-light.png) | ![](after/plain-light.png) |
| 夜间 | ![](before/plain-dark.png) | ![](after/plain-dark.png) |

## 带撤销的提示

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/undo-light.png) | ![](after/undo-light.png) |
| 夜间 | ![](before/undo-dark.png) | ![](after/undo-dark.png) |

## 出错

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/error-light.png) | ![](after/error-light.png) |
| 夜间 | ![](before/error-dark.png) | ![](after/error-dark.png) |

## 带操作的常驻提示

| | 改前 | 改后 |
| --- | --- | --- |
| 日间 | ![](before/update-light.png) | ![](after/update-light.png) |
| 夜间 | ![](before/update-dark.png) | ![](after/update-dark.png) |

# 只有改后

## Eagle 库换了位置的询问（结果提示在它下面）

| 日间 | 夜间 |
| --- | --- |
| ![](after/question-moved-light.png) | ![](after/question-moved-dark.png) |

## 封印项重复的提示

| 日间 | 夜间 |
| --- | --- |
| ![](after/question-sealed-light.png) | ![](after/question-sealed-dark.png) |

## 英文界面

| 日间 | 夜间 |
| --- | --- |
| ![](after/running-en-light.png) | ![](after/running-en-dark.png) |

## 设置打开时：提示让到顶上，进度卡留在遮罩下

| 日间 | 夜间 |
| --- | --- |
| ![](after/dialog-light.png) | ![](after/dialog-dark.png) |

## 选中图片、多选悬浮栏出现时

| 日间 | 夜间 |
| --- | --- |
| ![](after/selection-light.png) | ![](after/selection-dark.png) |

## 认出图库备份

| 日间 | 夜间 |
| --- | --- |
| ![](after/backup-ask-light.png) | ![](after/backup-ask-dark.png) |

## 有几份日期时选一份恢复

| 日间 | 夜间 |
| --- | --- |
| ![](after/backup-dates-light.png) | ![](after/backup-dates-dark.png) |

## 正在恢复备份

| 日间 | 夜间 |
| --- | --- |
| ![](after/backup-restoring-light.png) | ![](after/backup-restoring-dark.png) |

## 两个导入任务，带切换和一条警告

| 日间 | 夜间 |
| --- | --- |
| ![](after/tasks-light.png) | ![](after/tasks-dark.png) |

## 从菜单打开的导入结果，带封印项重复的询问

| 日间 | 夜间 |
| --- | --- |
| ![](after/sealed-card-light.png) | ![](after/sealed-card-dark.png) |

## 卡片多到放不下时，这一列自己滚动，停在最新一张

| 日间 | 夜间 |
| --- | --- |
| ![](after/many-light.png) | ![](after/many-dark.png) |

