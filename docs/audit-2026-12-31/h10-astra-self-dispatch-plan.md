# H10 · Astra 补充派单方案

**建议 07:26 同时发出五单。** 最先看 H10-01 和 H10-02。一个会让大图库为了找一个不存在的位置一直翻页，一个会在记录仍然留在电脑上时告诉用户已经清空。五单都能用请求次数、存储内容、数值或错误事件验收，无需决定界面长什么样。

基线为 2026-12-31 北京时间拉取的 `origin/main`（`c4b4cb0b`）。本 PR 只提供方案和[派单队列](./h10-dispatch-queue.json)，没有修改产品或启动 worker。以下时间均为北京时间。

## 哪些地方容易漏掉

我先按目录盘点仓库，再从操作结果倒查调用者。重点沿 Rust 字节计数到前端数字、WebView2 本机记录到分页和撤销、Tauri 事件到卸载与日志三条路径走。单看各模块时，读出 JSON、调用删除、执行退订都像是成功了。把下一步也接上，才看得到用户付出的代价。

在 Node 24 内存中用 `stripTypeScriptTypes` 和 `vm.SourceTextModule` 加载基线源码，替换存储、IPC、事件源等外部依赖。下表是函数级实测。界面和后端连带影响按调用链推断，仍需各单先补失败测试。没有用真实用户数据，也没有把极端输入当成线上发生率。

| 单号与预计耗时 | 实测输入和结果 | 为什么现在修，怎样算修好 |
| --- | --- | --- |
| H10-01 · 18 分钟 | `loadStoredAnchor` 读到 `{}` 原样返回 | 图片墙会把空对象当作要找的图。没有卡片能匹配它的 ID，可能追到最后一页。用现成的万图夹具证明首批 500 张返回后只请求一次，有效的第 49,999 号位置仍能追到。 |
| H10-02 · 17 分钟 | 存一条搜索后让 `removeItem` 抛错，`clearSearches()` 返回一条，重读还有一条 | 用户会误以为记录已消失。失败时返回空列表，沿用调用方已有的提前退出，保留记录，不发成功提示、不提供假撤销。成功时仍能撤销。 |
| H10-03 · 15 分钟 | `percentOf(1073741823, 1073741824)` 返回 100 | 1 GiB 还差一个字节，浮点纠偏就把结果推到了 100。未完成最高 99，完成才到 100。保留 29/100 等整数边界的纠偏，只修显示值，不推断任务已结束。 |
| H10-04 · 18 分钟 | 给 `listenGroup` 一个异步失败的退订函数，释放后捕获到 `unhandledRejection` | Tauri 的 `event.js` 实际返回异步退订函数。只接同步异常会让正常离开页面也可能多报错误。失败应在释放处收住，其他监听照常立即清理。 |
| H10-05 · 16 分钟 | `logFailure` 收到无原型对象抛出 TypeError。错误消息是文件名时，把自定义错误名 `private.png` 带进了警告 IPC | 记录失败本身又抛错，可能挡住后续补读。让坏对象只产生固定兜底，脱敏时只保留已知类型。Rust 的 `src-tauri/src/run_log.rs` 还会投影消息，此处只证明 IPC 携带了名称，没有证明原文落盘。 |

## 入口、边界和回滚

以下分母按各单列出的生产调用点统计，均为静态核对。测试、生成绑定不计入。未实测 Windows 原生窗口、真实存储故障或真实大文件传输。

- **01 · 5/5 处读取。** `src/wall/core/useWallViewport.ts` 首次创建、切换存储键、清理前复核，加上 `src/workspace/useFolderJump.ts` 跳转前保存、撤回前比对。身份是存储键下的卡片 ID 和偏移。`src/wall/useWallPages.ts` 按原对象和 ID 判断何时停止追读。只在读入时拒绝坏结构，允许负偏移。搜索时没有存储键，离线、安全模式、临时跳转和后来的新位置继续受现有清理条件保护。
- **02 · 1/1 个批量清空入口。** `useHoldSweep` 按满松手进入 `CompassSearch.clearAll`，它只以返回条数决定是否提示成功。短按删一条、搜索记词、撤销合并分别处理，保留作品与画师同名词的不同身份。只让存储层交回真实结果。
- **03 · 8/8 处调用。** `AutoTaggingSettings` 两处、`useTaggingProgress` 三处、`ImportBar` 和 `useShareTransfer` 各一处，另有 `formatPercent` 一处。下载、续传、导入和分享各自持有计数，统一在 `src/i18n/format.ts` 截断。对照 `crates/kinshoko-core/src/library/share_package/mod.rs` 的字节字段，不改传输协议。
- **04 · 4/4 处释放。** `src/ipc/stateEvents.ts` 内监听组批量释放、释放后才注册、总线旧代挂接迟到、最后一个订阅者离开都经过 `stopQuietly`。先阻止旧回调交付，再逐个退订。挂接失败仍按原逻辑补读或重试；本单不调整其他直接退订的调用方。
- **05 · 13/13 处警告调用。** `App`、`WinCtrls`、`captureSources`、`state/tagging`、`EagleSmartFolderReport`、`LegacyNameNotice`、`stateEvents` 各一处，`Update`、`CaptureRecovery`、`usePendingRequest` 各两处。相同坏对象都经过 `src/runLog.ts`。尤其要保住监听失败后按顺序执行的 `onMissed` 和下一次取请求。全局未捕获错误和渲染错误已有固定事件，保持独立。

