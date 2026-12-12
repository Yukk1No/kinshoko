## 原生验证与完成边界

原生隔离配置：`dev.kinshoko.spec78t15test` / `Kinshoko T15 Test`，driver 端口 4676/4677，跳过开机自启。正式运行前冻结 clean source/tree、逐文件 source/dist 清单、配置和 EXE SHA，根代理串行预约后才启动。每次运行保留主 harness 与 helper 的实际源码、字节数和 SHA256；helper 是 harness/doc source `364cdac297bb8b8b1eac3541033edf1caf503a77` 里的 `scripts/check-sealed-preview-revocation.mjs` 历史版本。样本由 `spec78_import_preview_fixture` 通过公开核心动作创建，均为可分发的合成 PNG。`e2e/sealed-import-preview.mjs` 使用真实正式命令与渲染控件；既有 picker 队列仅替代系统文件选择结果，不新增生产 bypass。

首次原生 v1 在 Windows 11 专业版 build 26300、Edge/WebView 154、实际 DPR 1.1041666、1281×801 上运行，时间 2026-10-08 20:34:44.950–20:35:14.969 UTC。固定 source `92edcf64cca735a6d3bc66f459f7b933390c3f1a` / tree `b91c9fff37776104fd07572436b5eb72e2086d03`，EXE SHA `2c09a63113a9a2e5ea0ea3c772173f3c3403cf05a6ec00fa69eaa6d53673f90b`，555 source+10 dist 清单 `t15-build-source-v1.json`。原始 `t15-native-run-v1/result.json` 按当时断言为 passed 36，原件不改。三张截图已经实际查看：默认提示无封印名称/计数/图片，明确展开仅本次一张合成噪声图，关闭后重新遮蔽。全局 safe mode 六次实测均 true，同模式程序设置恢复、外来 ID、旧 item、普通 candidates/counts、备注/标签/初始四个库内原图 SHA 均通过。

v1 **不是最终完成证据**。首块到达后 close 和同模式 on 更新都等完整 12,962,853 字节 / 12,672 块传完才返回，分别约 2097ms / 1914ms。旧实现把整个发送循环放在共同许可内，导致发送中不能真正撤销。根审核要求新增“首块后撤销应终止剩余内容并拒绝完成”的期望。该 helper 的历史版本对 v1 真实原件重判，两项均 RED（日志 `t15-transmission-native-trace-red.log`）；这不是再次启动旧包。公开核心动作也先真实复现首字节后 close 仍发布剩余 PNG 的 RED，随后改为上述逐块短提交。当前已补核心 GREEN：13 项通过，并覆盖第一字节后的 close、新同意、换库、模式代次和源图编辑，连迟到空结束标记也拒绝。受影响核心回归 65 项通过（另有真实故障子进程入口 ignored），`t15-stream-regression.log`；strict workspace clippy 通过，`t15-stream-clippy.log`。后续同一修复已在下述 v3-retry1 固定包实际复验通过。

v1 在 20:36:33 UTC 完成精确 cleanup：own EXE/profile/WebView/driver 与 4676/77 均空。KnownFolder 原无→实际记录 `safeMode:true`、SHA `7ab1eb0d453365c6f8c4b1de3a6c10bac9185790bf3b49e047f5e64b0391c2dd`→复制本次设置证据后仅将独立目录恢复为不存在。`cleanup.json` 明记这是 WebDriver session DELETE 与精确 own EXE/driver 强制清理，不是正常 tray Quit。Windows 10 按负责人明确指示保留未验证，不再询问设备。自动 native 操作不代表主观人工认可；系统 DPI/多显示器、笔输入和色彩质量不由本单前端或合成图检查外推为通过。

预备 v2 包 source `4a919563a1f9eb0b96515019c8a534e1e0b7826b` 已冻结但没有执行 native：排队期间公开界面测试发现当前资料库变化后已显示预览仍留存，RED 原件保留；预约随后撤销。修复同意的当前上下文边界后重新冻结，v2 包与清单保留为未执行记录，不代替新固定包的原生结果。

当前资料库界面修复后受影响 12 项界面检查、TypeScript 与完整前端 36 文件 / 279 项通过，日志 `t15-current-library-ui-green.log`、`t15-current-library-types.log`、`t15-current-library-all-ui.log`。该修复只限定预览同意的界面上下文；没有变更 T10 任务归属或核心权限。

原生 v3 固定产品 source `473bdb1dc4802577d805534c17b4201a01a38aa8` / tree `e4a0caf90bf8c5e789df485d5385f2b1e37456fb`、EXE SHA `7e083e5c0c44375dae6d17691e495bffab5f4941e74792e5730c8d97dcd39e0e` 于 21:11:20.318–21:11:48.891 UTC 实际运行。`t15-native-run-v3/result.json` 保持 status failed：`readRace` 把 `afterFirstChunk` 只加入保存的记录，没有包含在即时返回给断言的值中，导致断言读到 undefined；不是把不满足的传输重写成通过。原件中真实首块后 close 在 5.7ms 返回，33 块 / 33,759 字节后读拒绝、没有完成标记、响应后 0 字节；完整 12,962,853 字节 / 12,672 块正常发送为 2686ms。独立脚本直接按该原件完整记录重判此子步骤为通过（`t15-v3-trace-recheck.log`），当时完整原生验收尚未完成，随后按下述同产品 fresh run 完成模式撤销及后续场景。

v3 已显示图片的真实当前资料库控件切换在 185ms 内隐藏预览，待读取切换为 163ms，后续观察没有图片复活，固定原任务 owner 保持；待读取关闭为 34ms。四个实际 safe-mode 样本均 true。启动预检最初误将 observer pwsh 命令行包含的 run 名当作自有进程，未启动程序；原说明 `t15-native-preflight-v3-first-failed.txt` 保留，修正仅限只读 observer 过滤。21:13:04 UTC 已 release，own EXE/profile WebView/drivers/4676/77 均空，KnownFolder 不存在→不存在，清理事实写于 v3 `cleanup.json`。本轮固定文件夹仅含 EXE，没有借用其他任务 DLL。每次 run 的主脚本和 helper 实际源码/hash、manifest/fixture 原字节均已保存。
