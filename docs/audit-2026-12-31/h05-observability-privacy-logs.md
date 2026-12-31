# H05 日志脱敏、崩溃诊断与自助排障

基线 `origin/main@c4b4cb0b27ad2cf9302c26cc109f110b93df9025`。以下行号均相对该提交。前端实测用生产版 React、jsdom、合成数据和替代 Tauri 传输，计数到 IPC 为止。Rust 核心库使用锁定依赖，在 Linux 临时目录编译，集成测试用 1.95.0，单元测试用仓库指定的 1.100.0。Windows 应用壳按源码追踪，未运行桌面应用。下文修复均为建议，未改产品代码。

建议先处理 **06** 的锁重入和 **13** 的旧凭据迁移提示，再合并 **07** 的写失败限流。**01–03、12** 涉及分享范围和控制台原文，**04–05** 是持续失败触发的重复工作，**08–11** 影响证据保存和画师自助定位。

| 验证 | 观察范围 |
| --- | --- |
| `npm run check -- runLog commandError ErrorBoundary SettingsPanel.diagnostics` | 72 项通过。03、04、09 另用生产构建模块注入合成失败，分别观察控制台、IPC 和界面字符串。 |
| `cargo test --locked -p kinshoko-core --test integration -- run_log:: subscription:: diagnostics:: data_dirs::` | 原基线 123 项通过（含 22 项运行日志测试），不含下文新增的复现断言。 |
| 独立 Rust 测试二进制 | 从内存编译建议改动后的 `log_event.rs`、`run_log.rs`，使用原有计时模块和核心类型。22 项原日志集成测试、3 项模块测试以及 01、08、12 的三个新断言共 28 项通过，三个新断言在原版均失败。没有修改仓库源码。 |

## 01 · 中危 · 关闭日志后，诊断包仍会收进超过七天的活动记录

**实测**　在 `crates/kinshoko-core/tests/run_log.rs:17-38` 的固定时钟下用下面的断言。第 1 天记一次截图后关闭日志，第 9 天直接导出，观察到 `logs/run-2026-10-21.jsonl`。当前 ZIP 仍包含第 1 天的 `captureStarted`。画师按 `docs/install.md:42-44` 的“最近 7 天”分享 ZIP 时会多交出活动时间。没有自动上传。

```rust
#[test]
fn expired_capture_is_not_shared() {
    let dir = tempfile::tempdir().unwrap();
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = open(dir.path(), &clock);
    log.record(LogEvent::CaptureStarted);
    log.set_enabled(false);
    clock.advance(8 * DAY_MS);
    let zip = dir.path().join("report.zip");
    log.export(&zip, "report").unwrap();
    assert!(!unzip_logs(&zip).contains("captureStarted"));
}
```

**证据**　`crates/kinshoko-core/src/diagnostics/run_log.rs:79-85,185-191,204-210,267-283,308-324,363-370` 只在启用时打开或换文件时清理。关闭后重启也跳过清理。`run_files` 只按名称格式筛选，导出逐个打包。`src-tauri/src/diagnostics.rs:137-165` 允许日志关闭时导出。`crates/kinshoko-core/tests/run_log.rs:219-226` 明确要求关闭时不动旧文件。

**修复**　在 `export` 第 274 行前取一次本地日期，替换循环头，在创建 ZIP 条目之前过滤。保持关闭时不改动本地文件，文档第 44 行同步说明关闭期间停止清理。若本机时钟回拨，也排除未来日期。

```rust
let today = date(self.inner.clock.now());
let oldest = shift_day(&today, -(KEEP_DAYS - 1));
for name in run_files(&self.inner.dir)?.into_iter().filter(|name| {
    day_of(name).is_some_and(|d| d >= oldest.as_str() && d <= today.as_str())
}) {
    // 沿用原 275–281 行
}
```

## 02 · 中危 · 启动失败和分享包清理把真实目录写入 stderr

**触发与证据**　用可捕获标准错误的启动器，或在开发构建下观察。`src-tauri/src/main.rs:1-2` 的 Windows 发布版默认不弹控制台。下列输出都绕过运行日志开关，路径在用户目录下时含账户名。只有外部捕获并保存 stderr 才能据此推断落盘。

