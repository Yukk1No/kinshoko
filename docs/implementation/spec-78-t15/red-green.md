## RED / GREEN

完整原始记录在本树 ignored `work/e2e/t15-*`；失败记录单独保留。

| 外部行为 | RED | GREEN |
| --- | --- | --- |
| 真多库 Adult/Unknown 同文件；浏览已隐藏而普通回执返回名称/ID/精确 merged | `t15-core-red.log` | `t15-projection-green-fixed.log` |
| 明确同意绑定实际完成跨库回执 | `t15-consent-red.log` | `t15-consent-green.log` |
| 解码结果等待释放时模式变化、切库 | `t15-transition-red.log`、`t15-library-context-red.log` | `t15-transition-green.log` |
| 磁盘原图被替换，旧回执/记录 SHA 不足以限定读取 | `t15-replaced-bytes-red.log` | `t15-replaced-bytes-green.log` |
| 默认正式导入栏提示与隐藏成功计数 | `t15-ui-red.log` | `t15-ui-green.log` |
| 完成进度减去失败项可算出封印成功数量 | `t15-completed-progress-red.log` | `t15-completed-progress-green.log` |
| UI 模式/工作区变化后仍显示成功统计及接受旧快照 | `t15-menu-context-red.log` | `t15-menu-context-green.log` |
| 预览字节不能通过普通命令确认体返回 | `t15-preview-channel-red.log` | `t15-preview-channel-green.log` |
| 首块发布后 close 必须拒绝真实原图剩余块 | `t15-transmission-core-red.log` | `t15-transmission-core-green.log` |
| 大图发送中撤销，不能等全图完成 | `t15-transmission-native-trace-red.log`（重判真实 v1 原件） | `t15-native-run-v3-retry1/result.json`、`t15-v3-retry1-trace-check.log` |
| 当前资料库变化后仍显示旧回执图片 | `t15-current-library-ui-red.log` | `t15-current-library-ui-green.log`（含迟到读取不复活） |
| React 换回执时短暂将布尔同意传给下一任务 | `t15-consent-transfer-ui-red.log` | `t15-consent-transfer-ui-green.log` |

早期 `t15-projection-green.log` 包含 Python 默认编码异常并仍执行旧测试，不是 GREEN；原记录保留。`t15-core-boundaries.log` 是回收站提示补充 RED；之后在 `t15-core-boundaries-green.log` 已通过。自动审批曾拒绝一条尚未执行的拟议写入命令，理由是拟在专用 reader 调用 `set_safe_mode(false)` 读取预览。该命令没有执行。拒绝原文及未执行状态原样保存于 `t15-approval-rejection.txt`。最终使用上述完全不改变 mode 的只读 verified-buffer capability，安全替代已完成，无待批准的该动作。

`crates/kinshoko-core/tests/import_preview.rs` 现有 13 项公开动作检查：真实多库分级、未知目标副本、混合重复/新增/失败、Eagle refreshed、旧/外来回执与图 ID、关闭/解码后/下一回执/切库/模式撤销、断连已知 Adult、注销/换身份/真实原图替换、回收站/永久删除、普通 candidates/counts、原图 SHA/notes/tags 不变。没有私表断言或测试专用生产入口。

已执行的相关核心回归共 55 项成功、2 个真实故障子进程入口 ignored：import_preview 10、workspace 7、save_destination 9、safe_mode 18、eagle_deleted_content 11。日志 `t15-core-regression.log`。合入 T13 后严格 workspace clippy（all-targets，-D warnings）及 TypeScript 通过。该阶段完整前端 34 文件、273 项通过，见 `t15-merged-clippy.log`、`t15-merged-types.log`、`t15-merged-ui.log`。

Channel 变更后严格 clippy 与 TypeScript 通过（`t15-channel-clippy-fixed.log`、`t15-channel-types.log`）；初次 clippy 的闭包类型推断失败单独留在 `t15-channel-clippy.log`。完整前端首次复验 276/277 成功，既有 `SharedApprox.test.tsx` 的迟到 unsafe 列表用例失败，原日志 `t15-channel-ui.log`；单独复验该文件 5/5 成功，`t15-shared-approx-rerun.log`，尚未将该次完整复验记录成通过。随后第二次完整复验 36 文件、277 项成功（`t15-channel-ui-rerun.log`），保留首次失败，不将两次结果合并。

完成进度公开动作补充 RED/GREEN 后，v1 预冻结阶段 T15 核心 11 项、T13 核心 7 项（含真实恢复故障子进程）、strict workspace clippy 与 TypeScript 成功。合入独立共享许可小提交 `23b53db6030000f2389cabede22f8f401bf92ec4` 和 SettingsPanel key 小提交 `00ded51640fec5a8bbc26fd6d0f25691be06636b` 后，完整前端 36 文件、277 项成功且无重复 key 警告。最终预冻结日志为 `t15-final-core.log`、`t15-final-clippy.log`、`t15-final-types.log`、`t15-final-ui.log`。
