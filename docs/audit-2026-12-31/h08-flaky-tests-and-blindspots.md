# H08 · 哪些测试会偶发失败，哪些回归能溜过去

基线为 `origin/main` 的 `f088d0fc5fd9ca96c9d828d56f672f4d61aceeca`（2026-12-31，北京时间）。下文行号均指这个提交。片段是建议的修改，仓库中只新增本报告。

共 33 项，按可复现的前端时序、恢复、线程与时钟、Windows 清理、预算与退出、端口分组。先修 **F1–F3**。三条都能在不改产品代码的情况下让正常实现报错，控制同一处时间后通过。**B5** 在两个窗口交错完成时实测丢失焦点，可直接按给出的事件次序补回归测试。再补 **B1–B3** 对恢复写入、回滚、再次启动的断言。否则一处 Windows 文件占用既可以把正确实现打红，也可以让故障注入根本没跑到目标点就变绿。

- **高** 表示会误判恢复、数据持久化或安全模式等关键保证，或已有同一断言的 CI 红灯和本地复现。**中** 表示可让功能测试误报或漏掉指定回归，**低** 表示影响限于手动验收或性能采样。
- **复现** 指明确给出了本次实际观测的结果与扰动；**静态** 给出能越过断言边界的具体次序，不代表已在 CI 发生。**盲区** 按一个可独立触发的分支或事件顺序计，列出最接近的现有测试和它少验证的那一步，不把整个模块说成零覆盖。
- 扫描 `git ls-files` 中 909 个 Rust 文件（488 个含 `#[test…]` 或同类带命名空间的测试标注）、552 个 `src` 测试、33 个 `scripts/*.test.mjs`、31 个 `e2e` 模块及 1 个设计原型测试。核过 `crates/kinshoko-core/Cargo.toml:9-14`、`crates/kinshoko-core/tests/integration.rs:1-274`、`#[path]` / `include!` 和 `vite.config.ts:31-39` 的入口。仅用于卡死保护、轮询已发出的信号、显式虚拟时间、URL 样本和 `bind("127.0.0.1:0")` 不单独算缺陷。
- 复核入口见文末。前端扰动通过 Vitest 的 Vite `transform` 在内存改测试，B5 修复对照还临时替换了组件片段，均未写回源码。Linux 环境没有 Cargo 或 Windows 桌面，Rust 与 Win32 结论按代码路径给出，未声称实机复现。