| 触发 | 路径如何进入输出 |
| --- | --- |
| 数据目录无法创建、写入或加启动锁 | `src-tauri/src/data_dirs.rs:89-104,166-173,259-265` 及 `src-tauri/src/ui_text.rs:89-93` 将根目录插入对话框文案，`src-tauri/src/lib.rs:38-43,58,79` 原样打印。可用临时普通文件作为 `KINSHOKO_DATA_DIR`，使创建同名目录失败。 |
| 正式版迁移旧数据失败 | `src-tauri/src/data_dirs.rs:77-85,118-136` 旧数据完整时直接打印新根，旧数据不完整时暂存路径经上述启动错误出口打印。`crates/kinshoko-core/src/data_dirs.rs:282-295` 回滚失败还会打印暂存目录。 |
| `desk.json` 读不出 | `src-tauri/src/desktop/mod.rs:265-286` 与 `src-tauri/src/ui_text.rs:105-109` 将文件全路径和原因一并打印。坏文件夹具见 `src-tauri/src/run_log.rs:404-423`，其中 JSONL 只断言了 `groupIo`。 |
| 分享包写入失败且暂存目录有外来文件 | `src-tauri/src/library/share_package.rs:351-353,376,409-415,434-440` 把图库末级名称换成 UUID，但保留画师选的父目录。`src-tauri/src/library/tests.rs:808-821` 已能触发。 |

```sh
cargo test -p kinshoko --lib share_cleanup_refuses_foreign_files_in_the_private_stage -- --nocapture
```

**实测**　调用 `crates/kinshoko-core/src/data_dirs.rs:181-191,232-245` 的 `migrate_legacy_with`，临时旧根只放 `settings.json`，首次改名成功，此后均返回 `PermissionDenied`。stderr 实际含 `/Users/AUDIT/data.migrating`。分享包分支可在有应用壳依赖的环境用上面的命令复现。

**修复**　按注释逐处替换打印语句，保留本地对话框、恢复路径、原错误返回及清理保护。不要再插入 `Display` 原文。

```rust
// src-tauri/src/lib.rs:40
let _ = std::io::Write::write_all(&mut std::io::stderr(), b"startup.failed\n");
// src-tauri/src/desktop/mod.rs:281
let _ = std::io::Write::write_all(&mut std::io::stderr(), b"desk.open.failed\n");
// src-tauri/src/data_dirs.rs:121-124
let _ = std::io::Write::write_all(&mut std::io::stderr(), b"migration.fallback\n");
// crates/kinshoko-core/src/data_dirs.rs:292-295
if result.is_err() {
    let _ = std::io::Write::write_all(&mut std::io::stderr(), b"migration.rollback.failed\n");
    return false;
}
// src-tauri/src/library/share_package.rs:409-414
if result.is_err() && cleanup_stage(&stage, id.as_deref()).is_err() {
    let _ = std::io::Write::write_all(&mut std::io::stderr(), b"share.cleanup.failed\n");
}
```

## 03 · 中危 · React 错误边界已恢复，控制台仍收到原异常

**实测**　用 `src/ui/ErrorBoundary.test.tsx:36-49,60-73` 同样的抛错子组件，在 `settings-dialog` 下抛 `Error("C:/Users/AUDIT/PRIVATE_TAG")`。生产构建的 `console.error` 收到的对象含完整合成路径，回退界面正常显示，日志 IPC 只有 `render:settings-dialog`。这证明异常已有的内容会被打印，不能由此推定真实凭据曾进入异常。

**证据**　`src/entries/bootstrap.tsx:47-54` 创建根时没有配置 `onCaughtError`。`package-lock.json:2508-2509` 锁定的 React DOM 19.3.0 在安装后的 `node_modules/react-dom/cjs/react-dom-client.production.js:6185-6186,6203-6205,18581-18591` 默认调用 `console.error(error)`。`src/ui/ErrorBoundary.tsx:41-46` 的去重只管自身日志。测试第 25-27 行替换了控制台方法，第 70-73 行只查 IPC。

**修复**　在共享入口给根传第二参数。保留 `componentDidCatch` 的区域事件，避免重复上报。内存替换后同一用例的控制台捕获为零，回退和一条 IPC 都保留。

```tsx
createRoot(document.getElementById("root")!, {
  onCaughtError: () => {}, // ErrorBoundary 已发送固定事件
}).render(
  <StrictMode>
    <ErrorBoundary surface={`window:${view}`} fallback={fallback}>
      <TipProvider>{ui}</TipProvider>
    </ErrorBoundary>
  </StrictMode>,
);
```

## 04 · 中危 · 钉图按键记录已结束，诊断页仍会每秒读一次并反复记错

