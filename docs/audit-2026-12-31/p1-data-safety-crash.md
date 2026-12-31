# 内容恢复回滚复核 · 2026-12-31

基线为 [`origin/main@f088d0fc`](https://github.com/Yukk1No/kinshoko/tree/f088d0fc5fd9ca96c9d828d56f672f4d61aceeca)。本次只复核 `backup_content_restore.rs:408` 的已知失败。下列行号均以该基线为准。

## P1 · 恢复报错后仍有一个批次需要下次回滚

**影响。** Windows 上，恢复子进程返回错误后，本应当场撤回的批次仍留在恢复日志中。三次失败均由父进程成功补做一次回滚。按 P1 记录的依据是清理跨越了进程边界，必须再运行恢复流程才能收尾。现有证据没有显示旧图库损坏、原图丢失或永久残留。断言在第 408 行中止，这三次失败轮次都没有执行后面的旧数据与重试检查。

### Windows CI 证据

下表只统计 `interrupted_and_failed_publication_rolls_back_only_its_batch_then_can_retry` 这一项。五次运行的测试、恢复调度、回滚、暂存建库四个文件与基线逐个比较，Git blob 均相同。时间为 2026-12-30 UTC。

| 时间 | 提交与作业日志 | 该用例结果 |
| --- | --- | --- |
| 16:28:19 | [bf0ab850](https://github.com/Yukk1No/kinshoko/actions/runs/52789907199/job/163400565611) | 第 408 行，实际 1，预期 0 |
| 19:50:27 | [33db6db1](https://github.com/Yukk1No/kinshoko/actions/runs/52825620388/job/163522604931) | 第 408 行，实际 1，预期 0 |
| 19:52:16 | [583fab34](https://github.com/Yukk1No/kinshoko/actions/runs/52825944241/job/163523468090) | 通过 |
| 21:32:20 | [fd09f4ac](https://github.com/Yukk1No/kinshoko/actions/runs/52842745859/job/163580595906) | 通过 |
| 22:24:33 | [7273e600](https://github.com/Yukk1No/kinshoko/actions/runs/52850936347/job/163608469076) | 第 408 行，实际 1，预期 0 |

**定位到具体轮次。** 三份失败日志最后一条完成记录均为 `verified content_restore_library_unpacked/exit: recovery=1`，随后出现 `content_restore_fault_child ... ok`，接着父进程断言失败。按 [`crates/kinshoko-core/tests/backup_content_restore.rs:325–333,390–408,446–448`](../../crates/kinshoko-core/tests/backup_content_restore.rs#L325-L448) 的循环顺序，紧接着运行的是 `content_restore_library_unpacked/error`。每轮新建临时目录，上一轮的批次不会带入。子进程只断言返回了错误，日志无法证明它已经到达预设的注入点。

### 为什么子进程通过，父进程却收到 1

1. [`crates/kinshoko-core/src/backup/target/restoring.rs:191–212,270–284`](../../crates/kinshoko-core/src/backup/target/restoring.rs#L191-L284) 将图库恢复到暂存目录，解包后检查故障点。出错时调用 `batch.rollback()`，回滚也出错时返回包含两个原因的 `RollbackIncomplete`。[`crates/kinshoko-core/tests/backup_content_restore.rs:317–318`](../../crates/kinshoko-core/tests/backup_content_restore.rs#L317-L318) 用 `result.is_err()` 接受了这两种结果，丢掉了区分它们的证据。
2. [`crates/kinshoko-core/src/backup/restore.rs:140–156,337–340,359–394`](../../crates/kinshoko-core/src/backup/restore.rs#L140-L394) 在回滚后才删日志并置 `finished`。未完成时 `Drop` 再试一次且忽略结果。父进程只在找到仍归本批所有的发布中日志、完成回滚并删掉日志后才加 1。因此这里的 1 表示一个补偿完成的批次，不能据此推算残留文件数。
3. [`crates/kinshoko-core/src/library/backup.rs:375–379`](../../crates/kinshoko-core/src/library/backup.rs#L375-L379) 为了取回资料库信息，对暂存目录调用了 `Library::open`。[`crates/kinshoko-core/src/library/mod.rs:317–326,351–358`](../../crates/kinshoko-core/src/library/mod.rs#L317-L358) 还会启动孤儿扫描、占位图补齐和缩略图清理。[`crates/kinshoko-core/src/library/recovery.rs:346–374`](../../crates/kinshoko-core/src/library/recovery.rs#L346-L374) 的扫描线程自行检查取消，调用方没有等待线程退出。暂存目录交回回滚代码时，后台工作可能尚未结束。

**根因的证据边界。** 已确认暂存建库启动了不必要的后台工作，且旧测试吞掉了回滚错误的类型。[修复 PR #1634](https://github.com/Yukk1No/kinshoko/pull/1634) 记录了扫描启动次数从 1 降至 0 的回归测试。上述 Windows 日志没有保留底层 I/O 错误或句柄信息，无法把某个线程持锁认定为三次失败的唯一原因。

### 最小修复与验收

以下摘自 [#1634 的 `3c86fa51`](https://github.com/Yukk1No/kinshoko/commit/3c86fa51332f29d8b53eb0dcfd3b426d3b9a5017)。在原连接上同步对账，关闭后只读检查身份，同时让子进程直接报告回滚错误。若已合入该修复，无需重复应用。

```diff
--- a/crates/kinshoko-core/src/library/backup.rs
+++ b/crates/kinshoko-core/src/library/backup.rs
@@ -375,6 +375,5 @@
             tx.commit()?;
+            super::recovery::reconcile(&mut conn, root)?;
             drop(conn);
-            // 按资料库自己的规则打开一次：对账、确认能用。
-            let library = Library::open(root)?;
-            Ok(library.info().clone())
+            Library::inspect(root)
         })();
--- a/crates/kinshoko-core/tests/backup_content_restore.rs
+++ b/crates/kinshoko-core/tests/backup_content_restore.rs
@@ -317,3 +317,12 @@
     if std::env::var("KINSHOKO_FAULT_ACTION").as_deref() == Ok("error") {
-        assert!(result.is_err());
+        use kinshoko_core::backup::{BackupError, RestoreProblem};
+        let Err(error) = result else {
+            panic!("fault did not interrupt restore");
+        };
+        assert!(
+            !matches!(&error, BackupError::Incomplete(reason)
+                if matches!(**reason, RestoreProblem::RollbackIncomplete { .. })),
+            "inline rollback failed at {:?}: {error:?}",
+            std::env::var("KINSHOKO_FAULT")
+        );
     } else {
```

在 Windows 上运行现有回归用例。[`crates/kinshoko-core/Cargo.toml:10,34–36`](../../crates/kinshoko-core/Cargo.toml#L10-L36) 显式注册了这个测试目标，`autotests = false` 不影响执行。

```sh
cargo test --locked -p kinshoko-core --test backup_content_restore -- interrupted_and_failed_publication_rolls_back_only_its_batch_then_can_retry --exact --nocapture
```

验收时应看到三处故障点各自的两条完成记录，`exit` 由父进程收尾一次，`error` 由子进程当场收尾，父进程计数为零。保留第 409–445 行的旧图库、参考组、名称偏好、恢复目录及重试断言。本文复核了历史 CI 和修复差异，本地未运行 Windows 测试。