[前端](#一前端时序) · [恢复](#二恢复链上的失败与漏测) · [Rust](#三rust-的时间与线程交错) · [Windows](#四windows-句柄与后台清理) · [预算与退出](#五预算误判与退出盲区) · [固定端口](#六固定端口) · [复核命令](#七复核记录)

## 一、前端时序

### F1 · 高 · 图片墙同时走两只钟，旧墙提前退场（复现）

`src/App.folder-directory.race.test.tsx:53-59,81-106` 用四轮真实 30 ms 放行查询，85 行只接管帧与 `performance`。进入 `src/wall/HeldWall.tsx:7,110,120-140` 后，200 ms 的 `window.setTimeout(fade, …)` 仍在走，`src/wall/useHeldView.ts:4,42-48` 还有从切视图算起的 1 s 兜底。帧没走，旧墙也能先淡出。结果是尚未派发 `load`，第 89 行就找不到未淡出的卡片，后面的焦点、Enter 和删除隔离都没测到。

[CI 作业 161556781197](https://github.com/Yukk1No/kinshoko/actions/runs/52243022761/job/161556781197) 的检查注解是 `:89:75 expected null to be truthy`。在 86 行 `await answer()` 后、推进帧前插入 `await act(() => new Promise(r => setTimeout(r, 250)))`，本地命中同一行、同一结果。注解只能证明失败位置，不能反推当时机器的负载。

把接管提前到第 69 行点击前。否则预先启动的 1 s 兜底仍会运行。第 82 行传 `await jumpAndHold([target], true)`，删去第 85 行；保留原来的帧推进和 104 行还原。27–32 行已有失败清理。以下改法在放行后额外等 250 ms 真实时间（`node:timers/promises`）也通过。

```tsx
// 第 58 行，避免等待被冻结的计时器
if (!vi.isFakeTimers()) await new Promise(resolve => setTimeout(resolve, 30));

// 第 63 行改签名，64–68 行不变
async function jumpAndHold(cards: WorkspaceCard[], timed = false) {
  // …保留 64–68 行
  const link = await row("参考 / 发型");
  if (timed) vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance", "setTimeout", "clearTimeout"],
  });
  await act(async () => { fireEvent.click(link); });
  const browsing = () => expect(app.calls("workspace_browse").length).toBeGreaterThan(1);
  if (timed) browsing();
  else await waitFor(browsing);
  return { app, answer };
}
```

### F2 · 中 · 标签分组按 Esc 前可能仍聚焦在 body（复现）

`src/search/TagGroupPicker.test.tsx:34-37,46-50,70-80` 的 `open()` 只等一次零延迟任务。`src/search/TagGroupPicker.tsx:88` 把弹层 ref 交给 Base UI；锁定的 `@base-ui/react` 1.6.0 在 `node_modules/@base-ui/react/floating-ui-react/components/FloatingFocusManager.mjs:353-404` 先排微任务，`node_modules/@base-ui/react/floating-ui-react/utils/enqueueFocus.mjs:9-23` 再排帧。让帧等 150 ms，第 74 行实收 `false`。此时派发 Esc 也可能打到文档。第 77 行的弹层消失和焦点归还同样是两个观测点。

可照 `src/test/swarm-interaction-races.test.tsx:73-79` 的做法，替换 74–80 行；`finally` 也防止失败后遗留全局监听。

```tsx
await waitFor(() => expect(popup()?.contains(document.activeElement)).toBe(true));
document.addEventListener("keydown", pane);
try {
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(popup()).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(btn));
  expect(pane).not.toHaveBeenCalled();
} finally {
  document.removeEventListener("keydown", pane);
}
```

### F3 · 中 · 自动标签首次回执实际只有 3 秒余量（复现）

`src/tagging/TaggingFeedbackProvider.test.tsx:31-35,119-131` 用真实 `Date.now() - 2000` 建夹具，挂载后 `src/tagging/TaggingFeedbackProvider.tsx:27,215-216` 再读钟，年龄须 ≤ 5000 ms。120 行之后暂停 3100 ms 才挂载，第 122 行收到空数组；反向拨钟超过 1 s 还可把 6000 ms 的旧回执算作新回执。等更久不会把过期通知等回来。

```ts
// 第 120 行之前插入。76–81 行已有 useRealTimers 清理。
vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 12) });
```

保留异步派发用的真实计时器。还可把 120、126、129 行的年龄分别改为 `5_000`、`5_001`、`5_001`，直接钉住闭区间边界。

### F4 · 中 · 60 ms 不保证纸片还在飞，另一例落地后照样绿（复现）

`src/pixiv/ArtistCardFlight.test.tsx:88-98` 和 `src/pixiv/SearchFlight.test.tsx:64-71` 均用 60 ms 代替动画进度。`src/pixiv/paperFlight.ts:75-78,110-123` 在完成时移除纸片。把手势间隔改为 1800 ms，前者在 96 行拿到另一张纸（`src/pixiv/ArtistCardFlight.tsx:29-40`）；后者仍通过，因 `src/pixiv/SearchFlight.tsx:16-24,34-49` 中“旧纸当前位置”和“已经落地的结果条”都会生成一张新纸。这里改变的是两次操作的间隔，不能推断一次阻塞主线程必然产生同样的帧序。

第 92 行前加 `const animations = vi.mocked(animate).mockClear();`，第 94 行改成以下片段。使用该文件 7–10 行的 Motion spy，暂停后再等 1800 ms 也通过。

```tsx
const calls: unknown[][] = animations.mock.calls;
const i = calls.findIndex(([from, to]) => from === 0 && to === 1);
expect(i).toBeGreaterThanOrEqual(0);
const controls = animations.mock.results[i].value as { pause(): void };
controls.pause();
const step = calls[i][2] as { onUpdate(q: number): void };
act(() => step.onUpdate(0.5));
```

搜索用例复制相同的 import 和 mock，在 `search` 前清空调用、用上段替换第 67 行。额外断言关闭时读的是飞行中的元素，`paperFlight.ts:24-27,120` 的 `shot` 会读取它的矩形。原有最后两条断言继续保留。

```tsx
const paper = plates()[0];
const read = vi.spyOn(paper, "getBoundingClientRect").mockClear();
fireEvent.click(screen.getByRole("button", { name: "关闭搜索" }));
expect(read.mock.instances).toContain(paper);
```

### F5 · 中 · 用等待 800 ms 证明 1500 ms 内仍在淡出（复现）

`src/viewer/ViewerFlight.test.tsx:522-532` 与 `src/viewer/ViewerFlight.tsx:165-180`。滚走卡片后有真实的清理计时器。把采样延至 1700 ms，第 532 行读到 null，提前采样又没有证明弹簧已经落定。只验证淡出边界时，替换 529–532 行如下，本地通过。若要保留标题里的“落地不打断”，还应把弹簧完成回调置于两次推进之间并断言节点仍在，不能单凭 1499 ms 推断弹簧落地。

```tsx
vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
try {
  fireEvent.scroll(screen.getByTestId("wall"));
  act(() => vi.advanceTimersByTime(1499));
  expect(flier()!.dataset.fading).toBe("true");
  act(() => vi.advanceTimersByTime(1));
  expect(flier()).toBeNull();
} finally {
  vi.useRealTimers();
}
```

### F6 · 中 · 图片墙撤销混入宿主机性能断言（静态）

`src/wall/Wall.remove.test.tsx:433-443` 把 2400 张逆序放回、React 提交和宿主机调度都算入 1500 ms。只要在 `act` 里被挂起超过预算，连张数和顺序都不会检查。把 441 行的阈值移至专门的性能运行，保留普通测试对结果的强制检查；在固定机器用 `npx vitest run --mode benchmark src/wall/Wall.remove.test.tsx` 继续执行原门槛。

```tsx
const started = performance.now();
act(() => putBack([...many].reverse()));
const elapsed = performance.now() - started;
expect(total()).toBe("2400");
expect(shown().slice(0, 3)).toEqual(["c0", "c1", "c2"]);
if (import.meta.env.MODE === "benchmark") expect(elapsed).toBeLessThan(1500);
```

### F7 · 中 · 画师目录把时间刚好压在整天和整月线上（复现）

`src/pixiv/PixivSubscribe.artists.test.tsx:124-132,144-148` 分别减去 2 天、150 天。`src/pixiv/PixivSubscribe.fixtures.tsx:94` 复用检查时间，`src/pixiv/ArtistIndex.tsx:189,422` 渲染时另取 `Date.now()`，`src/pixiv/ArtistIdentity.tsx:34-46` 向下取整。夹具构造完后回拨 1000 ms，实收“1 天前有新图”和“订阅 4 个月，还没有新图”，0 天对照仍通过。这里是运行中的校时，过零点本身不会触发这两条失败。

```tsx
// 第 1 行 vitest import 加 vi、afterEach。只在相关测试中，在 setList 之前固定日期
afterEach(() => { vi.useRealTimers(); });
const freeze = () => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 12) });
// 分别加在第 129、145 行前
freeze();
```

## 二、恢复链上的失败与漏测

### B1 · 高 · `backup_content_restore` 可能没打到注入点也绿，反过来又会因锁误红（静态）

`crates/kinshoko-core/tests/backup_content_restore.rs:301-322,325-331,390-416,433-445` 的父进程确实等了子进程退出。真正的问题在于两个动作的成功标准不同。

| 触发次序 | 实际结果 |
| --- | --- |
| 目标为 `content_restore_group_published@1`，但第一座图库发布时就失败，且回滚成功 | `error` 子进程只断言 `is_err()`，退出 0；原组还在、目录空、下次恢复成功，所有检查都可能通过，根本没有验证参考组发布后的撤回。 |
| 相同提前失败发生在 `exit` 支路 | 子进程第 320 行 `unwrap`，父进程等不到 99。若恢复已失败且回滚也失败，第 407 行还可能读到错误或多恢复一批。 |
| 真正命中 `exit`，之后外部句柄禁止删除发布目录里的文件 | 第 407 行直接 `unwrap`，或第 411–416 行空目录断言失败。另一个测试的 486–497 行也在退出后立刻删备份。进程结束只保证子进程的句柄退出，不能约束别的进程。 |

`crates/kinshoko-core/src/backup/target/restoring.rs:211-212,249-261,270-283` 的注入在解包后、目录改名后、参考组发布后；`crates/kinshoko-core/src/backup/target/publish.rs:7-22` 已给 **目录改名** 6 次退避，共 3150 ms。回滚走 `crates/kinshoko-core/src/backup/restore.rs:526-537`、`crates/kinshoko-core/src/backup/restore/stage.rs:91-99`，并没有沿用这一退避。`crates/kinshoko-core/tests/backup_content_restore.rs:548-553` 写入的是同名普通文件，并未持有拒绝删除的句柄。

先替换第 318 行，锁失败或回滚失败要报出原因。`crates/kinshoko-core/src/library/fault.rs:95-115` 的注入特征为 `SQLITE_FULL` 和固定诊断，转换见 `crates/kinshoko-core/src/library/error.rs:72,284`、`crates/kinshoko-core/src/backup/target/report.rs:185-189`。

```rust
use kinshoko_core::{backup::BackupError, library::Error as LibraryError};
let Err(BackupError::Library(LibraryError::Db(
    rusqlite::Error::SqliteFailure(code, Some(message))
))) = &result else {
    panic!("expected injected storage error, got {:?}", result.as_ref().err());
};
assert_eq!(code.extended_code, rusqlite::ffi::SQLITE_FULL);
assert_eq!(message, "injected storage write failure");
```

同型漏测见 `crates/kinshoko-core/tests/backup_content_definitions.rs:343-368,395-409`。它只要报告不完整且任意一项失败即可。两处都已传 `--nocapture`，可让 `fault::storage` 写命中凭据，再由父进程断言。保留原有退出码和内容比对，不要重跑整个恢复操作来消除红灯。

```rust
// library/fault.rs:108，在 if fail(point) 内、返回 SQLITE_FULL 之前
eprintln!("KINSHOKO_HIT={point}");

// 两处父进程把 let status = … .status().unwrap() 改为 let child = … .output().unwrap()
let status = child.status;
// 备份定义测试在此另加 let point = "portable_tags_publish_row";
if action == "error" {
    let log = String::from_utf8_lossy(&child.stderr);
    let hit = format!("KINSHOKO_HIT={point}");
    assert!(log.lines().any(|line| line == hit), "{log}");
}
```

### B2 · 高 · 回滚已经删掉 owner，最后删日志遇 Windows 共享冲突（盲区，静态）

`crates/kinshoko-core/src/backup/restore.rs:92-118,359-368,392-395,532-537` 先存非空清单，再删内容与暂存，最后删日志。若 Windows 读者仅锁住 `*.json` 的删除权，`stage::remove` 已经删掉 `owner` 和目录，`remove_file(path)` 才返回 32。第二次启动即使解锁，`crates/kinshoko-core/src/backup/restore/stage.rs:17-21,41-43` 把消失的暂存判为非本批所有；带清单的 v1 日志转入 `StageNotOwned`，`restore.rs:344-357,398-413` 继续写维修清单。**本批无法自动销账**。新恢复会继续处理独立批次（`crates/kinshoko-core/src/backup/target/restoring.rs:46`），不据此声称所有恢复都被阻断。

`crates/kinshoko-core/src/backup/target/report/backup_restore_tests.rs:344-349,419-456,760-798` 覆盖旧日志缺暂存，801–834 行覆盖 v2 外来文件，838–892 行覆盖清单不符。`crates/kinshoko-core/tests/backup_damaged_records.rs:639-664` 也测了损坏日志。都没有在真实回滚中锁住最后一次删除、解锁再恢复。将下面的红灯测试加到 `backup_restore_tests.rs`，复用该文件的 `journal`。`share_mode(3)` 的做法已有先例（`crates/kinshoko-core/src/package/cleanup.rs:69-98`）。

```rust
#[cfg(windows)]
#[test]
fn rollback_can_finish_after_the_journal_is_unlocked() {
    use std::os::windows::fs::OpenOptionsExt;
    let temp = tempfile::tempdir().unwrap();
    let root = std::path::absolute(temp.path()).unwrap();
    let id = "0123456789abcdef0123456789abcdef";
    let stage = root.join(format!(".kinshoko-restore-{id}.incomplete"));
    let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
    let dir = groups.restore_journal_dir();
    fs::create_dir_all(&dir).unwrap();
    fs::create_dir_all(stage.join(".read")).unwrap();
    fs::write(stage.join("owner"), id).unwrap();
    let path = dir.join(format!("{id}.json"));
    let mut record: serde_json::Value =
        serde_json::from_str(&journal(id, &stage, json!([]))).unwrap();
    record["staged"] = json!([".read"]);
    fs::write(&path, record.to_string()).unwrap();
    let held = fs::OpenOptions::new().read(true).share_mode(3).open(&path).unwrap();
    let first = crate::backup::recover_restores(&groups);
    assert!(matches!(first, Err(BackupError::Io(ref e)) if matches!(e.raw_os_error(), Some(5 | 32))));
    assert!(path.exists());
    drop(held);
    crate::backup::recover_restores(&groups).unwrap();
    crate::backup::settle_restores(&groups, &|_| false).unwrap();
    assert!(!path.exists() && !stage.exists() && !dir.join("repair.txt").exists());
    assert!(crate::backup::pending_restores(&groups).unwrap().is_empty());
}
```

修复方向是让“已完成回滚、仅余清理”可持久识别。可在删除已验证的发布物后、删除暂存前，原子写入只含清理信息的版本（保留 `stage` 和清单、清空 `libraries/groups`，用现有 `REGISTERING` 的空待办结算路径），再调用 `settle`。更新日志本身也可能被锁拒绝，失败时必须留下 owner。对 `RestoreBatch::rollback` 和 `recover` 两条调用链一起测；不可把“缺 owner”一概视为可以删目录。

可在 `crates/kinshoko-core/src/backup/restore.rs:483-537` 将私有函数改名为 `rollback_contents`，仅把末行 `stage::remove(journal)` 改为 `Ok(())`。紧接着用下面的持久化步骤交接。此为待审方案，沿用 `:315-330` 的空待办清理，不改变有库待登记的含义。旧程序兼容性和清理失败时的归属校验仍需随实现复测。

```rust
fn mark_rolled_back(path: &Path, source: &Journal) -> Result<Journal, BackupError> {
    if !source.staged.is_empty() && !stage::inventory(source)?.is_subset(&source.staged) {
        return Err(RestoreProblem::StageNotOwned.into());
    }
    let cleanup = Journal {
        version: REGISTERING,
        id: source.id.clone(),
        backup_id: source.backup_id.clone(),
        stage: source.stage.clone(),
        staged: source.staged.clone(),
        libraries: Vec::new(),
        groups: Vec::new(),
    };
    crate::atomic_file::replace_json(path, &cleanup)?;
    Ok(cleanup)
}

// 145–148 行。落盘成功后 Drop 不得再走一次内容回滚
rollback_contents(&self.journal, self.groups)?;
let mut cleanup = mark_rolled_back(&self.path, &self.journal)?;
self.finished = true;
settle(&self.path, &mut cleanup, &|_| false)

// 392–393 行。保留原有 recovered += 1
rollback_contents(&journal, groups)?;
let mut cleanup = mark_rolled_back(path, &journal)?;
settle(path, &mut cleanup, &|_| false)?;
```

若第一个错误移到了原子替换，Windows 可能报 5 或 32。修改后要在释放句柄前加 `assert!(stage.join("owner").is_file());`，验证失败时仍保留归属。另用测试钩子让替换完成、仅最后删除失败，验证下次 `settle_restores` 能清空此批。

### B3 · 高 · 发布重试的短锁、耗尽、非锁错误没有确定性覆盖（盲区，静态）

`crates/kinshoko-core/src/backup/target/publish.rs:7-22` 与 `crates/kinshoko-core/src/package/cleanup.rs:40-63,69-128` 是不同函数，后者的临时文件重试测试不会保护前者。`crates/kinshoko-core/tests/backup_duplicate_names.rs:117-188` 检查 Windows 名称、数量、再次恢复，B1 的故障点又在改名之后。删掉发布重试，正常无锁运行仍可全绿。把调用与等待作为参数传入，固定尝试次数、间隔、错误传播；不要真的睡 3 秒。

```rust
// publish.rs，复用现有 held_open、io、thread、Duration、Path
pub(super) fn publish_dir(stage: &Path, target: &Path) -> io::Result<()> {
    publish_with(|| std::fs::rename(stage, target), thread::sleep)
}

fn publish_with(
    mut rename: impl FnMut() -> io::Result<()>,
    mut pause: impl FnMut(Duration),
) -> io::Result<()> {
    for ms in [50, 100, 200, 400, 800, 1600] {
        match rename() {
            Err(e) if held_open(&e) => pause(Duration::from_millis(ms)),
            other => return other,
        }
    }
    rename()
}

#[test]
fn publication_retries_only_held_paths() {
    for failures in [1, 6, 7] {
        let mut calls = 0;
        let mut waits = vec![];
        let result = publish_with(|| {
            calls += 1;
            if calls <= failures { Err(io::Error::from_raw_os_error(32)) } else { Ok(()) }
        }, |d| waits.push(d.as_millis()));
        assert_eq!(calls, (failures + 1).min(7));
        assert_eq!(waits.as_slice(), &[50, 100, 200, 400, 800, 1600][..failures.min(6)]);
        if failures == 7 { assert_eq!(result.unwrap_err().raw_os_error(), Some(32)); }
        else { result.unwrap(); }
    }
    let mut steps = [Err(io::ErrorKind::PermissionDenied.into()), Ok(())].into_iter();
    let mut delays = vec![];
    publish_with(|| steps.next().unwrap(), |d| delays.push(d)).unwrap();
    assert_eq!(delays, [Duration::from_millis(50)]);
    let e = publish_with(|| Err(io::ErrorKind::NotFound.into()), |_| panic!("retry")).unwrap_err();
    assert_eq!(e.kind(), io::ErrorKind::NotFound);
}
```

### B4 · 高 · 文件恢复完成后取消才报错，结果页的焦点和回执缺联合断言（盲区，补测通过）

`src/backup/BackupFileRestore.test.tsx:367-376,401-421,533-540` 有同步焦点检查。`src/backup/RestoreSession.tsx:71-89` 的结果按钮随 key 重新挂载并 `autoFocus`，`src/backup/BackupFileRestore.tsx:63-66,249-251,320-327` 也有提交后主动聚焦的路径。将帧延迟至 150 ms 并在下一帧再查一次，抽测未见焦点丢失。**不能据此把这几处都定为 F2 一样的竞态。**

实际缺口在 `src/backup/BackupFileRestore.tsx:260-269,432`、`src/backup/RestoreProgress.tsx:18-26,37-40` 和 `src/backup/RestoreSession.tsx:36-54`。用户从有焦点的取消按钮发出命令，主恢复先返回成功，迟到的取消错误不能盖掉成功回执或夺走焦点，否则用户可能误判还要再恢复。`src/settings/Backup.test.tsx:1150-1169` 是文件夹入口，`src/backup/RestoreProgress.test.tsx:7-18` 只测提交阶段。下例在原文件末尾以内存注入运行通过，锁定的是未来回归，未发现现版重复恢复。

```tsx
it("H08 文件恢复取消请求晚失败，完成按钮仍保留焦点", async () => {
  const running = Promise.withResolvers<RestoreReport>();
  const cancel = Promise.withResolvers<null>();
  const fake = fakeBackend.typed({
    plan_restore_names: planNames(), backup_status: empty,
    restore_backup_file: () => running.promise, cancel_restore: () => cancel.promise,
  });
  render(<BackupFileRestore view={view({ settingsDefault: false })} onClose={vi.fn()} />);
  await chooseLocation();
  await restoreWhenReady();
  await act(() => emit("backup-status", { ...empty, restoring: { doneBytes: 1, totalBytes: 2 } }));
  const stop = await waitFor(() => {
    const buttons = screen.getAllByRole<HTMLButtonElement>("button", { name: "取消" });
    const enabled = buttons.filter(b => !b.disabled);
    expect(enabled).toHaveLength(1);
    return enabled[0];
  });
  act(() => stop.focus());
  fireEvent.click(stop);
  await waitFor(() => expect(fake.calls("cancel_restore")).toHaveLength(1));
  await act(async () => running.resolve(report));
  const done = await screen.findByRole("button", { name: "完成" });
  await waitFor(() => expect(document.activeElement).toBe(done));
  await act(async () => cancel.reject({ code: "system", detail: "late" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(document.activeElement).toBe(done);
  expect(fake.calls("restore_backup_file")).toHaveLength(1);
});
```

### B5 · 中 · 另一窗口先登记成功、当前窗口设置重试后失败，焦点实际落到 BODY（盲区，已复现）

`src/backup/BackupFileRestore.test.tsx:517-543` 先让设置重试成功，`:669-683` 在重开的备份中接收另一窗口的登记，`:741-782` 轮流点两个按钮。三者都缺少下面的交错。它不依赖 sleep；让两个 IPC 按指定顺序完成即可。

1. 图库已恢复但登记失败，偏好设置也失败。聚焦“重试设置”并点击，把这次请求挂起。`src/backup/BackupFileRestore.tsx:200-204,215-232` 持有 busy。
2. 另一窗口完成登记并发 `workspace-changed`。`src/backup/RestoreSession.tsx:71-80` 只用 `joining.busy` 阻止更新，文件设置重试没有挡住登记回执。`:113-118` 的次按钮消失，`:81-89` 主按钮的 key 从 `add` 变为 `settings`。挂载时仍禁用，`autoFocus` 不能聚焦。
3. 设置重试失败，主按钮变为可用，key 不再变化。原始实现实收 `BODY`，键盘用户失去当前操作位置。恢复命令仍只有一次。与 B4 的迟到取消错误是两条独立路径。

在 `src/backup/BackupFileRestore.test.tsx` 末尾补下面的用例。未修改组件时最后的标签名断言报 `expected 'BODY' to be 'BUTTON'`。以 Vite 内存替换下方组件片段后，先定向回跑本例和六条相邻用例，7/7 通过。再运行该文件全部 32 条原用例及 B4、B5，34/34 通过。此处验证的是 jsdom，尚未在真实 WebView2 验收。

```tsx
it("H08 另一窗口登记成功而设置重试仍未结束，失败后焦点回到重试", async () => {
  const library = report.libraries[0].library;
  const pending = { restoreId: "r1", libraries: [
    { ...library, reason: { code: "restoreRegistrationPending" as const } },
  ] };
  const failure = { code: "io", detail: "busy" };
  const later = Promise.withResolvers<never>();
  const fake = fakeBackend.typed({
    plan_restore_names: planNames(), registered_libraries: [],
    restore_backup_file: { ...report, unregistered: pending },
    preview_application_settings: settingsPreview,
    restore_application_settings: vi.fn().mockRejectedValueOnce(failure).mockReturnValue(later.promise),
  });
  render(<BackupFileRestore view={view()} onClose={vi.fn()} />);
  await chooseLocation();
  await restoreWhenReady();
  const first = await screen.findByRole("button", { name: "重试设置" });
  act(() => first.focus());
  fireEvent.click(first);
  await waitFor(() => expect(fake.calls("restore_application_settings")).toHaveLength(2));
  await act(() => emit("workspace-changed", {
    revision: "r2", libraries: [{ library, unavailable: null }],
  }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "加入列表" })).toBeNull());
  const retry = screen.getByRole<HTMLButtonElement>("button", { name: "重试设置" });
  expect(retry.disabled).toBe(true);
  await act(async () => later.reject(failure));
  await waitFor(() => expect(retry.disabled).toBe(false));
  expect(fake.calls("restore_backup_file")).toHaveLength(1);
  expect(document.activeElement?.tagName).toBe("BUTTON");
  expect(document.activeElement).toBe(retry);
});
```

在 `src/backup/RestoreSession.tsx:81` 前插入下段，83 行换成 `ref={primaryRef} key={step}`，保留原有 `autoFocus`。只为忙碌中刚换过步骤的那个节点补一次焦点；已转到另一个可聚焦控件时不抢回来。

```tsx
  const primaryRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<HTMLButtonElement | null>(null);
  const step = waiting ? (retry ? "add" : "add-only") : retry ? "settings" : "done";
  const previousStep = useRef(step);
  const receiptVisible = !!file && !!done;
  useLayoutEffect(() => {
    const button = primaryRef.current;
    if (previousStep.current !== step) {
      previousStep.current = step;
      pendingFocus.current = receiptVisible && busy ? button : null;
    }
    if (!receiptVisible) pendingFocus.current = null;
    if (busy || !button || pendingFocus.current !== button) return;
    pendingFocus.current = null;
    if (document.activeElement === document.body && !button.closest("[hidden], [inert]")) {
      button.focus();
    }
  }, [step, busy, receiptVisible]);
```

## 三、Rust 的时间与线程交错

### R1 · 高 · 旧授权尚未取得，测试已切了两次安全模式（静态）

`crates/kinshoko-core/tests/v14_visual_search_integration.rs:168-185` 持有发布许可，只等缓存文件出现、线程结束或 15 秒届满，三种结果都无条件切换两次，再断言 `Stale`。若线程等过 15 秒才进入 `crates/kinshoko-core/src/session/permit.rs:188-196` 的 `session.grant()`，取到的是新代次，正确实现也可能返回成功。已取得授权但缓存打开慢则不等价，不能把所有慢盘失败归给这条路径。

用 `crates/kinshoko-core/src/visual_search/session.rs:255-258,451-455` 现成的测试线程局部变量和内嵌测试模块，在 `:184` 打开缓存成功后发一次信号。查询确实在同一线程取授权和遍历图库（`:325-335,368-376`）。保留 `cache` 变量，测试 255–260 行仍要破坏并重建它。

```rust
// 在已有 #[cfg(test)] thread_local! 内增加
static OPENED: std::cell::RefCell<Option<std::sync::mpsc::Sender<()>>> =
    const { std::cell::RefCell::new(None) };

// Cache::open 成功后
#[cfg(test)]
OPENED.with(|slot| {
    if let Some(tx) = slot.borrow_mut().take() { let _ = tx.send(()); }
});

// 测试 177–185 行
let (tx, rx) = std::sync::mpsc::channel();
let worker = threads.spawn(|| {
    super::OPENED.with(|s| *s.borrow_mut() = Some(tx));
    session.find_source(&shot, Some(&[bid]), &cancel)
});
let ready = rx.recv_timeout(std::time::Duration::from_secs(30));
if ready.is_ok() {
    permit.replace_safe_mode(SafeMode::new(true, SafeModeScope::Explicit));
    permit.replace_safe_mode(SafeMode::new(false, SafeModeScope::Explicit));
}
drop(permit);
let result = worker.join().unwrap();
ready.expect("worker did not open the cache under the original grant");
assert!(matches!(result, Err(QueryError::Stale)));
```

### R2 · 高 · 等待 300 ms 和 60 ms 都不能证明发布被拦住（静态，安全模式断言盲区）

`crates/kinshoko-core/tests/reference_group_package.rs:404-438` 的 Barrier 在 `import_package` **之前**。假设删掉发布门，解包调度花 301 ms，测试在 300 ms 看见未完成、旧分级，放锁后照常读到 Explicit，仍全绿。`crates/kinshoko-core/tests/tagging/scheduling.rs:452-464` 看到假推理记录后再睡 60 ms；此时若调度线程停在写入前，也能漏掉同类回归。`crates/kinshoko-core/tests/workspace_paging.rs:165-178` 同样用一秒无事件佐证被挡。相关路径为 `crates/kinshoko-core/src/library/import/commit.rs:83-95,238-249`、`crates/kinshoko-core/src/tagging/scheduler/worker.rs:508-527`。

在 `crates/kinshoko-core/src/session/permit.rs:21-56` 的同一把锁上提供仅测试构建启用的争用探针。集成测试依赖的库没有 `cfg(test)`，可用显式 Cargo feature `test-probes = []`（测试命令启用），或把该组用例移入库内测试模块。以下按前者写。原用例照常跑，增加的探针版用例须用 `#[cfg(feature = "test-probes")]` 包住，避免默认构建引用未启用的符号。给这两个入口都加探针，避免只保护可取消的发布。

```rust
#[derive(Debug, Clone, Default)]
pub struct PublicationGate(
    Arc<Mutex<()>>,
    #[cfg(feature = "test-probes")] Option<std::sync::mpsc::Sender<()>>,
);

// 在 impl PublicationGate 内
#[cfg(feature = "test-probes")]
pub fn observed() -> (Self, std::sync::mpsc::Receiver<()>) {
    let (tx, rx) = std::sync::mpsc::channel();
    (Self(Arc::default(), Some(tx)), rx)
}
#[cfg(feature = "test-probes")]
fn contested(&self) {
    if let Some(tx) = &self.1 { let _ = tx.send(()); }
}

// lock 内，第 32 行后；另在 46 行 WouldBlock 分支调用 self.contested()
#[cfg(feature = "test-probes")]
if self.1.is_some() && matches!(self.0.try_lock(), Err(TryLockError::WouldBlock)) {
    self.contested();
}
```

```rust
// 404 行，先拿锁再启动目标操作，只有这个 worker 使用该 gate 的克隆
let (gate, blocked) = PublicationGate::observed();
// 422 行，保留后面的评级读取、drop(permit)、join；在释放后才断言 reached
let reached = blocked.recv_timeout(Duration::from_secs(10));
let finished = done_rx.try_recv().is_ok();
// worker.join() 后
reached.expect("no attempt to acquire the publication gate");
```

打标与文件导入同理，以 `blocked.recv_timeout` 替代固定等待，释放锁后再 `expect`，否则失败时 scope 或析构等待 worker 会卡住。验收时临时绕过生产侧一次取锁，应稳定报“未尝试取锁”。不要以延长无事件窗口作为验证。

### R3 · 中 · 删除和导入排序从系统日历借顺序（静态）

`crates/kinshoko-core/src/library/mod.rs:469-474` 的时间是系统毫秒，`crates/kinshoko-core/src/library/edit.rs:454-458` 首次删除写入时间，`crates/kinshoko-core/src/library/import/commit/record.rs:27,113-128` 写入导入时间。`crates/kinshoko-core/src/workspace/browse.rs:186-214` 和 `crates/kinshoko-core/src/workspace/snapshot/order.rs:57-71` 用导入时间、库 ID、序号打破对应的平局。睡满 20 ms 不能阻止主机校时回拨。

| 测试位置 | 可逐项制造的错误 |
| --- | --- |
| `crates/kinshoko-core/tests/workspace_source_identity.rs:315-326,348-364` | 第 2 次删除时间 ≤ 第 1 次，单库按序号时 0 不再排在 2 前面，全局与单库的断言也可能分叉。 |
| `crates/kinshoko-core/tests/workspace_paging.rs:185-199,230-263` | B 的导入时间早于 A 的最后一张，或同毫秒且 B 的库 ID 排后，243 行不再以 B 开头。 |
| `crates/kinshoko-core/tests/organize.rs:334-340` | 两次读取同一毫秒，即使将 `coalesce` 改成每次重写也会绿；当前没有单独断言第一次非空。 |

只在这些临时库、第一次浏览建缓存前，固定已有数据。沿用 `crates/kinshoko-core/tests/workspace_paging/durable.rs:112` 的独立连接。每段单独使用，保留原业务调用和最终顺序断言。数据库列定义见 `crates/kinshoko-core/src/library/migrations/0001_library.sql:12-14`。

```rust
// workspace_source_identity.rs，替代 324 行；第二批仍通过真正的 edit 删除
let db = rusqlite::Connection::open(a.info().root.join("library.sqlite")).unwrap();
assert_eq!(db.execute("UPDATE image SET deleted_at=1 WHERE deleted_at IS NOT NULL", []).unwrap(), 2);
drop(db);

// workspace_paging.rs，插入 193 行前，删掉 198 行
let db = rusqlite::Connection::open(a.info().root.join("library.sqlite")).unwrap();
assert_eq!(db.execute("UPDATE image SET imported_at=seq", []).unwrap(), 3);
drop(db);

// organize.rs，替代 338–340 行
assert!(first.is_some());
let db = rusqlite::Connection::open(library.info().root.join("library.sqlite")).unwrap();
assert_eq!(db.execute("UPDATE image SET deleted_at=1 WHERE id=?1", [&ids[0]]).unwrap(), 1);
drop(db);
assert_eq!(library.edit(&ids, &[ImageEdit::Delete]).unwrap()[0].deleted_at, Some(1));
```

### R4 · 中 · 旧参考组成员与新截图同毫秒，回滚路径没进入（静态）

`crates/kinshoko-core/tests/reference_group_desk_rollback.rs:99-108,111-125` 删除 `addedAt`，却只用 5 ms 拉开两代成员。`crates/kinshoko-core/src/reference_groups/mod.rs:89-96,149` 回退到 `createdAt`。若旧组时间落进 `added..added + DAY`，`crates/kinshoko-core/src/reference_groups/desk/moves.rs:84-92` 把两者都分去移动，留空后直接 `Ok(None)`，测试在 `is_err()` 报红，根本没测保存失败的回滚。

```rust
// 写回 JSON 前（105 行），删掉 108 行的 sleep
json["createdAt"] = serde_json::json!(1_i64);
// 得到 added 后
assert!(added > 1);
```

### R5 · 中 · 唤醒先于等待也能冒充“解除阻塞”（静态）

`src-tauri/src/library/workspace/tests.rs:137-159,163-192` 的通知线程睡 20 ms。主线程若晚启动，`src-tauri/src/library/workspace.rs:30-51` 的序号已更新，`wait_timeout_while` 不阻塞也能通过；若主线程被抢占超过 1 s，通知正确仍会红。`:121-134` 的非活跃分支静态可测。

```rust
// workspace.rs:40 把原函数体移到 wait_ready，紧接 let guard = lock(&self.seq); 后调用 ready();
fn wait_timeout(&self, seen: &mut u64, timeout: std::time::Duration) -> bool {
    self.wait_ready(seen, timeout, || {})
}
fn wait_ready(&self, seen: &mut u64, timeout: std::time::Duration, ready: impl FnOnce()) -> bool {
    let guard = lock(&self.seq);
    ready();
    let (guard, _) = self.condvar.wait_timeout_while(guard, timeout, |s| *s == *seen)
        .unwrap_or_else(|e| e.into_inner());
    let changed = *guard != *seen;
    *seen = *guard;
    changed
}

// 测试 143–159，通知必须在 guard 释放后才能递增序号
assert!(wake.wait_timeout(&mut seen, Duration::ZERO));
assert!(!wake.wait_timeout(&mut seen, Duration::ZERO));
let (tx, rx) = std::sync::mpsc::channel();
let notifier = wake.clone();
let handle = std::thread::spawn(move || { rx.recv().unwrap(); notifier.wake(); });
let woke = wake.wait_ready(&mut seen, Duration::from_secs(5), || tx.send(()).unwrap());
handle.join().unwrap();
assert!(woke);
assert_eq!(seen, wake.snapshot());

// 第二例 171–192，直接检查非活跃分支是否消费了新信号。保留 polled 供第 203 行使用，去掉未使用的 Instant 导入
let mut polled = 0;
wake.wake();
monitor_step(&wake, &mut seen, &mut backoff, false, Duration::ZERO, || panic!("polled"));
assert_eq!(seen, wake.snapshot());
assert_eq!(backoff.current(), Duration::from_millis(1500));
```

### R6 · 高 · 终止子进程时可能还没进入推理（静态）

`crates/kinshoko-core/tests/tagger_process.rs:264-284` 启动未 join 的线程等 200 ms 再 stop。若主线程被挂起，子进程可能在收到图片前就被终止；写管道失败、接收超时和运行中断开都能变成 `Crashed`（`crates/kinshoko-core/src/tagging/process.rs:343-365,446-454`）。反过来 stop 线程 10 秒没获调度又会误红。该测试的默认图片超时其实是 60 秒（`:122-130`）。

复用同文件 32–42、77、365–399、441 行已有的原子改名 PID 标记，不再猜测。保留小于图片超时的独立看门狗，防止停机失败后靠 60 秒的图片超时冒充成功。Windows 还可用已有的 `alive` 查回收。

```rust
// 266 行
let marker = dir.path().join("in-tag.pid");
let tagger = tagger().env(SLOW_TAG_ENV, marker.to_str().unwrap());
// 保留 267–273 行。替代 274–283 行
let stopper = std::thread::spawn(move || {
    let pid = loading_child(&marker, || "waiting for tag".into());
    stop();
    pid
});
let started = Instant::now();
let result = session.tag(&dir.path().join("ok.png"));
let pid = stopper.join().unwrap();
assert!(matches!(result, Err(TagFailure::Crashed(_))));
assert!(started.elapsed() < Duration::from_secs(45), "image watchdog may have fired");
drop(session);
#[cfg(windows)]
within(Duration::from_secs(5), "reap child", || !alive(pid));
#[cfg(not(windows))]
assert_ne!(pid, 0);
```

### R7 · 中 · 拔掉的图库和不可读的登记表可能从未被访问（静态）

`crates/kinshoko-core/tests/tagging/failures.rs:201-223,246-259,334-342` 发出 retry 后只等 100 ms 再恢复。调度器在这段时间根本没跑，后续也能成功。两条不同的保证是 `crates/kinshoko-core/src/tagging/scheduler/worker.rs:205-211` 读登记表失败不消耗请求、`crates/kinshoko-core/src/tagging/scheduler/retry.rs:10-32` 找不到 writer 仍保留待办。原有最终计数只证明恢复后完成。

给 `Pluggable` 的两条 Err 路径加各自的计数，在 232、323 行的构造中均初始化为 `Default::default()`。复用 `crates/kinshoko-core/tests/tagging/main.rs:130-143` 的有界等待。要排除请求前正在进行的一轮，在发出请求**之后**取基准并跨过后续失败轮次。

```rust
// Pluggable
writer_misses: std::sync::atomic::AtomicUsize,
registry_misses: std::sync::atomic::AtomicUsize,
// 212 行 return Err 前
self.registry_misses.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
// 221 行 Err 前
self.writer_misses.fetch_add(1, std::sync::atomic::Ordering::SeqCst);

// 替代 251 行。只说明 writer 实际返回过失败，最终仍须核对重试结果
use std::sync::atomic::Ordering::SeqCst;
let before = libraries.writer_misses.load(SeqCst);
wait_for(&tagging, "unavailable writer", |_| libraries.writer_misses.load(SeqCst) > before);

// 替代 338 行
let before = libraries.registry_misses.load(SeqCst);
wait_for(&t, "unavailable registry", |_| libraries.registry_misses.load(SeqCst) > before);
```

注意 `writer` 也可能被扫描调用。要单独钉死 `retry_asked` 的内部状态，应在 `retry.rs:22-24` 下断言 `asked` 为真时 `self.retry_asked.contains(&key)`，不能把任何一次 writer 访问等同于消费重试。

### R8 · 中 · 2 ms 抽样没有截止点（静态）

`crates/kinshoko-core/tests/tagging/libraries.rs:191-217` 在 Idle 之前无限轮询，调度器若停在失败态，连后面的断言都到不了。第 217 行的总启动次数还会抓到新开会话，不能说短暂重叠一定漏报。更直接的修法是让 `crates/kinshoko-core/src/tagging/memory.rs:34,127-129,154-155,216` 在同一把状态锁里记峰值，使用现成的 10 秒 `idle`，保留启动和顺序断言。

```rust
// State 内
peak_live: usize,
// 紧跟 s.live += 1;
s.peak_live = s.peak_live.max(s.live);
// impl InMemoryTagger 内
pub fn peak_live(&self) -> usize { self.lock().peak_live }
// 替代 211–216 行
idle(&tagging);
assert_eq!(f.fake.peak_live(), 1);
```

### R9 · 中 · 模型下载有 100000 字节不代表触发过读超时（静态，边界盲区）

`crates/kinshoko-core/tests/tagging/download.rs:70-96` 看到部分文件后让服务端再停 2500 ms。若下载线程写完这段后、下次 `read` 之前被挂起到服务端放行，就从未走读超时重试，`ranges == [None]` 仍成立。反过来整个进程挂起 30 秒可越过空闲上限。`crates/kinshoko-core/src/tagging/models/download.rs:11-13,66-68,89-109` 还有带编码的响应不能在残缺帧上重试的分支。现有同连接测试没有把这条边界和 30 秒等号绑在一起。

保留真实下载的结果检查，把 97–106 行收成 `Err(e) if retry_read(retry_reads, e.kind(), last_data.elapsed()) => continue,`，在本模块补以下表测，覆盖短暂超时、正好超限、带编码和不可重试错误。

```rust
fn retry_read(plain: bool, kind: std::io::ErrorKind, idle: Duration) -> bool {
    use std::io::ErrorKind::{TimedOut, WouldBlock};
    plain && matches!(kind, TimedOut | WouldBlock) && idle < IDLE_TIMEOUT
}

#[test]
fn read_deadline_and_framing() {
    use std::io::ErrorKind::{TimedOut, WouldBlock, ConnectionReset};
    let just_before = Duration::from_millis(29_999);
    for kind in [TimedOut, WouldBlock] {
        assert!(retry_read(true, kind, just_before));
        assert!(!retry_read(true, kind, Duration::from_secs(30)));
        assert!(!retry_read(false, kind, just_before));
    }
    assert!(!retry_read(true, ConnectionReset, Duration::ZERO));
}
```

### R10 · 中 · 更新服务端和客户端各有一个真实截止点（静态）

`src-tauri/src/updater/tests.rs:312-349,351-371,374-408` 监听端口 0，没有固定端口冲突。真正的竞争是客户端预算 500 ms，服务端在 331、389 行等 5 s 自行关闭。若客户端超时后到 `release.send` 前被挂起超过剩余时长，即使返回的错误正确，也在 347 或 400 行报错。回调是 `:28-42` 派生的独立线程，在里面直接 panic 只会间接造成通道断开，父测试容易误判故障点。

```rust
// 331 行：主测退出也会 drop Sender，故无需另设对端的提前关断时间
let _ = wait.recv();

// 381–390 行：把授权检查交还主测试。保留 378–380 的定义
let (claim_tx, claim_rx) = std::sync::mpsc::channel();
let endpoint = Endpoint::start(move || {
    let wait = wait.lock().unwrap().take().unwrap();
    let busy = during.state::<crate::backup::BackupState>().begin_install().is_err();
    if claim_tx.send(busy).is_ok() { let _ = wait.recv(); }
});
// 第 398 行放行之前
assert!(claim_rx.recv_timeout(Duration::from_secs(5)).expect("download never reached peer"));
```

客户端自身丢失全部超时会导致双方互等。改动时给整个用例设置独立进程级超时，或把客户端任务放到另一线程，由主测试收结果并在超时时先释放服务端。不要把 `wait.recv()` 当作客户端超时的替代。

## 四、Windows 句柄与后台清理

### W1 · 高 · 崩溃后清半成品是尽力操作，测试却断言物理目录只剩一个（静态，盲区）

`crates/kinshoko-core/tests/backup_crash.rs:74-91,112-117` 在复制第二个原件后退出 99，重跑时断言可见快照数和目录项数都为 1。`crates/kinshoko-core/src/backup/target.rs:292-296,342-346` 先清残留，再用新 ID 写快照；`crates/kinshoko-core/src/backup/target/files.rs:119-135,140-151,316-319` 忽略删除错误，枚举时跳过 `.incomplete`。因此外部读者阻止旧文件删除时可以是“报告成功、可见 1 个、物理 2 个”。第 345 行的新快照改名本身也没有 B3 的退避。

`crates/kinshoko-core/tests/backup_unreadable_manifest.rs:194-219` 覆盖链接、名字不合规和混入异物，没验证上轮合法半成品被锁后再解锁。保留原有无锁清理断言。在 `crates/kinshoko-core/src/backup/target/files.rs` 旁增加独立 Windows 用例，使用 96–98 行认可的清单名。它验证的是下一轮确实重扫，不把遗留目录暴露为可恢复快照。

```rust
#[cfg(windows)]
#[test]
fn an_incomplete_snapshot_locked_for_one_pass_stays_invisible() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let stale = root.join(SNAPSHOTS).join("20261005-110000-abcdef.incomplete");
    fs::create_dir_all(&stale).unwrap();
    let manifest = stale.join(MANIFEST);
    fs::write(&manifest, b"partial").unwrap();
    let held = fs::OpenOptions::new().read(true).share_mode(3).open(&manifest).unwrap();
    remove_incomplete(root);
    assert!(manifest.is_file());
    assert!(snapshot_dirs(root).unwrap().is_empty());
    drop(held);
    remove_incomplete(root);
    assert!(!stale.exists());
}
```

短锁可在每次重新确认归属后重试清理，不能先检查一次再对已经换主的目录盲删。第 345 行若要与恢复目录共用短锁处理，可直接改为 `publish::publish_dir(&work, &snapshots.join(&manifest.id)).map_err(BackupError::TargetWrite)?;`，并用 B3 的耗尽用例确保最终错误仍上报。

### W2 · 中 · 取消导出后，锁等待和临时目录清理共用三秒预算（静态）

`crates/kinshoko-core/tests/library_maintenance.rs:555-585` 在快照数据库出现后持有源库独占事务，断言取消、耗时小于 3 s、目录恰剩旧包、原件租约释放、重试成功。`crates/kinshoko-core/src/backup/target/package.rs:76-89` 的析构只记诊断；`crates/kinshoko-core/src/package/cleanup.rs:40-63` 只对 Windows 32 重试两次，间隔 10、20 ms。临时文件在三次尝试全程被占用，580 行报红；宿主挂起超过 3 s，579 行先红，旧包内容甚至没查。`:69-128` 的 helper 测试没有经过实际导出取消。

保留原来的干净目录测试，另复制一份 Windows 专测。第 556 行旁放 `let held = std::cell::OnceCell::new();`；把 561–568 行的存在判断替换成下面的查找和打开，接回 569–572 的独占事务。只在这一份有意持锁的测试把目录计数改为下面的断言。

```rust
use std::os::windows::fs::OpenOptionsExt;
if let Some(path) = out.path().read_dir().unwrap()
    .map(|e| e.unwrap().path().join("libraries").join(&entry.id).join("library.sqlite"))
    .find(|p| p.is_file())
{
    let handle = std::fs::OpenOptions::new().read(true).share_mode(3).open(path).unwrap();
    held.set(handle).unwrap();
    lock.execute_batch("BEGIN EXCLUSIVE").unwrap();
    locked_at.set(std::time::Instant::now()).unwrap();
}
// 导出取消并断言错误类型之后、ROLLBACK 之前
assert_eq!(std::fs::read(&file).unwrap(), b"previous");
assert!(out.path().read_dir().unwrap().count() > 1);
drop(held.into_inner().expect("snapshot was never held"));
```

这条结果明确检验“旧包未坏、临时物未能清理”。保留 582–585 的释放租约、再次导出；不要要求旧工作目录在解锁时自行消失，析构已返回。独立看门狗负责卡死，时延预算单独测。

### W3 · 中 · 模拟拔盘、搬库的准备步骤直接 unwrap（静态）

下面这些测试对改名没有重试。若在准备离线夹具时有尚未释放且拒绝删除共享的句柄，`rename` 报 5 或 32，后续业务断言没有运行。`crates/kinshoko-core/src/library/mod.rs:321-327` 从 `open` 返回前启动后台补图，`crates/kinshoko-core/src/library/thumbnail/fill.rs:17-24,91-102` 会短暂将弱引用升级。这是存在并发读者的代码证据，**不代表每个测试都有内部句柄泄漏**。即便最外层 `Weak<Library>` 已失效，也未排除独立读者或索引器。

| 夹具用途 | 直接改名位置 |
| --- | --- |
| 备份源失联、去掉备份盘 | `crates/kinshoko-core/tests/backup_restore_unavailable.rs:73-75,111-113`、`crates/kinshoko-core/tests/backup_unreadable_manifest.rs:301,315-317,328` |
| 同一身份换根目录、模拟设备离线 | `crates/kinshoko-core/tests/tagging/libraries.rs:513-519`、`crates/kinshoko-core/tests/device_libraries.rs:137,170,213,249-250,277,332-334,765,770`、`crates/kinshoko-core/tests/library_maintenance.rs:30,131-132` |
| 换库后重新分页 | `crates/kinshoko-core/tests/workspace_paging/durable.rs:243-244,292-293,379-380,432-433,492-496,577`、`crates/kinshoko-core/tests/workspace.rs:282,322,356`、`crates/kinshoko-core/tests/workspace_source_identity.rs:178,302-306` |
| 多入口失联 | `crates/kinshoko-core/tests/source_actions.rs:327,523`、`crates/kinshoko-core/tests/source_references.rs:85`、`crates/kinshoko-core/tests/workspace_image_reads.rs:189`、`crates/kinshoko-core/tests/workspace_query_contracts.rs:281`、`crates/kinshoko-core/tests/workspace_folders.rs:271,438`、`crates/kinshoko-core/tests/library_batch.rs:132,157` |
| 导入预览、保存目标、截图和参考组 | `crates/kinshoko-core/tests/import_preview_revocation.rs:265,404`、`crates/kinshoko-core/tests/save_destination.rs:729,731`、`crates/kinshoko-core/tests/capture_destination.rs:90,139`、`crates/kinshoko-core/tests/capture_history/collection.rs:149`、`crates/kinshoko-core/tests/reference_group_resolve.rs:253,280` |
| 回收站、写库、标签可见性 | `crates/kinshoko-core/tests/permanent_delete_trash.rs:379`、`crates/kinshoko-core/tests/writer_switch.rs:152`、`crates/kinshoko-core/tests/catalog_visibility.rs:241` |

只在**夹具准备**用有界重试。以验证句柄已释放为目的的测试要保留第一次改名的真实结果，优先 join 自己启动的线程。产品恢复、删除、回滚不可套此 helper。每一步单独重试，第二次改名失败不可重放第一次。

```rust
fn move_fixture(from: impl AsRef<std::path::Path>, to: impl AsRef<std::path::Path>) {
    let (from, to) = (from.as_ref(), to.as_ref());
    for ms in [10, 20, 40, 80, 160, 320] {
        match std::fs::rename(from, to) {
            Ok(()) => return,
            Err(e) if cfg!(windows) && matches!(e.raw_os_error(), Some(5 | 32)) => {
                std::thread::sleep(std::time::Duration::from_millis(ms));
            }
            Err(e) => panic!("{from:?} -> {to:?}: {e}"),
        }
    }
    std::fs::rename(from, to).unwrap_or_else(|e| panic!("{from:?} -> {to:?}: {e}"));
}
// 例如 backup_restore_unavailable.rs:74
move_fixture(&registry[0].root, device.dir.path().join("离线"));
```

### W4 · 中 · 等 500 ms 再检查本来就存在的清理标记（静态）

`crates/kinshoko-core/tests/placeholder_storage.rs:238-257` 先建表再打开图库。若后台线程 500 ms 内没开始，第 249 行仍通过。关库后首次 `Weak::upgrade` 还可能直接失败，测试把占位目录换回文件，只验证了第二次成功。`crates/kinshoko-core/src/library/thumbnail/fill.rs:83,91-106,123-138` 的“删不掉必须保留标记”没有被前一次断言证明。

把该例的失败阶段移进 `fill.rs` 内部测试，直接调用同步扫描，使用 `Library::create` 后同一实例，不再额外打开以启动后台任务。原集成测试只负责重新打开后的最终态。下面用同模块私有方法，不向业务暴露测试接口。

```rust
#[test]
fn failed_sweep_keeps_the_pending_marker() {
    use std::sync::Arc;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("lib");
    let lib = crate::Library::create(&root, "test").unwrap();
    let weak = Arc::downgrade(&lib.inner);
    let db = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
    db.execute_batch("CREATE TABLE placeholder_files_pending (pending INTEGER);").unwrap();
    let pending = || db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='placeholder_files_pending')",
        [], |r| r.get::<_, bool>(0)
    ).unwrap();
    let dir = super::pipeline_dir(&root).join(SDR).join("aa");
    let stuck = dir.join(format!("test-{PLACEHOLDER}.webp"));
    std::fs::create_dir_all(stuck.join("busy")).unwrap();
    sweep_placeholder_files(&weak, &root);
    assert!(pending());
    std::fs::remove_dir_all(&stuck).unwrap();
    std::fs::write(&stuck, b"old").unwrap();
    sweep_placeholder_files(&weak, &root);
    assert!(!pending() && !stuck.exists());
}
```

## 五、预算误判与退出盲区

### D1 · 高 · 退出保存超时与后台线程失败都没有专门的断言（盲区，静态）

正常退出 `src-tauri/src/lib.rs:175` 和安装更新 `src-tauri/src/updater.rs:148` 都调用 `src-tauri/src/desktop/exit.rs:7-39`。保存线程须先等参考组与钉图状态两把锁，再写盘（`src-tauri/src/desktop/edge.rs:71-92`）。若另一写入持锁超过 2 秒，调用方只记警告就返回，未等到回执；进程此时退出，最后一次编辑可能尚未落盘。此处不推断必然丢数据。

`src-tauri/src/desktop/edge.rs:106-117` 验证 dirty，`src-tauri/src/desktop/pins/native/host/tests.rs:110-130` 验证原生对象释放，`src-tauri/src/desktop/pins/native/courier.rs:221-236` 验证消息回执。均没有让 **最终保存** 卡在锁上，并区分已完成、超时和线程中断。可将 27–39 行抽成以下函数，实际调用仍传两秒，保持日志处理。用通道保证工作不会提前完成，再验证迟到的工作能自行收尾。

```rust
fn flush_with(
    budget: Duration,
    save: impl FnOnce() + Send + 'static,
) -> std::io::Result<Result<(), mpsc::RecvTimeoutError>> {
    let (done, receipt) = mpsc::channel();
    std::thread::Builder::new().name("pin-flush".into()).spawn(move || {
        save();
        let _ = done.send(());
    })?;
    Ok(receipt.recv_timeout(budget))
}

// flush_pins 的状态判断之后
let handle = app.clone();
match flush_with(Duration::from_secs(2), move || super::edge::flush(&handle, true)) {
    Ok(Ok(())) => {}
    Ok(Err(e)) => crate::run_log::warn("pin flush", e),
    Err(e) => crate::run_log::warn("pin flush", e),
}

#[test]
fn blocked_flush_can_outlive_the_budget() {
    let (release, held) = mpsc::channel();
    let (late, finished) = mpsc::channel();
    let receipt = flush_with(Duration::ZERO, move || {
        held.recv().unwrap();
        late.send(()).unwrap();
    }).unwrap();
    release.send(()).unwrap();
    assert_eq!(receipt, Err(mpsc::RecvTimeoutError::Timeout));
    finished.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(flush_with(Duration::from_secs(5), || {}).unwrap(), Ok(()));
}
```

第三种情况在允许 unwind 的测试构建中可加 `assert_eq!(flush_with(Duration::from_secs(5), || panic!("worker")).unwrap(), Err(mpsc::RecvTimeoutError::Disconnected));`。超时本身是已有策略，不能用删除上限掩盖阻塞。这里的完成仅指 `edge::flush` 返回，保存错误仍由 `edge.rs:90-92` 处理。

### D2 · 中 · 旧词表是否重扫用 30 ms 猜（静态）

`crates/kinshoko-core/tests/tag_catalog/identity_reads.rs:39-55` 的十张图合计若被挂起 300 ms，零次重扫仍红，快机一次多余同步也可能通过。`crates/kinshoko-core/src/tag_catalog/views.rs:153-156` 只有缓存过期才同步。已有内部计数（`crates/kinshoko-core/src/tag_catalog.rs:253-254`、`crates/kinshoko-core/src/tag_catalog/sync.rs:217`），在 `crates/kinshoko-core/src/tag_catalog/sync/tests.rs:11-37,76-90` 的测试模块复用 `import` 和 `tag`。保留大词表集成测试的数量断言，耗时移至性能运行。

```rust
#[test]
fn unchanged_identity_reads_do_not_resync() {
    let tmp = tempfile::tempdir().unwrap();
    let lib = Library::create(&tmp.path().join("lib"), "test").unwrap();
    let a = import(&lib, tmp.path(), "a", 1);
    let b = import(&lib, tmp.path(), "b", 2);
    tag(&lib, &a, "red");
    tag(&lib, &b, "blue");
    let mut catalog = TagCatalog::open(&tmp.path().join("app")).unwrap();
    catalog.image_tags(&lib, &a, "zh-CN").unwrap();
    let before = catalog.full_synchronizations;
    for id in [&b, &a, &b] {
        assert_eq!(catalog.image_tags(&lib, id, "zh-CN").unwrap().identities.len(), 1);
    }
    assert_eq!(catalog.full_synchronizations, before);
}
```

### D3 · 中 · Win32 换槽把线程失去调度的时间也计作合成等待（静态）

`crates/pin-shell/tests/windows.rs:86-121` 限定调用小于 2 ms，收到事件时 `waited_ms` 小于 200 ms。`crates/pin-shell/src/windows/mod.rs:336-342,542-559` 从 `swap_at` 起算，到宿主处理事件时才读 elapsed。挂起宿主 210 ms 再泵消息即可越过 200 ms，仍在测试自己的 2 秒事件期限内。保留槽位、事件、通知和旧槽隐藏检查，通过 ticket 证明提交先后。严格时延另留给可控 Windows 桌面运行。

```rust
// 96–99 行
let ticket = shell.swap(PIN);
assert!(!shell.swap_committed(PIN, ticket));
// 109 行（已收到对应事件）
assert!(shell.swap_committed(PIN, ticket));
assert!(waited_ms.is_finite() && waited_ms >= 0.0);
```

`src-tauri/src/shell/game_watch/tests.rs:159-174` 则是纯性能用例。连续 20 次读前台窗口、通知状态、游戏表，主机挂起 2 s 即越过均值 100 ms。该例没有功能断言，单独加 `#[ignore = "run on the Windows performance host"]`，在性能任务显式执行 `cargo test -p kinshoko one_look_at_the_foreground_is_cheap -- --ignored`，保留门槛。

### D4 · 中 · 数据库等待上限可直接读配置，写库超时可直接驱动（静态）

- `crates/kinshoko-core/src/palette_cache/tests.rs:491-521` 在读事务里争写，测得耗时包含宿主调度。实现 `crates/kinshoko-core/src/palette_cache.rs:335` 配置 100 ms。挂起 2 秒就红，错误地设成 1 秒又能绿。替换 502、507–511 行，保留争写失败、取消后可写和数据读回。
- `crates/kinshoko-core/tests/writer_switch.rs:275-288,471-495` 将 50 ms 等待与 2 s 比、200 ms 超时与 5 s 比，直接返回也能通过第一处的上界。`crates/kinshoko-core/src/device_libraries/writer_wait.rs:52-61,98-119` 已有等待结果和截止判断。使用内部函数返回 `WaitTimeoutResult::timed_out`，在持有未完成导入的用例直接检查。第 471 行用例的超时支路可传 `Duration::ZERO`，提示次数仍由 498 行开始的后续场景验证。

```rust
// palette_cache/tests.rs，写入前
let ms: i64 = writer.db.pragma_query_value(None, "busy_timeout", |r| r.get(0)).unwrap();
assert_eq!(ms, 100);

// writer_wait.rs，公共 wait 保持原返回值，在同一 impl 内抽出
fn timed_out(&self, timeout: Duration) -> bool {
    let generation = self.signal.generation.lock().unwrap_or_else(|e| e.into_inner());
    self.signal.changed.wait_timeout_while(generation, timeout, |g| *g == self.seen)
        .unwrap_or_else(|e| e.into_inner()).1.timed_out()
}
pub fn wait(&self, timeout: Duration) { let _ = self.timed_out(timeout); }
// 将 275 行场景放入库内测试，或在测试 feature 暴露 timed_out
assert!(wait.timed_out(Duration::ZERO));
```

### D5 · 中 · “短锁不记日志”被结果过滤器自己抹去了（静态，断言盲区）

`crates/kinshoko-core/tests/run_log.rs:650-674,676-702` 为短锁无上限重跑，长锁实睡 120 ms，最后只筛选名字为“测试锁：长”的记录。即使 `crates/kinshoko-core/src/diagnostics/timing.rs:50-51,69-79,90-99` 对短锁也写日志，该例仍过。在 666 行后立即查短锁事件；把两处阈值改成同一谓词并表测边界，就能去掉短锁的无限循环。

```rust
// run_log.rs，现有短锁循环退出后
assert!(!CAPTURED.lock().unwrap().iter().any(|e| matches!(e,
    LogEvent::LockWaited { lock: "测试锁：短", .. } |
    LogEvent::LockHeld { lock: "测试锁：短", .. }
)));

// timing.rs，70、91 行分别改为 log_lock(waited)、log_lock(held)
fn log_lock(ms: u128) -> bool { ms >= LOCK_LOG_MS }
#[test]
fn lock_cutoff_is_inclusive() {
    assert!(!log_lock(99));
    assert!(log_lock(100));
}
```

## 六、固定端口

### P1 · 中 · 两组不同脚本默认撞在相同监听地址上（端口冲突已复现）

| 争用 | 精确位置 | 同机触发结果 |
| --- | --- | --- |
| `127.0.0.1:4470` | `e2e/spec78-prototype.mjs:13-23,61-62,79` 与 `e2e/wall-delete-perf.mjs:36-37,135,151` | EdgeDriver 和 tauri-driver 竞争同一端口。原型还在 4180 启动带 `--strictPort` 的 Vite，重复跑会再撞一次。 |
| `127.0.0.1:4586`、`4587` | `e2e/save-destination.mjs:21-22,54,140` 与 `e2e/save-destination-followup.mjs:27-28,60,138` | 默认 WebDriver、原生驱动都重叠。前一脚本第 54 行把原生端口直接写成字符串，单改 21 行无效。 |

同机并行或上次驱动尚未释放时，第二个监听者报 `EADDRINUSE`。上述就绪判断只取 `/status` 的 `r.ok`，原进程仍在服务则可能把旧服务响应当成刚启动的驱动。实测的是操作系统端口冲突；未在 Windows 建立串线会话。`e2e/README.md:24-39` 区分了常驻与手动脚本，不能把这里所有脚本都算进默认 Vitest 红灯。

```bash
node --input-type=module <<'NODE'
import { createServer } from "node:net";
import { once } from "node:events";
for (const port of [4470, 4586, 4587]) {
  const first = createServer().listen(port, "127.0.0.1");
  await once(first, "listening");
  const second = createServer().listen(port, "127.0.0.1");
  try { await once(second, "listening"); throw new Error("unexpected second listener"); }
  catch (e) { if (e.code !== "EADDRINUSE") throw e; console.log(port, e.code); }
  finally { first.close(); if (second.listening) second.close(); }
}
NODE
```

三次均得到 `EADDRINUSE`。并行运行时为每个任务分配唯一 slot，保留已有端口环境变量供单独运行。不要探测“空闲端口”再关闭它后争抢。示例中并发任务显式分配范围，端口仍被其他程序占用时应报告启动失败。

```js
// 在各入口声明 port 处使用。save-destination 和 followup 使用同一默认值
function driverPorts(fallback, override) {
  const slot = process.env.KINSHOKO_E2E_SLOT;
  const base = slot == null ? Number(override ?? fallback) : 15000 + 3 * Number(slot);
  if ((slot != null && !/^\d+$/.test(slot)) || !Number.isInteger(base) || base < 1024 || base > 65533)
    throw new Error("Invalid E2E port range");
  return { port: base, native: base + 1, vitePort: slot == null ? 4180 : base + 2 };
}
const { port, native } = driverPorts(4586, process.env.KINSHOKO_WEBDRIVER_PORT);
// spawn 参数中同时改两处
const args = ["--port", String(port), "--native-port", String(native), "--native-driver", resolve(edgeArg)];
```

在原型用 `const { port, vitePort } = driverPorts(4470, process.env.KINSHOKO_WEBDRIVER_PORT)`，16 行传 `String(vitePort)`，61、79 行共用 `const origin = "http://127.0.0.1:" + vitePort`。删除性能脚本用 `driverPorts(4470, process.env.KINSHOKO_PERF_PORT)`。两个并发任务分别设 `KINSHOKO_E2E_SLOT=0`、`1`，端口组为 15000–15002 和 15003–15005。驱动退出应与就绪检查一起处理，不能依靠 HTTP 200 证明进程归属。

```js
// 替换单独等待 status 的语句，放在 spawn 后，进入现有清理范围内
const exited = new Promise((_, reject) => {
  driver.once("error", reject);
  driver.once("exit", (code, signal) => reject(new Error("driver exited " + (code ?? signal))));
});
await Promise.race([exited, until("driver", () => fetch(driverUrl + "/status").then(r => r.ok))]);
if (driver.exitCode !== null || driver.signalCode !== null) throw new Error("driver stopped");
```

### P2 · 低 · 同一脚本启动两份也共用端口对（静态）

重复启动下表任一入口，或多个入口继承了同一个覆盖值，触发机制和修法同 P1。每个任务需独立 slot，表中的原生端口均为起始值加一。

| 默认起始值 | 启动点 | 可覆盖变量 |
| --- | --- | --- |
| 4582、4602 | `e2e/button-material.mjs:17-18,123`、`e2e/inspector-sources.mjs:19-20,73` | 两者均写死 |
| 4444 | `e2e/smoke.mjs:27-29,214-217` | `KINSHOKO_SMOKE_PORT` |
| 4447、4457 | `e2e/viewer.mjs:38,48`、`e2e/viewer-zoom-perf.mjs:66,78` | `KINSHOKO_WEBDRIVER_PORT` |
| 4467、4480 | `e2e/spec78-frontend.mjs:46,56`、`e2e/eagle-deletion-choice.mjs:70-71,238` | `KINSHOKO_WEBDRIVER_PORT` |
| 4460 | `e2e/import-wall-perf.mjs:35-36,113` | `KINSHOKO_PERF_PORT` |

`e2e/spec78-combination-preflight.mjs:10,328,342` 的 4630 是计划字段与校验值，单凭这个常量不能证明在监听。`scripts/layoutHarness.lifecycle.test.mjs:82,112` 的 12345 是模拟 DevTools 文本；`scripts/inspectorMulti.rendered.test.mjs:414` 让 OS 选端口。未发现 Rust 测试里直接绑定固定非零 TCP 端口的实例。

## 七、复核记录

### 可重放的前端对照

在仓库根目录，按锁文件装依赖后执行。Node 24.22.3、Vitest 5.0.3、Linux、jsdom。第一条跑未修改的代码；第二条是**预期失败**的扰动实验，仅转换测试和测试初始化脚本。不要把第二条加入常规通过门槛。

```bash
npm run check -- App.folder-directory.race.test TagGroupPicker.test TaggingFeedbackProvider.test ArtistCardFlight.test SearchFlight.test ViewerFlight.test PixivSubscribe.artists.test BackupFileRestore.test swarm-interaction-races.test --maxWorkers=2 -t '旧图还盖着时 Tab|Esc 只关面板|第一次读到刚结算|飞到一半返回|关掉结果时结果条|飞回快落地时|天前收到过新图|订阅几个月都没有新图|恢复完成后焦点|unwinds one dialog'
```

```bash
node --input-type=module <<'NODE'
import { startVitest } from "vitest/node";
const files = [
  "App.folder-directory.race.test", "TagGroupPicker.test", "TaggingFeedbackProvider.test",
  "ArtistCardFlight.test", "SearchFlight.test", "ViewerFlight.test", "PixivSubscribe.artists.test",
];
const opts = {
  watch: false, run: true, maxWorkers: 1, reporters: ["dot"],
  testNamePattern: "旧图还盖着时 Tab|Esc 只关面板|第一次读到刚结算|飞到一半返回|关掉结果时结果条|飞回快落地时|天前收到过新图|订阅几个月都没有新图",
};
const ctx = await startVitest(files, opts, { plugins: [{
  name: "h08", enforce: "pre",
  transform(code, id) {
    if (id.endsWith("/src/test/setup.ts")) return code + `
      import { expect as h08expect } from "vitest";
      if (h08expect.getState().testPath?.includes("TagGroupPicker")) {
        globalThis.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 150);
        globalThis.cancelAnimationFrame = clearTimeout;
      }`;
    if (id.endsWith("App.folder-directory.race.test.tsx"))
      return code.replace("await answer();",
        "await answer(); await act(() => new Promise(r => setTimeout(r, 250)));");
    if (id.endsWith("TaggingFeedbackProvider.test.tsx"))
      return code.replace('result("fresh", 5, false, 2_000)));',
        'result("fresh", 5, false, 2_000))); await new Promise(r => setTimeout(r, 3100));');
    if (id.endsWith("ArtistCardFlight.test.tsx") || id.endsWith("SearchFlight.test.tsx"))
      return code.replace("setTimeout(resolve, 60)", "setTimeout(resolve, 1800)");
    if (id.endsWith("ViewerFlight.test.tsx"))
      return code.replace("setTimeout(resolve, 800)", "setTimeout(resolve, 1700)");
    if (id.endsWith("PixivSubscribe.artists.test.tsx"))
      return 'import { vi, afterEach } from "vitest";afterEach(()=>vi.useRealTimers());\n' +
        code.replaceAll("86_400_000 }]);",
          '86_400_000 }]); vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 1000 });');
  },
}] });
await ctx.close();
NODE
```

| 扰动运行 | 观察 |
| --- | --- |
| 原版对照，含文件恢复和双层对话框焦点 | `npm run check` 带上述过滤器退出 0，11 通过、178 跳过。 |
| F1 额外 250 ms、F2 帧延至 150 ms、F3 延迟挂载 3100 ms | 三条均在对应断言失败。 |
| F4 手势间隔 1800 ms、F5 采样间隔 1700 ms | 画师纸片身份不一致、查看器节点为空。搜索在同样延迟下仍通过。 |
| F7 回拨 1 秒 | 2 天和 150 天样本失败，0 天样本通过。脚本前插一行 import，运行栈的 133、149 行对应原文件 132、148 行。 |
| 合计 | 两次分别运行，结果一致。每次 7 个文件选中 9 条，7 失败、2 通过。这个比例只描述指定扰动。 |
| 在内存中换入 F1、F2、F3、F4、F5、F7 的控制手段，再插入 B4 | 8 个文件选中 10 条，10 通过。F1、F2、F3 保留延迟；F4 暂停在半程后仍等 1800 ms，F5 改用虚拟时间，F7 在建数据前固定日期。 |

### Rust 复核范围

以下是给 Windows 工作树的定位命令。第一组检查既有入口，第二组在补入相应片段后运行。现有 `backup_content_restore` 是独立的测试二进制；视觉搜索由库单测 `include!`，只跑 `--test integration` 会漏掉它。应用壳和 pin-shell 也不在仓库默认的核心 nextest 范围内。

```bash
npm run check -- --rust-only --test backup_content_restore
npm run check -- --rust-only --test backup_content_definitions
npm run check -- --rust-only --test backup_crash
npm run check -- --rust-only --test tagger_process
cargo nextest run --locked -p kinshoko-core --lib visual_search_across_real_libraries
cargo nextest run --locked -p kinshoko --lib monitor_wake_unblocks_waiter_and_preserves_prior_signal
cargo nextest run --locked -p pin-shell --test windows swap_returns_at_once_and_completes_through_pump
```

```bash
cargo nextest run --locked -p kinshoko-core --lib rollback_can_finish_after_the_journal_is_unlocked
cargo nextest run --locked -p kinshoko-core --lib publication_retries_only_held_paths
cargo nextest run --locked -p kinshoko-core --lib an_incomplete_snapshot_locked_for_one_pass_stays_invisible
cargo nextest run --locked -p kinshoko-core --lib failed_sweep_keeps_the_pending_marker
cargo nextest run --locked -p kinshoko-core --test integration --features test-probes
cargo nextest run --workspace --exclude pin-render --locked
```