**实测**　挂载 `DiagPage`，打开运行日志，替代的 `pinDiagnostics("read")` 首次返回 `1`，随后每次拒绝一个新的 `commandFailure({code:"system",detail:"AUDIT"})`。手动推进 125 次已注册的 1,000 ms 回调，每次等异步结果提交。保留真实镜像、React hooks 和错误格式化，替换展示组件。原版共读取 126 次、调用 `setError` 和 `log_frontend` 各 125 次，镜像仍是 `1`，定时器仍在。只替换下方停止条件和依赖后，读 2 次、报错 1 次、日志 IPC 1 次，定时器已清除。

**证据**　`crates/pin-shell/src/trace.rs:10-11,112-119,265-271` 仅记录 60 秒。`src-tauri/src/diagnostics.rs:127-132,299-317` 与 `src-tauri/src/sync.rs:18-20` 给出可持续的 `system` 失败条件，即设置锁中毒。`src/state/pinDiagnostics.ts:4-7` 和 `src/ipc/backendMirror.ts:127-145` 读失败保留旧正值。`src/settings/SettingsDiagPage.tsx:25-34,107-125` 只按该值轮询，保存附件的按钮也不会显示。`src/ipc/useBackendMirror.ts:115-124` 按对象去重，而 `src/ipc/commandError.ts:340-352,365,442-458` 每个新失败都直接调用 Tauri，不经过 `src/runLog.ts:4-18` 的 100 条限制。离开页面会停止。计数代表请求次数，不代表弹出 125 个提示或 CPU 满载。

**修复**　替换 `src/settings/SettingsDiagPage.tsx:30-34`。读取出错时停止自动轮询，保留手动停止和丢弃操作。用下方按钮手动重新同步，成功后镜像清错并按新状态恢复。按钮放在第 107 行前。

```tsx
useEffect(() => {
  if (session <= 0 || error !== null) return;
  const timer = window.setInterval(() => mirror.invalidate("session"), 1000);
  return () => window.clearInterval(timer);
}, [session, error]);
```

```tsx
{error !== null && (
  <button type="button" className="k-btn is-sm" disabled={busy}
    onClick={() => mirror.invalidate("session")}>
    <span className="k-label">{t("diag.pinRetry")}</span>
  </button>
)}
```

在 `src/i18n/locales/zh-CN/settings.ts:118-137` 的 `diag` 内加 `pinRetry: "重新读取"`，`src/i18n/locales/en/settings.ts:115-134` 同键 `"Read again"`。`src/settings/SettingsPanel.diagnostics.test.tsx:47-66` 的现有夹具可复用，重读返回 `-1` 时应显示保存附件。

## 05 · 中危 · 订阅检查结果无法写回时，30 分钟退避缩到每轮结束后 1 秒

**触发**　已登录且只有一条首次到期的普通订阅，没有来源退避。数据库仍能查询、更新持续失败，且没有取消。实测用 `Store::open` 建临时库，`Backlog::NewOnly`，假来源在网络失败与空列表成功之间交替，未连接 Pixiv。用第二个 SQLite 连接执行以下语句后，分别在模拟时刻 1、2、3、4 秒调用 `schedule::due → check → Store::list → schedule::next_due`。四轮都到期，依次返回 `Network`、`Store`、`Network`、`Store`，两个时间字段始终为空，按壳层公式均等待 1,000 ms。移除触发器后第 5 秒再模拟网络失败，写回 `last_failed_at = 5000`，等待恢复到 1,800,000 ms。

```sql
-- 仅用于临时测试库 subscriptions.db
CREATE TRIGGER no_update BEFORE UPDATE ON subscription
BEGIN SELECT RAISE(ABORT, 'test'); END;
-- 四轮后执行 DROP TRIGGER no_update
```

**证据**　`crates/kinshoko-core/src/subscription/check/mod.rs:72-75,155-164` 成功调用 `mark_checked`，失败调用 `note_error`，原请求失败时还会丢掉写回错误。SQL 在 `crates/kinshoko-core/src/subscription/store/mod.rs:229-242,400-406` 和 `crates/kinshoko-core/src/subscription/store/collection.rs:296-305`。`crates/kinshoko-core/src/subscription/schedule.rs:11-24,50-53` 两个时间都为空时返回 `now`。`src-tauri/src/subscription/mod.rs:326-339,364-381,397-417` 忽略普通错误，重新读旧行，每轮两次发布检查状态，睡眠为 `max(now - now, 1000)` 毫秒。条件不变就会反复检查。单次请求仍受 `crates/kinshoko-core/src/subscription/pixiv/requests.rs:84-100` 的间隔约束，不能把轮间等待直接换算成请求速率。

