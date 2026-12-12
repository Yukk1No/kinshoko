## 最终原生通过与交付

v3-retry1 于 2026-10-08 21:16:51.240–21:17:27.486 UTC 完整通过 43 项。只修复 harness 返回记录元数据；没有重建或修改产品。产品 source `473bdb1dc4802577d805534c17b4201a01a38aa8` / tree `e4a0caf90bf8c5e789df485d5385f2b1e37456fb`，含精确稳定集成 `1e8eb709eb0906f62ced84c4ccf203e6f3121c94`、T13、共享许可与 SettingsPanel key 修复。harness/doc source `364cdac297bb8b8b1eac3541033edf1caf503a77` / tree `4c3c4c49229302e6a6f6406b620f35b4b1faa563`。后续交付仅补本文和 ignored 证据索引，产品输入与脚本不再变化。

| 固定输入 | 实际记录 |
| --- | --- |
| EXE | `work/e2e/t15-frozen-v3/kinshoko.exe`，SHA256 `7e083e5c0c44375dae6d17691e495bffab5f4941e74792e5730c8d97dcd39e0e`；固定目录只有该 EXE，没有借用其他任务 DLL |
| manifest | `t15-build-source-v3-retry1.json`，SHA256 `c2d504df48a32ede553730c9b03b3fee00698f3f5c38a36c877d51395d1eb359`；556 source / 10 dist，构建前后源码相同，纯 harness 重试时产品输入逐字节不变 |
| harness | `e2e/sealed-import-preview.mjs`，SHA256 `9656f6bf40d661ae8bdb725526b28042874d12ca807eaec2b7b116aeb5320003` |
| helper | `scripts/check-sealed-preview-revocation.mjs`（harness/doc source `364cdac297bb8b8b1eac3541033edf1caf503a77` 的历史版本），SHA256 `546de0d04c8667af024186e2027d7517ae7bfb0a0780e01fd30948e053d90496` |
| fresh fixture | `t15-fixture-v4.json`，SHA256 `41346728eba0309928677eddb2503ef52204e099fe7f679b70140d2abf0c8a56`；真实目录 `t15-native-fixture-v4`，原件及实际数据库/原图保留 |
| 隔离与系统 | identifier `dev.kinshoko.spec78t15test`，4676/4677，`t15-native-run-v3-retry1/app-data`，profile 环境请求 `t15-native-run-v3-retry1/webview`，SKIP_AUTOSTART=1；Windows 11 Pro build 26300，Edge/WebView 154，实际 DPR 1.1041666、1281×801 |

以下时间均为本轮实际观察值，不是性能门槛。发送中撤销由真实第一块 callback 触发，保留 first/last chunk、动作开始/返回、Channel 结束和结束标记时间，不使用任意延时宣称后台撤销。

| 真实行为 | 观察 |
| --- | --- |
| 2400×1800 原图完整发送 | 12,962,853 字节 / 12,672 块，每块最大 1023 字节，2682.3ms |
| 首块后 close | 动作 1.1ms 返回；仅 6 块 / 6,138 字节后拒绝；无完成标记；动作响应后 0 字节；随后读取拒绝 |
| 首块后同模式 on 代次更新 | 动作 9.5ms 返回；仅 12 块 / 12,276 字节后拒绝；无完成标记；动作响应后 0 字节；随后读取拒绝 |
| 解码期间 close / 换当前库 / 换回执 | 动作分别 15.8 / 43.1 / 26.9ms 返回；旧解码随后完成时均拒绝，0 字节 |
| 已显示图的正式当前资料库控件变化 | 192ms 内遮蔽；原任务固定 owner 保持；返回旧库不会复活同意 |
| 待读取时正式当前资料库控件变化 / 关闭 | 分别 167 / 32ms 内遮蔽，后续观察没有完整图片复活 |

正式库控件由 WebDriver 向现有 select 派发 change，走正常产品 handler 与命令。UI 遮蔽计时和后台实际传输撤销分别记录。七次实际全局 mode 查询均 true；同模式 T13 设置恢复撤销、下一回执与历史 item 隔离、任意真实 image ID 拒绝、普通 candidates/counts、目标未分级/备注/标签及初始四个库内原图 SHA 均通过。六张最终截图已逐张实际查看：`default-sealed-prompt.png`、`explicit-receipt-preview.png`、`closed-reveiled.png`、`current-library-reveiled.png`、`pending-current-library-no-revival.png`、`pending-ui-close-no-revival.png`。其中除 `explicit-receipt-preview.png` 外的截图显示本机用户目录，已移出仓库，仅本地保留；原 SHA256 见 [REDACTION.md](evidence/REDACTION.md)。

21:18:06 UTC 已 release。`cleanup.json` 记录 own EXE/profile WebView/drivers 和 4676/4677 均空；KnownFolder 原不存在→实际 safeMode=true / SHA256 `7ab1eb0d453365c6f8c4b1de3a6c10bac9185790bf3b49e047f5e64b0391c2dd`（已复制到 run `known-folder-after`）→仅恢复该独立目录为不存在。清理使用 WebDriver DELETE 和精确 EXE/driver 强制清理，没有称为正常 tray Quit。主脚本、helper、manifest/fixture 原字节、preflight、config、console、settings 和截图都在该 run 保留；全量 raw 索引为 `work/e2e/t15-evidence-index-final.json`。v1 passed36 原件及新增期望 RED、v2 未执行包、v3 failed23 原件分别保留，不与最终 passed43 合并。

完成边界不变：原型用于代码和体验适配；自动原生检查不代替用户主观认可。Windows 10 无设备，按负责人指示明确未验证；多显示器、系统 DPI、笔输入与色彩品质没有由本单合成图结果外推为通过。审批拒绝的拟议 mode 修改从未执行，原文已保全；最终安全替代是完全不改变 mode 的只读回执 capability，无待批准的该动作。
