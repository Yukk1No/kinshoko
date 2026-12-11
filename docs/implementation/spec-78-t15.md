# #78 T15 / #94 封印重复项预览

本单实现故事 41–43。起点为集成 `545bd5891f7aebece2fbfe806445d8323fbbe688`，在已释放的 `spec78-t01-frontend/kinshoko` 物理树创建 `codex/spec-78-t15`。没有继承前置 #42 / #71 的成功记录。负责人已经确认核心公开动作、真 SQLite/文件、正式程序和开发者真机验收边界；本单应用 TDD。


本单功能与已授权验证已完成，待独立 merger 复核。普通回执不暴露封印内容或可做差的成功计数；明确同意只授予该实际回执的只读预览，安全模式保持开启。最终公开核心 T15 13 项、受影响核心回归 65 项、完整前端 279 项、TypeScript 与严格 workspace clippy 通过。Windows 11 正式程序完整原生轮 `t15-native-run-v3-retry1/result.json` 为 passed 43；Windows 10 仍未验证。

- [实现](spec-78-t15/implementation.md)
- [RED / GREEN](spec-78-t15/red-green.md)
- [原生验证与完成边界](spec-78-t15/native-validation.md)
- [最终原生通过与交付](spec-78-t15/final-native.md)
- [独立合并与可审阅原件](spec-78-t15/independent-merge.md)