**修复**　让写回故障显式进入调度。在 `crates/kinshoko-core/src/subscription/check/mod.rs:160-164` 替换结果组合，保留取消分支原有的 `Ok(())`。壳层把整个存储不可写当作本轮停止条件，避免逐条重复请求。在 `src-tauri/src/subscription/mod.rs:384-389` 将 `check_each` 返回类型改为 `bool`，表示存储失败。

```rust
// check/mod.rs，替换末尾 match
recorded.map_err(SourceError::from)?;
result
```

```rust
// check_each 的 match 在 Err(_) 前新增
Err(SourceError::Store) => return true,
// check_each 的 for 结束后，以 false 作为尾表达式
```

```rust
// 替换原 369–371 行，先恢复界面状态
let store_failed = check_each(app, state, &due, epoch);
state.checking.store(false, Ordering::SeqCst);
publish(app);
if store_failed {
    return Duration::from_millis(schedule::RETRY_MS as u64);
}
```

这是共享存储故障下的整轮退避，其他订阅也会等，已有 `poke` 仍能提前唤醒。回归要覆盖网络失败且 `note_error` 也失败、成功但 `mark_checked` 失败、正常取消三种结果。

## 06 · 高危（双重 I/O 故障） · 写日志报错可让 panic 钩子重入同一把锁

**触发**　已安装 panic 钩子且日志开启。按 `crates/kinshoko-core/tests/run_log.rs:92-109` 让当天日志路径被同名目录占用，同时 stderr 指向写入会返回错误的流。单独缺少控制台不等于写入出错。可在支持 `/dev/full` 的环境中以该设备替代 stderr，隔离子进程并设超时。