五单各自只改一个生产文件及对应测试，共 11 个不同路径。具体文件以 JSON 的 `write_paths` 为准。04 和 05 都运行事件测试，但只有 04 可编辑它，两单应分别在原始主线上通过。无需删除旧路径、变更数据库、迁移存储或等待其他单合并。任一单可单独 revert，恢复表中旧行为；回滚不会找回用户已主动清掉的历史，也不会撤回已写的日志。

## 07:26 派发与 07:50 收口

1. 每单独立云工作区，从当时最新 `origin/main` 分支。派发前再次比对开放 PR 和 Board。核对时 GitHub 开放 PR 未命中这 11 个路径；此环境无 Vercel CLI 和 Board 凭据，无法确认未公开占用。若发现冲突，仅暂缓命中的单。队列内部按完整路径互斥。
2. 07:26–07:30 装依赖并复现，07:30–07:36 最小修复、定向转绿，尽早启动全量检查。07:41–07:46 争取交回 PR，留四分钟处理异常。时间是估算，远端 CI 可能晚于本地检查。07:50 硬截止，未通过项单列，08:00 前按 SHA 收割。
3. 收件时核对 Ready、目标 main、实际 diff 属于白名单、失败前后证据、`verify_cmd` 退出码及远端 CI。只读日志尾部不能证明成功。队列无需先合并到 main，每个 `prompt` 已带齐分支、写集、复现、验收和交卷要求。

### 编排端批量入口

在已配置目标仓库、支持指定云参数的编排端运行下面的 Python 3 命令。它直接从本 PR 分支读取队列，按参数数组传递多行提示，避免 shell 拆词。默认只预检，确认派发时把首行改为 `python3 - --dispatch <<'PY'`。本工作区的 `codex exec --help` 未列出 `--cloud` 和 `--effort`，故显式检查，避免误在一个本地工作区并发切分支。也可由现有编排器直接逐项读取 `prompt`。

```bash
python3 - <<'PY'
import concurrent.futures as cf
import json, subprocess as sp, sys
from datetime import datetime, timezone
branch = "docs/hunter-10-astra-self-dispatch-plan"
path = "docs/audit-2026-12-31/h10-dispatch-queue.json"
sp.run(["git", "fetch", "origin", branch], check=True)
jobs = json.loads(sp.check_output(["git", "show", f"FETCH_HEAD:{path}"]))
paths = [p.casefold() for j in jobs for p in j["write_paths"]]
assert len(jobs) == len({j["id"] for j in jobs}) == len({j["branch"] for j in jobs}) == 5
assert len(paths) == len(set(paths)) == 11
for j in jobs:
    print(j["id"], j["title"], j["write_paths"], flush=True)
if sys.argv[1:] != ["--dispatch"]:
    sys.exit(0)
if datetime.now(timezone.utc) >= datetime(2026, 12, 30, 23, 50, tzinfo=timezone.utc):
    sys.exit("已过本轮截止时间，未派单")
help_text = sp.check_output(["codex", "exec", "--help"], text=True)
if not all(flag in help_text for flag in ("--cloud", "--effort")):
    sys.exit("当前 CLI 缺少指定云参数，未派单")
def launch(job):
    args = ["codex", "exec", "--cloud", "--model", "gpt-6.3-astra", "--effort", "persistent"]
    result = sp.run(args + [job["prompt"]], stdin=sp.DEVNULL)
    print(job["id"], result.returncode, flush=True)
    return result.returncode
with cf.ThreadPoolExecutor(max_workers=len(jobs)) as pool:
    codes = list(pool.map(launch, jobs))
sys.exit(int(any(codes)))
PY
```

派发命令成功只说明命令返回成功。逐单以 PR 和检查为准，失败时按 ID 单独核查，避免重复齐射。
