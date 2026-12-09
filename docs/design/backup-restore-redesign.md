# Kinshoko 的备份、恢复与文件交换

设计提案，2026-12-09。基线为 `main` 提交 `f9f5cd9d`；PR #1129 已合入。本文档按 ADR 0018–0021 收紧：单一扩展名暂定 `.ksk`，备份包合并单次备份与换电脑，分享首版只做整库，自动备份是进阶选项。

- [先改画师遇到的两件事](backup-restore-redesign/overview.md)：痛点、目标路径与四件事的完成标志。
- [现状与证据](backup-restore-redesign/current-state.md)：今天能走通的路径、当前存储内容和入口命令对照。
- [四件事怎样完成](backup-restore-redesign/flows.md)：备份、恢复、分享与换机的目标流程。
- [单文件与读写契约](backup-restore-redesign/file-contract.md)：`.ksk`、ZIP64、清单分流、兼容与失败边界。
- [界面草图与文案](backup-restore-redesign/interface.md)：设置页排布、恢复对话框和状态文案。
- [可独立合入的 PR 与剩余细节](backup-restore-redesign/implementation-plan.md)：拆分顺序、验收条件、已定边界和实现前剩余选择。
