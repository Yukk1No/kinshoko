## 独立合并与可审阅原件

独立 merger 核对交付 `2cdf025` clean、556 source / 10 dist、87 raw、三轮原生原始状态、45 份真实 fixture 文件，以及根归档 51 份 / 81,416,509 字节的源与副本 SHA。原合并 `d93e7f803e160c73862a9692935471b072fc027a` 没有冲突，tree `79bb1657860296aa0d4be07bd155b63de2334dce` 与 worker 完全相同；双亲为 `1e8eb709` / `2cdf025`。

独立检查在该合并实际执行核心 6 targets / 65 项父检查、3 ignored，另由 T13 父检查启动的 3 份故障子进程没有重复计数；前端 5 files / 87 项、TypeScript、fmt、两份脚本语法及 strict Tauri all-targets clippy 均成功。首次 diff-check 实际失败：ts-rs 字段文档产生三处行尾空白。后续 `2d6bb1a8cb78309173c4dfeceec0158bd02eb1c9` 只把字段说明归到 Rust struct 文档并运行真实 `export_bindings_importreport`。Rust 非文档代码、TypeScript 非注释声明与字段顺序保持相同；生成器、fmt、TypeScript、完整 diff-check 和 strict clippy 重新执行成功。原始失败保留，不手改生成物。

[可审阅原件索引](evidence/spec78-t15/README.md)、[逐文件复制校验](evidence/spec78-t15/copied-files.json)、[最终原生结果](evidence/spec78-t15/native-final/result.json)与[独立合并报告](evidence/spec78-t15/merger/result.json)记录各自固定来源。165 份原始文件共 6,817,379 字节按原字节加入证据目录。最终原生 43 项始终归属实际编译源 `473bdb1` 和 harness `364cdac`；上述合并和文档提交没有冒充新原生构建。T17 的普通截图历史与来源变更提交边界候选、#98 最终组合和最终 Standards / Spec 审查继续单独处理。