**证据**　`crates/kinshoko-core/src/diagnostics/run_log.rs:214-219,242-246,298-300` 持有 `MutexGuard` 时调用 [写失败会 panic 的 eprintln!](https://doc.rust-lang.org/std/macro.eprintln.html#panics)。解栈释放锁之前，`src-tauri/src/run_log.rs:69-80,93-96` 的钩子同步调用同一个 `RunLog::record`。标准库 [Mutex::lock](https://doc.rust-lang.org/std/sync/struct.Mutex.html#method.lock) 对同线程二次获取不保证正常返回，可能阻塞或再次 panic。若本来就在记录其他 panic，输出失败会在钩子内再次 panic。

**实测**　Linux 子进程使用真实 `RunLog`，钩子打印进入标志后按壳层同样的方式调用 `log.record(LogEvent::Panic { … })`，之后才打印返回标志。`timeout 2s` 下仅见进入标志，退出码 124。换用第 06、07 项改法后子进程正常退出，退出码 0。此结果只覆盖该故障组合。

下面的超时用例也只输出 `entered`。将下段放入 `crates/kinshoko-core/tests/run_log.rs`，单独运行 `timeout 2s <已编译的 integration 测试二进制> panic_reentry_probe --ignored --nocapture 2>/dev/full`。仅用于隔离进程，避免让正常套件卡住。

```rust
#[test]
#[ignore = "run only in an isolated process with an external timeout"]
fn panic_reentry_probe() {
    let dir = tempfile::tempdir().unwrap();
    let log = open(dir.path(), &TestClock::at(OCT_21_AFTERNOON));
    std::fs::create_dir(dir.path().join("run-2026-10-21.jsonl")).unwrap();
    let sink = log.clone();
    std::panic::set_hook(Box::new(move |_| {
        println!("entered");
        sink.record(LogEvent::Panic { line: 1 });
        println!("returned");
    }));
    log.record(LogEvent::CaptureStarted);
}
```

**修复**　把第 243 行改为忽略 stderr 的写错误并先释放日志锁。另把 `record` 从第 216 行起的主体提为 `fn record_locked(&self, mut state: MutexGuard<'_, State>, mut event: LogEvent)`，钩子只尝试取锁。保留 `previous(info)`，避免吞掉已有崩溃处理。

```rust
// 在 record_locked 的 append 出错分支
drop(state);
let _ = writeln!(io::stderr(), "run_log.append_failed {:?}", e.kind());
```

```rust
// impl RunLog
pub fn record(&self, event: LogEvent) {
    self.record_locked(self.lock(), event);
}
pub fn record_panic(&self, line: u32) {
    if let Ok(state) = self.inner.state.try_lock() {
        self.record_locked(state, LogEvent::Panic { line });
    }
}
```

```rust
// src-tauri/src/run_log.rs:76-78
if let Some(log) = log() {
    log.record_panic(info.location().map_or(0, |loc| loc.line()));
}
```

## 07 · 中危 · 写入持续失败时，每张失败缩略图都能再触发一次目录扫描和 stderr 输出

**触发**　开启日志，在第一次成功写入前堵住当天文件。沿用 `crates/kinshoko-core/tests/run_log.rs:92-113` 的同名目录，移除目录前以同一时刻连续提交 250 个 `PximgFailure::Timeout`，实测 stderr 250 行，内存替换下方改法后仅 1 行。`src-tauri/src/subscription/browse.rs:347-359` 在订阅状态或账号不可用时每次读图均提交一次。

**证据**　`crates/kinshoko-core/src/diagnostics/run_log.rs:79-85,220-229,242-262,363-374` 只有成功才建立 60 秒合并窗口。失败既不设置窗口，也没有可复用的 `current`，下一条会在日志锁内重新打开、清理并输出失败。每条由外部事件驱动。`crates/kinshoko-core/src/diagnostics/run_log.rs:22-24` 的 20 MiB 轮转限制只管 JSONL，外部重定向的 stderr 不受它约束。

**修复**　在 `crates/kinshoko-core/src/diagnostics/run_log.rs:64-69` 的 `State` 增加 `write_failed_ms: Option<i64>` 和 `cooling: bool`，由现有 `Default` 初始化。首次失败允许立即再试一次，兼容 `crates/kinshoko-core/tests/run_log.rs:743-762` 的同一时刻恢复用例。连续失败才冷却，单独限制 stderr，保留按成功写入计算的图片合并窗口。

```rust
// 紧接 let now = self.inner.clock.now();
let recent = state.write_failed_ms.is_some_and(|last|
    (0..1_000).contains(&now.unix_ms.saturating_sub(last))
);
if state.cooling && recent && !matches!(&event, LogEvent::Panic { .. }) {
    return;
}
// 替换 242–246，同时采用 06 的非 panic 输出
if let Err(e) = self.append(&mut state, &date(now), &bytes) {
    state.cooling = state.write_failed_ms.is_some();
    state.write_failed_ms = Some(now.unix_ms);
    drop(state);
    if !recent {
        let _ = writeln!(io::stderr(), "run_log.append_failed {:?}", e.kind());
    }
    return;
}
state.write_failed_ms = None;
state.cooling = false;
if let Some(kind) = pximg_kind {
    state.pximg.insert(kind, (now.unix_ms, 0));
}
```

在第 208、291 行清空计数时一并设 `state.write_failed_ms = None; state.cooling = false;`。同一毫秒的 250 次写失败只应尝试两次、输出一次，下一秒可恢复。代价是冷却期间也会丢弃其他普通事件，第 06 项的 panic 事件已跳过冷却。

## 08 · 中危 · 导出失败先截断同名旧包，排障证据丢失

**实测**　在临时目录用哨兵字节代表旧文件，再创建符合日志命名的目录触发读取错误。导出返回错误，原字节已被替换为以 `PK` 开头的不完整报告。下面的回归用例放入 `crates/kinshoko-core/tests/run_log.rs` 即可。`src-tauri/src/diagnostics.rs:145-157` 的默认文件名只精确到分钟，连续保存并确认覆盖可选中同一目标。

```rust
#[test]
fn failed_export_preserves_existing_file() {
    let dir = tempfile::tempdir().unwrap();
    let log = open(dir.path(), &TestClock::at(OCT_21_AFTERNOON));
    let to = dir.path().join("report.zip");
    std::fs::write(&to, b"prior").unwrap();
    std::fs::create_dir(dir.path().join("run-2026-10-21.jsonl")).unwrap();
    assert!(log.export(&to, "report").is_err());
    assert_eq!(std::fs::read(to).unwrap(), b"prior");
}
```

**证据**　`crates/kinshoko-core/src/diagnostics/run_log.rs:267-284,308-324` 的 `File::create(to)` 在枚举和读取日志前截断旧文件。枚举只验名称，`fs::read` 遇目录必失败。即使没有同名目录，写到一半空间不足也走同一路径。

**修复**　用 `crates/kinshoko-core/Cargo.toml:122` 已有的 `tempfile`。在同目录写完 ZIP 后才替换目标。第 270 行和第 283 行分别换成以下两段，中间保留原写入逻辑。

```rust
let parent = to.parent().filter(|p| !p.as_os_str().is_empty())
    .unwrap_or_else(|| Path::new("."));
let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
let mut zip = zip::ZipWriter::new(tmp.as_file_mut());
```

```rust
zip.finish()?.sync_all()?;
tmp.persist(to).map_err(|e| e.error)?;
```

## 09 · 中危 · 导出失败提示画师去找不存在的详情

**实测**　把 `src-tauri/src/diagnostics.rs:278-297` 的失败结构送入真实中文词条和 `errorText(commandFailure(...))`，得到“保存诊断信息失败：出了点问题，详情在运行日志里”。只要保存目录在确认后消失就能触发。运行日志关闭时也一样。

**证据**　`src/settings/SettingsPanel.tsx:106-107`、`src/RuntimeSupport.tsx:50-64` 接收错误。`src-tauri/src/diagnostics.rs:163-177` 包装 `system`，`src/ipc/commandError.ts:365-370,414-430` 递归套用 `src/i18n/locales/zh-CN/errors/shell.ts:15` 与 `src/i18n/locales/zh-CN/errors/library.ts:3-4`。`src-tauri/src/run_log.rs:168-175` 与 `crates/kinshoko-core/src/diagnostics/log_event.rs:36-50` 只留下 `system`，`crates/kinshoko-core/src/diagnostics/run_log.rs:214-218` 在关闭时直接返回。`src/ipc/commandError.test.ts:267-284` 观察的是 IPC 字符串，不能证明磁盘上有原文。

**修复**　`formatCommandError` 的 `switch` 中增加下方分支。保留 `runLogNotOpen` 等具体原因。`src/i18n/locales/zh-CN/errors/library.ts:4` 和 `src/i18n/locales/en/errors/library.ts:4` 的 `generic` 分别改成“操作没有完成，请重试”和 `"The action didn't finish. Try again."`，更新上述测试。不要把底层错误详情放回界面或 JSONL。

```ts
case "diagnosticsSaveFailed":
  if (error.cause.code === "system") {
    logDiagnostic(error.cause);
    return t("diagnosticsSaveRetry");
  }
  return t("diagnosticsSaveFailed", { cause: formatCommandError(error.cause) });
```

```ts
// src/i18n/locales/zh-CN/errors/shell.ts:15 旁
diagnosticsSaveRetry: "诊断信息未保存，请检查可用空间或换个文件夹重试",
// src/i18n/locales/en/errors/shell.ts:15 旁
diagnosticsSaveRetry: "Couldn't save diagnostics. Check free space or try another folder.",
```

## 10 · 中危 · 崩溃区域和图库操作在落盘时各自合并，无法定位失败步骤

**触发与证据**　日志开启时，在设置对话框和查看器分别触发渲染异常。`src/ui/ErrorBoundary.tsx:41-46`、`src/runLog.ts:49-52` 和 `src/ipc/invoke.ts:13-35` 只发送预定义区域，`src-tauri/src/run_log.rs:170-175` 再交给 `crates/kinshoko-core/src/diagnostics/log_event.rs:36-50`。后者把所有 `render:` 前缀压成 `render`。`src-tauri/src/library/maintenance.rs:39-41,166-174` 的升级和移动核对失败则都经 `src-tauri/src/run_log.rs:104-114`、`crates/kinshoko-core/src/diagnostics/log_event.rs:30-34,270-276` 跳过 `site` 且丢弃 `detail`。实测投递 `render:settings-dialog` 和 `render:library-viewer` 分别得到 `frontend / error / render`，升级和移动两条均为 `problem / warn / redacted`。只看这两组记录无法区分区域或操作。同样的筛选还会在导出时由 `crates/kinshoko-core/src/diagnostics/log_event.rs:63-67` 重新执行。

**修复**　在 `Detail::frontend` 第 40 行的 `match` 首部加入精确匹配，保留原未知值回退。在 `problem` 内只映射固定站点，仍不格式化错误对象。经导出复核后仍能保留这些固定值，旧记录已经丢失的区域无法补回。严禁直接序列化任意 `site`，`crates/kinshoko-core/tests/run_log.rs:414-421` 就用私有文字测试了该入口。

```rust
"render:window:main" | "render:window:capture" | "render:window:desktop-menu"
| "render:window:fidelity-gate" | "render:desktop-menu" | "render:library-workspace"
| "render:library-viewer" | "render:subscriptions" | "render:empty-workspace"
| "render:create-library-dialog" | "render:settings-dialog" | "render:legacy-name-wizard"
| "libraryUpgradeFailed" | "libraryMoveFailed" => message,
```

```rust
// src-tauri/src/run_log.rs:113
detail: match site {
    // 不上界面：运行日志的固定操作
    "升级图库" => Detail::frontend("libraryUpgradeFailed"),
    // 不上界面：运行日志的固定操作
    "移动图库" => Detail::frontend("libraryMoveFailed"),
    _ => Detail::new(detail),
},
```

回归同时断言 `render:PRIVATE_TAG` 仍只得到 `render`，真实错误描述不进入 ZIP。

## 11 · 中危 · pixiv 登录窗口关闭后，断网和主动取消显示相同

**触发**　从未登录状态发起登录。窗口已建好，收到回调后换取会话时断网，或者会话已取得但本地写入失败。`crates/kinshoko-core/src/subscription/pixiv/auth.rs:107-117,157-169` 与 `crates/kinshoko-core/src/subscription/pixiv/api.rs:322` 将传输失败投影为 `AuthError::Network`。`crates/kinshoko-core/src/subscription/pixiv/account.rs:188-195` 先写文件再改变账号，写失败仍未登录。

**证据**　`src-tauri/src/subscription/login.rs:145-179,199-235` 在独立线程完成登录，建窗命令已经可以返回成功。后续这两种失败只写 stderr，然后清掉等待状态、关闭窗口、发布普通状态。`src/subscriptions/accountActions.ts:9-15` 的 `catch` 接不到。`src-tauri/src/subscription/mod.rs:284-301` 没携带本次失败。`src/pixiv/SubscriptionsMain.tsx:46-49,76-91`、`src/subscriptions/SubscriptionsEmpty.tsx:22-35` 和 `src/i18n/locales/zh-CN/subscriptions.ts:84-87` 又显示“登录 pixiv，开始订阅”。画师无法判断是检查网络还是本机存储。`AuthError` 的定义在 `crates/kinshoko-core/src/subscription/pixiv/auth.rs:67-75`，这里的调试打印没有 Token 字段。

**修复**　复用 `src-tauri/src/desktop/win32/mod.rs:67-78` 的系统提示。在 `finish_login` 第 206 行后加入以下声明，保留第 210-215 行过期请求检查。仅修改第 219-220 行的写失败分支及第 229 行换取失败分支，目录清理失败不能误报为未登录。

```rust
use crate::ui_text::Text;
use kinshoko_core::subscription::pixiv::AuthError;
let mut failure = None;
```

```rust
// 219–220，保留后面的 } else if ...
if state.account.logged_in(session).is_err() {
    failure = Some(Text::LoginSaveFailed);
```

```rust
// 229
Err(e) => failure = Some(match e {
    AuthError::Network => Text::LoginOffline,
    AuthError::RateLimited => Text::LoginLimited,
    _ => Text::LoginRetry,
}),
```

```rust
// 234 后，已释放登录锁并发布状态。取消或过期的请求不会走到这里。
#[cfg(windows)]
if let Some(key) = failure {
    crate::desktop::win32::show_error(crate::ui_text::text(Text::LoginTitle), crate::ui_text::text(key));
}
#[cfg(not(windows))]
let _ = failure;
```

在 `src-tauri/src/ui_text.rs:9-20` 的 `Text` 增加 `LoginTitle, LoginSaveFailed, LoginOffline, LoginLimited, LoginRetry,`，第 63 行的 `match` 加入以下分支。用模拟网络错误、写失败和用户取消分别验证只显示一次对应提示、取消不提示。

```rust
Text::LoginTitle => pick(en, "登录 pixiv", "Sign in to pixiv"),
Text::LoginSaveFailed => pick(en, "登录未保存，请检查数据文件夹的写入权限后重试",
    "Couldn't save the sign-in. Check write access to the data folder and try again."),
Text::LoginOffline => pick(en, "登录未完成，请检查网络后重试",
    "Sign-in didn't finish. Check your connection and try again."),
Text::LoginLimited => pick(en, "登录请求过于频繁，请稍后重试",
    "Too many sign-in requests. Try again later."),
Text::LoginRetry => pick(en, "登录未完成，请重新登录",
    "Sign-in didn't finish. Please sign in again."),
```

## 12 · 中危 · “清除日志”返回成功，旧版使用记录仍留在磁盘

**实测**　升级前留下两份使用记录，启动时关闭运行日志，直接在设置页点清除。`clear()` 返回 `Ok(())`，目录仍含 `["notes.txt", "usage.1.jsonl", "usage.jsonl"]`。两份旧记录未被清除，也没有随 `run-*.jsonl` 一起导出。以下用例放入 `crates/kinshoko-core/tests/run_log.rs`。

```rust
#[test]
fn clear_removes_legacy_even_if_disabled() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["usage.jsonl", "usage.1.jsonl", "notes.txt"] {
        std::fs::write(dir.path().join(name), b"synthetic").unwrap();
    }
    let clock = TestClock::at(OCT_21_AFTERNOON);
    let log = RunLog::open(dir.path(), false, Arc::new(clock));
    log.clear().unwrap();
    assert_eq!(files(dir.path()), ["notes.txt"]);
}
```

**证据**　`src/settings/SettingsDiagPage.tsx:72-96` 在开关关闭时仍允许清除，`src-tauri/src/run_log.rs:147-156` 委托核心处理。`crates/kinshoko-core/src/diagnostics/run_log.rs:27-28,185-191,288-296,308-339` 仅在启用时打开日志才尝试删除 `LEGACY`，清除只枚举 `run-` 前缀。`crates/kinshoko-core/tests/run_log.rs:631-642` 用启用状态创建日志，旧文件在清除前已被移除，因而漏掉关闭分支。`docs/install.md:44` 告知画师旧记录已并入运行日志，清除会删除已记录的内容。

**修复**　在 `clear` 第 294 行后、返回成功前加入精确的旧文件名单。仅忽略不存在，其他失败经现有 `clearRunLogFailed` 返回给画师。无需在关闭状态启动时主动删文件。

```rust
for name in LEGACY {
    match fs::remove_file(self.inner.dir.join(name)) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
}
```

## 13 · 高危（已有旧版凭据） · 旧登录文件加密迁移失败时，明文保留且启动报告没有提示

**复现**　只用仓内临时目录和合成数据。下面的现有用例在 Linux 上通过。`crates/kinshoko-core/src/subscription/pixiv/account/tests.rs:145-167` 明确断言迁移中断后仍为 `LoggedIn`、原文件逐字未变、没有明文临时副本。Linux 的 `crates/kinshoko-dpapi/src/lib.rs:125-132` 会在替换前返回不支持。Windows 可用同一测试的 `fail_next_replace_for_test` 注入替换失败，未在这里执行 Windows 版本。

```sh
cargo test --locked -p kinshoko-core --lib interrupted_migration_keeps_the_login
```

**证据**　`crates/kinshoko-core/src/subscription/pixiv/account.rs:101-108,126-159,402-409,452-484` 读到旧格式后丢弃 `write` 结果，继续采用旧登录。加密失败或最终改名失败时，旧 `pixiv-account.json` 中原有的 `refreshToken` 仍是明文。`src-tauri/src/subscription/mod.rs:198-206` 只收到临时文件和待删除标记的处理结果，画师无法得知加密尚未完成。下次启动会重试，持续失败则持续保留。这里没有向运行日志写入 Token，也没有生成新的明文副本。

**修复**　沿用现有保留登录及下次重试的行为，新增固定的迁移失败信号，不把文件内容或系统错误交给界面。先让画师知道风险并能选择退出登录清理。`crates/kinshoko-core/src/subscription/pixiv/account.rs:197-208` 已有退出时清理主文件与临时文件的路径，不能自动删除唯一的旧登录文件。

```diff
 pub struct OpenedAccount {
+    pub migration_failed: bool,
     pub account: PixivAccount,
@@
     let mut pending_removal_error = None;
+    let mut migration_failed = false;
@@
-        read(&path)
+        read(&path, &mut migration_failed)
@@
     OpenedAccount {
+        migration_failed,
         account: PixivAccount {
@@
-fn read(path: &Path) -> Option<Saved> {
+fn read(path: &Path, migration_failed: &mut bool) -> Option<Saved> {
@@
-            let _ = write(path, &saved);
+            *migration_failed = write(path, &saved).is_err();
             Some(saved)
```

```rust
// src-tauri/src/subscription/mod.rs:199 后，避免仅靠运行日志开关报告
#[cfg(windows)]
if opened_account.migration_failed {
    use crate::ui_text::{Text, text};
    crate::desktop::win32::show_error(text(Text::LoginTitle), text(Text::LoginMigrationFailed));
}
```

复用第 11 项 `LoginTitle`，在 `src-tauri/src/ui_text.rs:9-20,63-75` 增加 `LoginMigrationFailed` 及下方分支。仅当迁移确实失败才提示。第 479 行的标记清理也可能在替换成功后报错，因此文案不声称文件一定仍为明文。

```rust
Text::LoginMigrationFailed => pick(en,
    "旧登录信息可能仍未加密。请检查数据文件夹的写入权限后重启，或退出 pixiv 登录清除记录。",
    "Saved sign-in data may still be unencrypted. Check folder permissions and restart, or sign out of pixiv to clear it."),
```

将上述测试第 162 行改成下面三行，保留原有登录状态和临时文件断言。另测成功迁移、无文件和已加密三种情况均不提示。

```rust
let opened = PixivAccount::open_with_report(dir.path(), true);
assert!(opened.migration_failed);
let account = opened.account;
```
