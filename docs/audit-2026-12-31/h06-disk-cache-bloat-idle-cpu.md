# H06 · 用半年以后，哪些文件和后台工作还在

审计基线为 `origin/main` 的 `f088d0fc5fd9ca96c9d828d56f672f4d61aceeca`。本次只加审计记录。先修 **分享包回滚后整库残留**、**永久删除丢失缩略图清理任务** 和 **查看器按像素累积派生图**。待机先处理 **打标空队列仍读完整词表、逐库开连接**。

| 编号 | 危害 | 触发后留下的东西 | 位置或周期 |
|---|---|---|---|
| 01 | 高 | 分享包部分导入失败，已写入的原图和数据库留在暂存库 | 导入目标旁 |
| 02 | 高 | 永久删除成功，派生图清理意图丢失 | 资料库 `cache/thumbs` |
| 03 | 高 | 同一张图在不同精确宽度各留一份 | 资料库当前管线的 `sdr/pack` |
| 04 | 高 | 强制退出后，旧包临时文件和备份工作目录无人接管 | 导出目标旁 |
| 05 | 中 | 自动备份复制中断，原图分片中的临时文件逃过保留策略 | 备份目标 `kinshoko-backup/originals` |
| 06 | 中 | Pixiv 写入回滚留下不计入配额的包段 | 设备订阅目录，恢复成功才回收 |
| 07 | 低 | 清空缓存后索引 WAL 仍保留历史峰值 | 各 `pack` 的 `index.sqlite-wal` |
| 08 | 中 | 色卡随历史内容累积 | 设备 `palettes-v2.sqlite` |
| 09 | 中，限核心 API | 视觉搜索留下已删图片的特征 | 设备 `visual-search/<库 ID>` |
| 10 | 低 | 补齐线程在永久删除之后写回孤立占位图 | 资料库 `library.sqlite` |
| 11 | 中 | 关闭最后一张导入回执后非活动库仍占用连接和线程 | 每个访问过的目标库 |
| 12 | 中 | 打标空闲仍校验完整词表、逐库检查，状态线程独立采样 | 1 s、300 ms |
| 13 | 中 | 桌面无收起钉图且无待保存内容时仍轮询 | 60 ms |
| 14 | 低 | 自身在前台时仍遍历 Windows 游戏记录 | 2 s 或前台变化 |
| 15 | 低 | 订阅检查行不显示仍定时更新组件 | 30 s |

`crates/kinshoko-core/src/data_dirs.rs:1-5,30-45,63-66` 把设备数据默认放在程序旁的 `data`，支持覆盖和旧目录回退。只有相应目录位于 C 盘时才计入 C 盘。资料库、备份和导出位置各自独立。下文的高危指能留下整批原图、整包或大量派生图，中危指有条件的累积或持续空转，低危指局部小额占用或低成本唤醒。

复现使用 Linux、Rust 1.100.1、锁定依赖、合成图片和临时目录。半年按 180 天、每天运行 8 小时建模。字节数来自样本文件长度或表内有效载荷。周期换算忽略执行时间、系统挂起和调度延迟，各线程的次数不能相加当作硬件唤醒次数。未测 Windows 电量、物理磁盘读取量或真实用户分布。01–12 有合成数据、故障注入或受控 SQL 时序实测，13–15 按确定的源码分支列出触发和调用次数，未做 Windows 功耗采样。文末有可执行复现。以下修复片段均为建议，配额、清理期限和退避时间为建议值。

## 01 · 高 · 分享包回滚创建的锁文件让整库清理失败

**复现。** 导出三张图，在新库 `image` 表上建触发器，让已有一行时的下一次 INSERT 返回 `RAISE(ABORT,...)`，再用 `import_staged_share` 导入。第一张成功，第二张失败。关闭库后调用从壳层原样抽出的 `cleanup_stage`，得到 `DirectoryNotEmpty`，依赖清单仍列出 1 张原图。对照组正常导入三张后模拟发布前取消，清理成功。在内存中的函数源码加入下方普通文件检查和锁保护后，两组清理均成功。

**证据。** `src-tauri/src/library/share_package.rs:376-415,440-446` 在目标旁创建 `.kinshoko-import-<UUID>`，失败只尝试一次清理。`crates/kinshoko-core/src/library/share_package/import.rs:227-242` 在批量提交之后逐个取结果。已注册但失败的项经 `crates/kinshoko-core/src/library/import/commit.rs:253-263,452-468`、`crates/kinshoko-core/src/library/import/originals.rs:239-245` 进入 `crates/kinshoko-core/src/library/recovery.rs:195-197,225-236`。撤回时 `crates/kinshoko-core/src/library/backup.rs:182-195` 创建 `.originals.lock`。`src-tauri/src/library/share_package.rs:297-363` 先验完整棵树再开始删除，根目录白名单只有另两种锁，遇到这个文件整批退出。每次重试用新目录。

**修复。** 在 `cleanup_stage` 里按注释分三处插入。限制为已核对库身份的私有暂存根、普通空文件，保留原有未知文件拒删逻辑。正在使用的锁返回错误，保留暂存库。需要重试的目录可沿用第 04 项的设备侧任务清单。

```rust
// 314 行之前
let mut originals_guard = None;

// 342 行之后
let own_lock = dir == stage && name == ".originals.lock"
    && kind.is_file() && entry.metadata()?.len() == 0;
if own_lock {
    let file = fs::OpenOptions::new().read(true).write(true).open(&path)?;
    file.try_lock().map_err(io::Error::from)?;
    originals_guard = Some(file);
}
let database = database || own_lock;

// 359 行之后，目录删除之前
drop(originals_guard);
```

回归时另放入 `other.txt` 或非空同名文件，仍须拒删。发布成功后登记失败保留新库是 `src-tauri/src/library/share_package.rs:418` 的约定，不纳入回收。

## 02 · 高 · 原图已清，缩略图任务还没登记

**复现。** 文末三图实验先让第一张产生 181 个键。在 `cache/thumbs/<管线>/retire` 放一个同名普通文件模拟无法建目录，清空第一张所在的回收站，再移开障碍。操作成功，183 条缓存一条未减。随后正常永久删除第二张，降为 182 条。重新打开只剩 1 张图的库，`original_removal` 为 0，仍有 182 条、5,632,864 B。单独用两图做正常删除对照，182 条降为 1 条。失败发生在**永久删除**，普通移进回收站保留原图符合恢复语义。

**证据。** `crates/kinshoko-core/src/library/permanent_delete.rs:217-235,293-326` 先记原图债务，再改名隔离原图、删占位图、删债务，仅通过内存向量返回 SHA。`crates/kinshoko-core/src/library/permanent_delete.rs:178-189` 直到通知之后才调用 `remove_many`。`crates/kinshoko-core/src/library/thumbnail/cleanup.rs:65-92` 建目录失败直接返回，建标记或同步失败则过滤掉那张图。两步之间进程退出也会丢任务。重开时 `crates/kinshoko-core/src/library/recovery.rs:52-54` 只处理剩余债务，`crates/kinshoko-core/src/library/thumbnail.rs:287-301` 只重试已有标记、恢复包段和删旧管线。仍登记在 `segment` 的包不会被 `crates/kinshoko-core/src/library/thumbnail/media_cache_pack.rs:396-410` 当作废段。

**修复。** 用资料库迁移新增持久队列，删除原图债务与加入队列在同一条 SQL 的事务中完成。这样缓存目录不可写也不会阻止原图回收。保留重导入保护和多次执行安全性。

```sql
CREATE TABLE thumbnail_retire(sha TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TRIGGER queue_thumbnail_retire AFTER DELETE ON original_removal
WHEN NOT EXISTS (SELECT 1 FROM image WHERE sha256 = OLD.sha256)
BEGIN
  INSERT OR IGNORE INTO thumbnail_retire(sha) VALUES (OLD.sha256);
END;
```

在 `thumbnail/cleanup.rs` 新增下面的交接函数，由 `thumbnail.rs` 向 `library` 重导出。`clear_removals` 在第 251 行函数开头及 326 行返回前都调用 `thumbnail::handoff(conn, root)`。现有 `remove_many` 继续做即时清除，重开时 `retry` 处理崩溃遗留。文件同步成功后才确认队列，失败保留行。不要在持有 SQLite 写事务时等 `PUBLISH`。

```rust
pub(in crate::library) fn handoff(conn: &rusqlite::Connection, root: &Path) {
    let pending = (|| -> rusqlite::Result<Vec<String>> {
        let mut q = conn.prepare("SELECT sha FROM thumbnail_retire")?;
        q.query_map([], |r| r.get(0))?.collect()
    })();
    let Ok(pending) = pending else { return };
    if pending.is_empty() { return; }
    let _guard = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
    let dir = queue(root);
    if fs::create_dir_all(&dir).is_err() { return; }
    for sha in pending.iter().filter(|sha| valid_sha(sha)) {
        let mark = dir.join(sha);
        let saved = fs::File::create_new(&mark).or_else(|e| {
            if e.kind() != io::ErrorKind::AlreadyExists ||
                !mark.symlink_metadata()?.is_file() { return Err(e); }
            fs::OpenOptions::new().write(true).open(&mark)
        });
        if saved.and_then(|f| f.sync_all()).is_ok() {
            let _ = conn.execute("DELETE FROM thumbnail_retire WHERE sha=?1", [sha]);
        }
    }
}
```

历史漏单可在首次维护时用全库 `image` 与 `import_pending` 对照包键的 SHA 前缀，缺失项写入同一队列。不得用当前界面的可见集合。验收需同时覆盖清理时重新导入同一内容、标记不可写、清理中断后重开。

## 03 · 高 · 查看器为每个停稳宽度保存一版，当前管线内无淘汰

**复现。** 480×384 合成图逐次请求设备像素宽度 151 至 330，再重复一遍。三张图导入后的包从 3 条、113,254 B 变为 183 条、5,669,858 B，第二轮不再增加。仅第一张图增加 5,556,604 B。若每天看 20 张新图，各停稳在 5 个不同的非网格宽度，180 天就是 18,000 个额外键。单图受原宽限制，库级没有容量上限，实际压缩字节随图像而变。

**证据。** `src/viewer/useViewerSource.ts:44-76` 的 120 ms 防抖只合并连续操作。`src-tauri/src/library/thumbnails.rs:84-92` 把 `fit-<px>` 传到 `crates/kinshoko-core/src/library/thumbnail/derivative.rs:80-93,191-205,244-250`，小于原宽时用 `<sha>-<精确 px>`，写入参数为 `used=0, cap=None`。`crates/kinshoko-core/src/library/thumbnail/media_cache_pack.rs:162-190,285-303` 只在有上限时淘汰，合并段保留所有有效键。`crates/kinshoko-core/src/fidelity/mod.rs:18-29` 的九档限制用于网格，不约束这条看图路径。

**修复。** 保留精确渲染，每个 SHA 另存至多四个非网格宽度。将下段放在 `MediaCachePack::put` 的 188 行之后、`merge_levels` 之前，与本次写入共用事务。只处理已知数字后缀，保留 `full`、全部网格档和当前请求。复用已有 `compact` 队列，不能直接删共享包文件。

```rust
let tiers = &crate::fidelity::THUMBNAIL_TIERS;
if cap.is_none()
    && let Some((sha, label)) = key.split_once('-')
    && sha.len() == 64 && sha.bytes().all(|c| c.is_ascii_hexdigit())
    && label.parse::<u32>().is_ok_and(|px| !tiers.contains(&px))
{
    let mut q = db.prepare(
        "SELECT key,generation FROM entry
         WHERE key>=?1 AND key<?2 AND key<>?3 ORDER BY rowid DESC"
    ).map_err(sql)?;
    let rows = q.query_map(params![format!("{sha}-"), format!("{sha}."), key],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(sql)?.collect::<rusqlite::Result<Vec<_>>>().map_err(sql)?;
    drop(q);
    for (old, segment) in rows.into_iter().filter(|(k, _)|
        k.get(65..).and_then(|s| s.parse::<u32>().ok())
            .is_some_and(|px| !tiers.contains(&px))).skip(3)
    {
        db.execute("DELETE FROM entry WHERE key=?1", [old]).map_err(sql)?;
        Self::schedule_compaction(db, &segment)?;
    }
}
```

这是按插入顺序近似保留，命中时不写盘。范围上界利用 ASCII 中 `.` 紧邻 `-`。文末 180 个宽度包含 192 和 256 两个网格档，修复后三图最多 9 条。再请求已淘汰宽度，解码结果仍须精确匹配。旧键在同一 SHA 下一次新增非网格宽度时收敛。

## 04 · 高 · 强退后，分享包和备份包重导成功仍留下旧副本

**复现。** 在同一目录分别调用 `Library::export_share_package` 和 `export_backup_package`。输入一张 1280×1024 的合成 PNG，子进程进度回调在 `done_bytes >= 2 << 20` 时执行 `std::process::exit(99)`，父进程检查退出码再向相同路径正常导出。两次重导都成功，仍有 2,097,260 B 和 2,614,964 B 两个 `.kinshoko-<32 位 UUID>.partial`，以及一个 `.kinshoko-export-<32 位 UUID>` 工作目录。接近完成时中断可留下接近整包的原图字节。每月一次、每次已写 2 GiB 的假设下，半年是 12 GiB。

**证据。** `crates/kinshoko-core/src/library/share_package/export.rs:224-246,290`、`crates/kinshoko-core/src/backup/target/package.rs:104-119,132-134,166-185` 共同使用 `crates/kinshoko-core/src/package/writer.rs:67-84,183-199,219-227`。每次新建随机文件，发布前关闭再核对。备份工作目录另靠 `crates/kinshoko-core/src/backup/target/package.rs:76-85` 的 `Drop`。正常取消可走析构，强退跳过。`crates/kinshoko-core/src/package/cleanup.rs:40-62` 对 Windows 共享冲突只再等 10 和 20 ms，仍失败仅记录。下次创建不查旧任务。

**修复。** 将两种临时物分别放在同卷的专用目录 `.kinshoko-work-<id>` 中。根下仅放已加锁的 `owner` 与一个名为 `payload.partial` 的文件或名为 `snapshot` 的目录。把 `PackageWriter.temp` 指向前者，`WorkDir.0` 指向后者，避免把标记打进包。`PackageWriter` 和 `WorkDir` 各持有自己的锁直到发布或清理完成。创建时先写标记，后写大文件。下面两个函数可放在 `package/cleanup.rs`。

```rust
fn start_work(parent: &Path) -> io::Result<(PathBuf, fs::File)> {
    use std::io::Write;
    let id = uuid::Uuid::new_v4().simple().to_string();
    let root = parent.join(format!(".kinshoko-work-{id}"));
    fs::create_dir(&root)?;
    let mut owner = fs::File::create_new(root.join("owner"))?;
    owner.lock()?;
    owner.write_all(id.as_bytes())?;
    owner.sync_all()?;
    Ok((root, owner))
}

fn reclaim_work(parent: &Path, id: &str, snapshot: bool,
                known_tree: impl Fn(&Path) -> bool) -> io::Result<()> {
    use std::io::Read;
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) { return Ok(()); }
    let root = parent.join(format!(".kinshoko-work-{id}"));
    let meta = root.symlink_metadata()?;
    if !meta.is_dir() || !plain(&meta) { return Ok(()); }
    let marker = root.join("owner");
    let meta = marker.symlink_metadata()?;
    if !meta.is_file() || !plain(&meta) || meta.len() != 32 { return Ok(()); }
    let mut owner = fs::OpenOptions::new().read(true).write(true).open(&marker)?;
    if owner.try_lock().is_err() { return Ok(()); }
    let mut buf = [0u8; 32];
    owner.read_exact(&mut buf)?;
    if buf.as_slice() != id.as_bytes() { return Ok(()); }
    let data = root.join(if snapshot { "snapshot" } else { "payload.partial" });
    for entry in fs::read_dir(&root)? {
        let p = entry?.path();
        if p != data && p != marker { return Ok(()); }
    }
    match data.symlink_metadata() {
        Ok(m) if plain(&m) && snapshot && m.is_dir() && known_tree(&data) =>
            fs::remove_dir_all(&data)?,
        Ok(m) if plain(&m) && !snapshot && m.is_file() => fs::remove_file(&data)?,
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(e) => return Err(e),
        _ => return Ok(()),
    }
    fs::remove_file(marker)?;
    drop(owner);
    fs::remove_dir(root)
}
```

把函数可见性设为 `pub(crate)`。在导出准备阶段记录设备侧任务清单（目标父目录、id、种类），持锁期间完成登记后才创建载荷。下次访问同一目标时逐条重试，备份传 `managed_snapshot_tree`，单文件传 `|_| false`。只有确认目录消失才销账。现有 `crates/kinshoko-core/src/backup/target/files.rs:74-117` 会拒绝混入陌生内容的快照。未知旧文件只列给用户确认，不能按 `*.partial` 或目录年龄批删。验收需保留另一进程正在写的包、混入其他文件的目录和已发布目标。

## 05 · 中 · 自动备份原图复制中断后，分片临时文件躲过两次清理

**复现。** 按写入器的命名在目标 `kinshoko-backup/originals/<SHA 前两位>` 模拟一次中断，留下 `.<64 位 SHA>.tmp-<32 位 UUID>`，旁边放一个没有任何引用的纯 SHA 文件。以可读清单正常运行 `BackupTarget::run`，得到 `complete=true`，纯 SHA 文件被删，临时文件仍在。这是预置中断现场后跑真实回收逻辑。

**证据。** `crates/kinshoko-core/src/backup/target.rs:60-64,190-192,288-318,339-346` 把工作目录放在 `snapshots`，把原图放在 `originals`。`crates/kinshoko-core/src/backup/target/files.rs:36-50` 将临时文件放在后者，异常返回仅尝试删除一次，进程被杀连这一步也没有。`crates/kinshoko-core/src/backup/target/files.rs:119-137` 只清快照区，`crates/kinshoko-core/src/backup/target/prune.rs:66-90` 和 `crates/kinshoko-core/src/backup/target/files.rs:351-358` 只处理纯 64 位小写十六进制文件。重试会生成新 UUID。

**修复。** 把临时文件放进本次 `work`，复制、核对后仍按原流程改名到 `target`。禁止跨卷复制降级。只在清理未完成的快照时识别新名字，继续拒绝链接和未知文件。

```rust
// target.rs:318 改为 store(&dep.source, &target, sha, &work)?;
// files.rs:36 给 store 增加末参 work: &Path，保留目标分片建目录逻辑。
let tmp = work.join(format!(".copy-{}", uuid::Uuid::new_v4().simple()));

// files.rs:96 的顶层 match 增加这一臂。沿用 all() 的 plain 检查。
(n, false) if dir.extension().is_some_and(|s| s == "incomplete") =>
    n.strip_prefix(".copy-").is_some_and(owned_id),
```

把臂放在 `(MANIFEST, false)` 之后。`crates/kinshoko-core/src/backup/target/report/projection_tests.rs:15,27,37` 的三个 `store` 调用也补上末参 `dir.path()`。`.copy-*` 与发布目录不得并存，成功改名前断言本次临时文件均已移走。旧分片中无法确认归属的文件不自动删除。

## 06 · 中 · Pixiv 的配额漏算索引回滚前已经写完的包段

**复现。** 用 `ImageCache::new` 将 1 GiB 参数缩为 1 MiB。写 540 个不同键、每个 4096 B，随后让 `entry` 表的 `BEFORE INSERT` 触发器执行 `RAISE(ABORT,...)`，模拟文件写完而 SQL 失败。十次失败各写 512 KiB。删除触发器，再成功写一个新键。

| 时点 | `usage.total`（B） | `*.pack` 总长度（B） |
|---|---:|---:|
| 正常淘汰后 | 995,328 | 1,006,455 |
| 十次失败后 | 995,328 | 6,250,025 |
| 随后一次成功写 | 999,424 | 6,254,190 |
| 显式 `recover_cache` 后 | 999,424 | 1,010,620 |

差值精确等于 `10 × (524288 + 24 + 45)`。这是**同一进程内**可以反复累积的残留，成功执行恢复可回收。注入的是 SQLite 失败，不推断实际失败率。

**证据。** `src-tauri/src/subscription/mod.rs:165-168,189-196,319-325` 在设备 `subscriptions/browse-images` 上构造缓存，检查线程进入循环前恢复一次。`crates/kinshoko-core/src/subscription/image_cache.rs:10,35-46,89-101` 将上限交给 `pack-v1`。`crates/kinshoko-core/src/library/thumbnail/media_cache_pack.rs:23-26,89-129,180-190,252-283` 先创建 UUID 文件、写头和载荷，后登记 `entry`、`segment`。`crates/kinshoko-core/src/library/thumbnail/pack_index.rs:21-28,180-198` 只对已提交的行记账，失败前未进 `retired`。`crates/kinshoko-core/src/subscription/pixiv/images.rs:228-232` 仍返回下载结果。普通新写只清已登记废段，`crates/kinshoko-core/src/library/thumbnail/media_cache_pack.rs:396-432` 的目录盘点才认出无主文件。

**修复。** 给 `image_cache.rs:21-24` 的 `State` 增加 `repair_due: bool`，把 98–100 行替换为下段。`put` 返回后其包写锁已经释放，不在事务内递归拿锁。先修复再接受下一次写，避免反复造新文件。保留原有 epoch 和清退标记检查。

```rust
if state.repair_due {
    self.pack.recover()?;
    state.repair_due = false;
}
if let Err(error) = self.pack.put(&key, bytes, timestamp(), Some(self.cap), &state.reads) {
    state.repair_due = self.pack.recover().is_err();
    return Err(error);
}
state.reads.clear();
```

恢复如果因删除被占用而只留下 `retired` 行，原有写后 `reap` 继续重试。回归要核对索引指向的活段仍可读取，并验证触发器持续失败时不再每次多一个无主包。

## 07 · 低 · 清空 Pixiv 后仍留下索引 WAL 高水位

**复现。** 接上例执行 `prepare_cache_purge` 和 `finish_cache_purge`。有效条目、`usage` 和包段数均变成 0，`index.sqlite-wal` 首轮为 4,334,272 B，复跑为 4,330,152 B。用独占测试目录中的可写连接执行 `PRAGMA wal_checkpoint(TRUNCATE)` 后为 0 B。另一个两图样本正常删除第一张并重开库，缩略图索引 WAL 仍为 4,342,512 B。WAL 可被后续写入复用，这里只计清退后的残留，不能按天累加。

**证据。** `crates/kinshoko-core/src/library/thumbnail/pack_index.rs:76-100,138-146` 拿到写锁后启用 WAL 和 `SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE`，独立调用结束会关连接。`crates/kinshoko-core/src/subscription/image_cache.rs:110-121` 清前缀、恢复、删散文件和标记，没有在这次低频操作后收缩日志。这个配置只针对包索引。`crates/kinshoko-core/src/sqlite.rs:21-25` 的通用写库没有该开关。

**修复。** 仅在成功整包清退后尝试一次。给 `pack_index.rs` 的 `impl MediaCachePack` 增加以下方法，在 `finish_purge` 第 116 行后、删标记前调用。失败记录诊断，不能因此阻塞用户退出登录，也不要手删数据库边车文件。

```rust
pub(crate) fn shrink_after_purge(&self) -> io::Result<()> {
    let path = self.dir.join("index.sqlite");
    if !path.try_exists()? { return Ok(()); }
    reader::yield_to_writer(&self.dir);
    let guard = OpenOptions::new().read(true).write(true)
        .open(self.dir.join("writer.lock"))?;
    guard.try_lock().map_err(io::Error::from)?;
    let db = Connection::open_with_flags(sqlite_path(&path)?,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(sql)?;
    db.busy_timeout(std::time::Duration::ZERO).map_err(sql)?;
    let busy: i32 = db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [],
        |r| r.get(0)).map_err(sql)?;
    if busy != 0 { return Err(io::ErrorKind::WouldBlock.into()); }
    Ok(())
}
```

不要把截断挂到每张图的写路径。另可在包索引连接建立时设 `db.pragma_update(None, "journal_size_limit", 4_i64 << 20).map_err(sql)?;` 限制复位后保留的文件长度。它不能限制活跃事务中的 WAL 峰值。

## 08 · 中 · 色卡有过期索引，却没有维护调用

**复现。** 文末对前两张图调用 `fill_palettes`，随后把它们永久删除。第三张留在库里且未填色卡。重开后 `palette` 仍有 2 行。再用下方命令按 180 天生成独立内容，所有输入均假设已成功写卡。每天永久删除其中 210 张，并假设其他库没有副本。第 30、90、180 天分别是 9,000、27,000、54,000 行，其中 6,300、18,900、37,800 行已无在库来源。样本中的卡片和校验值用占位字节，只验证键和时间，未推算磁盘字节。

**证据。** `src-tauri/src/library/save_destination.rs:225-245` 和 `src-tauri/src/library/colors.rs:70` 分别触发导入写卡和按需补齐。`crates/kinshoko-core/src/session/palettes.rs:448-478,535-561,725-739` 复用设备缓存，`crates/kinshoko-core/src/palette_cache.rs:15-18,30-50,180-184,394-424` 以 SHA 为主键，写入时更新时间，`prune` 一次最多删 512 行。运行 `rg -n '\.prune\(|::prune\(' crates/kinshoko-core/src src-tauri/src`，排除测试后没有色卡清理调用。删库中图片也不会自动影响独立 SQLite 文件。相同内容跨库只占一行，不能见一库删除就按 SHA 清掉别库仍用的色卡。

```bash
python3 - <<'PY'
from pathlib import Path
import sqlite3, re, hashlib
p=Path("crates/kinshoko-core/src")
db=sqlite3.connect(":memory:")
for name in ("TABLE","EXPIRY"):
    db.execute(re.search(r'const '+name+r': &str = "([^"]+)"',(p/"palette_cache.rs").read_text())[1])
db.execute("create table live(sha blob primary key)")
for day in range(180):
    keys=[hashlib.sha256(str(day*300+i).encode()).digest() for i in range(300)]
    db.executemany("insert or replace into palette values(?,x'00',zeroblob(32),?)",[(k,day*86400000) for k in keys])
    db.executemany("insert into live values(?)",[(k,) for k in keys[:90]])
    if day in (29,89,179):
        print(day+1,db.execute("select count(*),sum(sha not in live) from palette").fetchone())
sql=re.search(r'"(DELETE FROM palette [^"]+)"',(p/"palette_cache.rs").read_text())[1]
batches=0
while db.execute(sql,(90*86400000,512)).rowcount:batches+=1
print(batches,db.execute("select count(*) from palette").fetchone())
print([180*8*3600000//ms for ms in [60,300,1000,2000]])
PY
```

**修复。** 在 `session/palettes.rs:477` 更新会话表后释放可见性许可，再用仍持有的缓存连接清一批。另在首次打开缓存后的独立维护任务中分批追旧账，不在读色卡时写访问记录。以写入后 90 天为例，模拟的 27,000 行过期数据需要 53 批。过期卡片即使仍有活图也可重算，这一取舍应与产品确认。

```rust
drop(_permit);
if !cards.is_empty() {
    let cutoff = crate::library::now_ms().saturating_sub(90 * 86_400_000_i64);
    if cache.prune(cutoff).is_err() {
        crate::diagnostics::warn("palette.prune", std::io::ErrorKind::Other);
    }
}
Ok((cards.len(), failures))
```

`DELETE` 释放页供之后复用，不承诺旧文件立刻缩小。`crates/kinshoko-core/src/palette_cache.rs:246-253` 采用内存回滚日志，不能把此文件的增长归给 WAL。

## 09 · 中，限核心 API · 视觉索引跳过已删图，但旧特征还在

**复现。** 文末 `WorkspaceSession::find_source` 对三张图建索引，永久删除两张，保留第三张再查一次。`image` 剩 1 行而 `features` 仍有 3 行。这是实跑核心 API 的结果。执行 `rg -n '\.find_(source|similar)\(' crates src-tauri/src`，基线调用见 `crates/kinshoko-core/tests/v14_visual_search_integration.rs:91-97`，没有找到桌面命令接入，不能计入当前桌面默认开销。

**证据。** `crates/kinshoko-core/src/visual_search/session.rs:112-125,165-191,241-247,300-316,371-377` 跳过已删除或不可用来源，按库 ID 打开设备索引，仅对新特征写入。`crates/kinshoko-core/src/visual_search/cache.rs:33-61,121-161` 用 `image_id` 覆盖，版本不变且库健康时不会重建。现有 `prune` 要求完整清单，调用见 `crates/kinshoko-core/src/visual_search/tests.rs:276`。`quick_check(1)` 每次打开仍需检查包含旧记录的数据库。

**修复。** 在 `visual_search/session.rs` 增加以下维护函数。由永久删除提交后的后台维护入口传入已核实的库位置和身份（也能覆盖最后一张被删的情形），复用同一把缓存所有权锁。缺库、身份变化、读取失败一律跳过，不能把过滤后的 `groups`、单批 `keys` 或安全模式视角当成全库。

```rust
fn prune_library(device: &Path, root: &Path, id: &str) -> Option<usize> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
        return None;
    }
    let dir = device.join("visual-search").join(id);
    let owner = cache_owner(&dir);
    let _lease = owner.lock().unwrap_or_else(|e| e.into_inner());
    if !dir.join("visual-search.sqlite").is_file() { return None; }
    let (info, db) = crate::Library::inspect_connection(root).ok()?;
    if info.id != id { return None; }
    let mut q = db.prepare("SELECT id, sha256 FROM image").ok()?;
    let rows = q.query_map([], |r| Ok(WorkspaceSourceTarget {
        library_id: id.to_owned(), image_id: r.get(0)?, content_id: r.get(1)?,
    })).ok()?;
    let live = rows.map(|r| key(&r.ok()?).ok()).collect::<Option<Vec<_>>>()?;
    Cache::open(&dir).ok()?.prune(&live).ok()
}
```

这里的 `Library::inspect_connection` 见 `crates/kinshoko-core/src/library/mod.rs:246-263`。数据库里的软删除图和未显示图都保留，只有完整查询成功且确实没有图片时才允许空清单。

## 10 · 低 · 永久删除后，迟到的后台补齐可以复活占位行

**复现。** 在内存 SQLite 加载 `crates/kinshoko-core/src/library/migrations/0313_placeholders.sql:4-9`，用只有 `sha256` 列的 `image` 表按下列顺序重放。原语句产生 1 条无主行，替换语句产生 0 条。随后插入同内容的活图，两种语句都能正常更新。这里控制了 SQL 执行顺序，未测实际线程撞上该顺序的频次。

**证据。** `crates/kinshoko-core/src/library/thumbnail/fill.rs:19-45,48-73` 先取待补齐清单，放掉连接去解码，再把结果交给写线程。期间 `crates/kinshoko-core/src/library/permanent_delete.rs:304-315` 可以删掉最后一个来源和占位图。`crates/kinshoko-core/src/library/thumbnail.rs:235-252` 无条件 UPSERT，表无外键。之后的查缺以 `image` 为起点，找不到这些残留行。导入也通过 `crates/kinshoko-core/src/library/thumbnail/derivative.rs:144-153` 进入同一写入点。

**修复。** 将 244–246 行改成以下 SQL，使所有权判断和写入共用一条语句，回收站里的图仍保留占位图。

```sql
INSERT INTO placeholder (sha256, pipeline, mime, bytes)
SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM image WHERE sha256=?1)
ON CONFLICT (sha256) DO UPDATE SET pipeline=excluded.pipeline,
    mime=excluded.mime, bytes=excluded.bytes;
```

```bash
python3 - <<'PY'
from pathlib import Path
import re,sqlite3
p=Path('crates/kinshoko-core/src/library')
ddl=(p/'migrations/0313_placeholders.sql').read_text()
sql=re.search(r'"(INSERT INTO placeholder [^"]+)"',(p/'thumbnail.rs').read_text())[1]
db=sqlite3.connect(':memory:')
db.executescript(ddl+'CREATE TABLE image(sha256 TEXT PRIMARY KEY);')
fixed=sql.replace('VALUES (?1, ?2, ?3, ?4)','SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM image WHERE sha256=?1)')
for q in (sql,fixed):
 db.executescript("DELETE FROM placeholder;INSERT INTO image VALUES('a');")
 keys=db.execute("SELECT sha256 FROM image WHERE sha256 NOT IN (SELECT sha256 FROM placeholder WHERE pipeline='v2')").fetchall()
 db.executescript("DELETE FROM image; DELETE FROM placeholder WHERE sha256='a' AND NOT EXISTS(SELECT 1 FROM image WHERE sha256='a');")
 db.execute(q,(keys[0][0],'v2','image/webp',b'x'))
 print('late',db.execute('select count(*) from placeholder').fetchone()[0])
 db.execute("insert into image values('a')")
 db.execute(q,('a','v2','image/webp',b'y'))
 print('live',db.execute('select bytes from placeholder').fetchall())
 db.execute('delete from image')
PY
```

## 11 · 中 · 关闭最后一张回执仍保留非活动库的连接和写线程

**复现。** 不启动打标。依次建五个空库，让第五个保持活动。向其余四个分别导入同一张 16×16 PNG，每次等成功、调用 `dismiss_import`、断言任务列表为空，等 150 ms 后统计 `/proc/self/fd` 中目标文件名以 `library.sqlite` 开头的项。依次为 **12 → 25 → 37 → 50 → 62**。切到第一个库，300 ms 后降为 13。释放 `DeviceLibraries` 后为 0。复跑为 `12 → 24 → 37 → 49 → 61 → 12 → 0`。另一次在回执关闭前记录目标的 `Weak<Library>`，确认四个强引用计数为 `[1,1,1,1]`，切库后为 `[2,0,0,0]`。增长按不同目标库计，同库反复导入会复用。这里测到的是进程内持有过久，未证明每次操作都泄漏，也不能把 Linux 描述符数直接套到 Windows。

**证据。** `src-tauri/src/library/save_destination.rs:222-247,266-282` 对固定目标启动和关闭任务。`crates/kinshoko-core/src/device_libraries/imports.rs:301-310,349-373,144-162,450-473` 在收尾时释放任务自己的 `_library`，关闭时清撤销证据和任务。`crates/kinshoko-core/src/device_libraries.rs:116-126,335-350,205-215,468-482` 还持有 `writers` 强引用，切换时筛掉无主项或取消登记时移除。每库都带四个读连接、一个写连接与一条阻塞等待的线程，见 `crates/kinshoko-core/src/library/mod.rs:184,349-369`、`crates/kinshoko-core/src/library/store/readers.rs:37-45`、`crates/kinshoko-core/src/library/store.rs:494-509,528-534`。阻塞等待本身不计作 CPU 空转。

**修复。** 在 `dismiss_import` 末尾替换 `self.tasks.remove(task_id);`。只在确实移除了最后一张所属回执时放掉缓存的强引用。保留 `live_writers` 弱索引，其他持有者仍能复用同一连接。不要在任务刚完成时关闭，未关闭回执还需要 TEMP 表执行撤销。

```rust
let removed = self.tasks.remove(task_id).is_some();
let retired = if removed
    && self.current.as_ref().is_none_or(|l| l.info().id != library_id)
    && !self.tasks.values().any(|t| t.belongs_to(library_id))
{
    self.writers.remove(library_id)
} else {
    None
};
drop(retired);
```

上段可直接验证释放效果。正式接线时将 `retired` 随内部返回值带出 `with_libraries` 和 `with_visibility` 再 `drop`，避免登记锁内等 `Writer::drop` 的 `join`。验收还要保留同库第二张回执、当前库和另有保存任务的句柄。下节的打标扫描也能重新打开库，单修此处不能保证启用打标时常驻数量下降。

## 12 · 中 · 打标无图可打仍读整张词表、逐库开连接

**复现。** 用 `crates/kinshoko-core/tests/support/mod.rs:35-40,103-134` 的 CPU 模型夹具，词表重复 5,000 次，更新其预期哈希，得到 735,000 B。四个已登记空库，`InMemoryTagger`，无下载、无推理。提供者按壳层顺序调用 `library_folder` 和 `write`，在 `writer` 入口计数。`strace -f -tt -e trace=openat` 显示进入 `Idle` 后的 4.2 秒内仍有 3 次只读打开 `selected_tags.csv`，`writer` 从 8 增到 20，正好又扫了三轮四个库。暂停稳定后观察 2.1 秒，词表打开次数为零。空闲和暂停的行为不同。

**证据。** `src-tauri/src/tagging.rs:89-107,195-219` 使用默认调度。`crates/kinshoko-core/src/tagging/scheduler.rs:75-94,214-245,419-443` 设 1 秒超时并支持主动唤醒。`crates/kinshoko-core/src/tagging/scheduler/worker.rs:50-71,176-218,230-252,294-311,328-356` 每轮先确认模型就绪，再找任务。`crates/kinshoko-core/src/tagging/models/mod.rs:235-241,387-408` 对 ONNX 查标记和长度，对 CSV 每次分配 1 MiB 缓冲并完整读取计算 SHA-256。按每秒一次、半年 5,184,000 轮估算，样本约 **3.47 TiB 逻辑哈希输入**。页缓存命中仍要校验，实测轮次会因执行时间减少。

`src-tauri/src/library/access.rs:47-65` 的 `library_folder` 和 `write` 分别走 `crates/kinshoko-core/src/device_libraries/registration.rs:40-54,142-166`、`crates/kinshoko-core/src/device_libraries.rs:335-350`，都经 `crates/kinshoko-core/src/library/mod.rs:246-256` 打开只读连接核对身份，复用写句柄之前已查两遍。`crates/kinshoko-core/src/tagging/scheduler/worker.rs:15-36` 的计数缓存只能省掉重数，仍需 `crates/kinshoko-core/src/library/tagging_state.rs:154-164` 读取版本。

**修复。** 在 `crates/kinshoko-core/src/tagging/scheduler/round.rs:51-62,202-229` 让输入开始也发唤醒，输入结束已有唤醒。只在第 251 行空队列且本轮已经结算后退避，保留 3 秒安静期、模型完整性校验、身份复查、全屏和失败重试原节奏。外部改库不一定发事件，保留超时兜底。

```rust
// round.rs，TaggingInput::new 中替换第一句
shared.wake(|c| c.round.input(true));

// round.rs，增加方法
impl Round {
    pub(super) fn settled(&self) -> bool {
        self.wave.is_none() && self.active_inputs == 0
    }
}

// worker.rs:251，已经释放上面的 control 锁
let settled = self.shared.control().round.settled();
let delay = if settled && unknown == 0 {
    self.config.poll_interval.max(Duration::from_secs(15))
} else {
    self.config.poll_interval
};
self.shared.sleep(delay);
```

在应用内新图提交之后调用已有 `Tagging::wake`。未通知的外部写入最多多等约 14 秒。验收空闲一分钟目标为约 4 轮，主动导入、恢复和重试都应马上打断等待。若测试使用短轮询，将 15 秒做成 `with_catalog` 才启用的配置。

**另一路采样。** `src-tauri/src/tagging.rs:139-160,171-177` 即使暂停也每 300 ms 调用 `crates/kinshoko-core/src/tagging/scheduler.rs:373-376,475-481` 两次取锁，复制快照再比较，半年名义上约 1,728 万次。相同状态不会广播。这个周期来自壳层代码，未算入上述核心进程实测。可先只优化明确暂停的时段。给 `impl Tagging` 增加以下方法，壳层在 `changed` 消费快照前记住 `paused`，循环末尾替换固定睡眠。复用原条件变量，恢复不会丢唤醒，活动时仍按原频率采样日志。

```rust
pub fn wait_for_resume(&self) -> bool {
    self.shared.wait_while_paused();
    !self.shared.control().stop
}

// src-tauri/src/tagging.rs，取得 status 后
let paused = matches!(&status.status, kinshoko_core::tagging::TaggingStatus::Paused);
// 保留原日志和 changed/publish，在循环末尾
if paused {
    if !tagging.wait_for_resume() { break; }
} else {
    std::thread::sleep(Duration::from_millis(300));
}
```

## 13 · 中 · 桌面没有一张钉图，贴边线程仍每 60 ms 取前台窗口

**触发与证据（Windows 源码）。** `src-tauri/src/desktop/mod.rs:297-306` 在恢复钉图前无条件启动线程。沿 `src-tauri/src/desktop/edge.rs:19-50,62-80,190-206` 代入 `hidden=false`、`dirty=false`、空桌面。每次睡到下一个 60 ms 截点，调用 `src-tauri/src/desktop/win32/mod.rs:239-251` 的 `GetForegroundWindow` 和有窗口时的 `GetWindowThreadProcessId`，再锁 `edge`、查 `any_hidden`，进入 `flush` 后才因干净而返回。按半年折算约 **8,640 万轮**。没有每轮写盘或查光标。收起后约 15 ms 的悬停检查有实际交互用途，不能一起放慢。

**修复。** 借用已有的前台事件线程记住外部窗口。把 `remember_external_foreground` 改为 `pub(crate)`，在 `desktop/mod.rs` 用 `#[cfg(windows)] pub(crate) use edge::observe_front;` 导出下方函数。在 `src-tauri/src/shell/game_watch.rs:39-45` 的循环首行调用 `crate::desktop::observe_front(changes.is_some());`。只有监听成功才让贴边线程慢下来，前台监听失败或尚未启动时沿用原路径。

```rust
// desktop/edge.rs
static EDGE_THREAD: std::sync::OnceLock<std::thread::Thread> = std::sync::OnceLock::new();
static WATCHING: AtomicBool = AtomicBool::new(false);

#[cfg(windows)]
pub(crate) fn observe_front(listening: bool) {
    remember_external_foreground();
    WATCHING.store(listening, Ordering::Release);
}

pub(super) fn wake_edge() {
    if let Some(worker) = EDGE_THREAD.get() { worker.unpark(); }
}

pub(super) fn request_save(flag: &AtomicBool) {
    if !flag.swap(true, Ordering::AcqRel) { wake_edge(); }
}

// start 的线程内，进入 loop 前
let _ = EDGE_THREAD.set(std::thread::current());

// 替换 loop 开头的 sleep，保留后面的 due、hover、flush
if !hidden && WATCHING.load(Ordering::Acquire)
    && !state(&app).dirty.load(Ordering::Acquire)
{
    std::thread::park_timeout(Duration::from_secs(2));
} else {
    std::thread::sleep(poll_delay(hidden, maintenance.saturating_duration_since(Instant::now())));
}
```

`src-tauri/src/desktop/edge.rs:125-132,164-167` 切换收起和换桌后调用 `wake_edge()`。将以下写脏标志的位置统一改成 `crate::desktop::edge::request_save(&state(app).dirty)`，按局部变量调整 `app` 借用。`src-tauri/src/desktop/mod.rs:211,242`、`src-tauri/src/desktop/desk_commands.rs:452-455`、`src-tauri/src/desktop/pins/commands.rs:203,211`、`src-tauri/src/desktop/pins/native/courier.rs:191-193`、`src-tauri/src/desktop/pins/motion.rs:167`、`src-tauri/src/desktop/pins/opening.rs:10,150`。保留 `save_locked` 的失败重试和退出强制刷新。用空桌面静置 60 秒核对维护轮次从约 1,000 降至约 30，再测画笔焦点交还、收起显露和退出立即保存。

## 14 · 低 · Kinshoko 自己在前台仍枚举游戏注册表

**触发与证据（Windows 源码）。** `src-tauri/src/shell.rs:148-152` 启动监听。`src-tauri/src/shell/game_watch.rs:21-57,86-106` 监听前台变化，无变化时也每 2 秒重查。将前台设为本应用，Rust 在进入 `game_in_front` 之前仍先求值 `known_games(games)`，枚举 `HKCU\System\GameConfigStore\Children`，逐项开子键取 `MatchedExeFullPath`。`crates/kinshoko-core/src/shortcuts/game.rs:22-37` 对无前台窗口或本进程立即返回 `false`。若一直在本应用，半年约 259.2 万次多余查询尝试，键不存在则止于打开根键。无外部窗口时也无需查询独占全屏状态。

**修复。** 替换 `watch` 里的 `let now = ...`，保留后续状态比较、快捷键恢复、事件等待和两秒兜底。外部窗口读不到程序路径时依然要判断独占全屏。

```rust
let front = front_window();
let now = front.as_ref().is_some_and(|f| {
    if f.ours { return false; }
    let known = if f.exe.is_some() { known_games(games) } else { Vec::new() };
    game_in_front(Some(f), crate::tagging::user_notification_state(), &known)
});
```

回归时给 `known_games` 加计数器。无窗口、本应用及无路径三种情况都应为零。已知游戏切回 Kinshoko 仍须恰好触发一次 `changed(false)`。

## 15 · 低 · 订阅检查行返回空，30 秒计时器仍在运行

**触发与证据（前端源码）。** 开启订阅，保持订阅设置页挂载，退出登录或清空订阅列表。`src/subscriptions/SubscriptionSettings.tsx:46-49,85,174-192` 只看 `on` 就挂载 `CheckRow`，先调用 `useNow()` 再按 `view.kind` 返回空。`src/subscriptions/checkStatus.ts:18-24,55-63` 的 effect 每 30 秒执行 `setNow(Date.now())`，组件卸载才清除。无可见内容时仍每小时安排 120 次本地更新。该定时器不发网络请求，关闭设置页后也不会继续。

**修复。** 在父组件第 85 行按现有 `checkView` 的空分支决定是否挂载。保留子组件内 Hook 顺序和有订阅时的时间更新。

```tsx
{on && status.login.state === "loggedIn" && list.length > 0 && (
  <CheckRow status={status} list={list} onError={onError} />
)}
```

用假时钟和 `vi.spyOn(window, "setInterval")` 只统计第二个参数为 `30_000` 的调用。未登录、过期和空列表均不应注册，加入第一条订阅时启用，删掉最后一条后应配对清除。

## 复现命令 · 01–09、11–12

在文首提交的仓库根目录用 Bash 子进程执行整块。需要 Linux、Rust 1.100.1、Cargo、`strace` 和 `/proc`。用项目锁文件编译核心库，从本提交的集成测试引入造图库函数，从壳层截取原样的暂存清理函数。不启动桌面、不访问 Pixiv、不下载模型。Cargo 可能需要下载依赖。脚本使用临时目录，退出时清掉本次的构建和样本。文件描述符数、跟踪时刻和 WAL 长度会随系统变化，比较同轮对照。

```bash
(
set -euo pipefail
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
export TMPDIR="$out" CARGO_TARGET_DIR="$out/build" CARGO_PROFILE_DEV_DEBUG=0
cargo build -p kinshoko-core --locked
b="$CARGO_TARGET_DIR/debug"
args=()
for dir in "$b"/build/*/*/out "$b"/deps; do
    if [[ -d "$dir" ]]; then args+=(-L "dependency=$dir"); fi
done
for dep in kinshoko_core image tempfile rusqlite uuid sha2; do
    args+=(--extern "$dep=$(find "$b" -name "lib$dep-*.rlib" -print -quit)")
done
{
sed '/^#\[test\]/,$d' crates/kinshoko-core/tests/v14_visual_search_integration.rs
sed -n '297,364p' src-tauri/src/library/share_package.rs
cat <<'RS'
use std::{fs, path::{Path,PathBuf}, sync::Arc, time::Duration};
use kinshoko_core::{reference_groups::ReferenceGroups, workspace::WorkspaceSourceTarget,
    fidelity::{thumbnail_pipeline,DEFAULT_DOWNSCALE}, package::PackageReader,
    subscription::{image_cache::ImageCache, pixiv::PixivImages, pace::Pacers}};
fn sql(file:&Path, q:&str)->i64 {
    let db=rusqlite::Connection::open_with_flags(file,rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    db.query_row(q,[],|r|r.get(0)).unwrap()
}
fn main() {
    let dir=tempfile::tempdir().unwrap();
    let s=workspace(&dir);
    let root=dir.path().join("lib");
    let lib=s.with_libraries(|d|d.create(&root,"lib")).unwrap();
    s.configure_library(&lib);
    let id=lib.info().id;
    let ids=import_images(&dir,&lib,[scene(42),scene(2),scene(3)].into_iter());
    let file=dir.path().join("out.ksk");
    lib.export_share_package(&file,Default::default(),None,&[],Default::default(),&mut |_|Ok(())).unwrap();
    let stage=dir.path().join("stage");
    let target=Library::create(&stage,"test").unwrap();
    let sid=target.info().id;
    rusqlite::Connection::open(stage.join("library.sqlite")).unwrap().execute_batch(
        "CREATE TRIGGER reject BEFORE INSERT ON image WHEN (SELECT count(*) FROM image)=1
         BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
    assert!(PackageReader::open(&file).unwrap().import_staged_share(&file,&target,None,&mut |_|Ok(())).is_err());
    drop(target);
    println!("lock={} cleanup={:?}",stage.join(".originals.lock").exists(),cleanup_stage(&stage,Some(&sid)));
    let cancel=Arc::new(AtomicBool::new(false));
    let sources=ids[..2].iter().map(|i| WorkspaceSourceTarget {
        library_id:id.clone(), image_id:i.clone(),
        content_id:lib.original_path(i).unwrap().file_stem().unwrap().to_str().unwrap().into()
    }).collect();
    s.fill_palettes(false,sources,&cancel,|_|{}).unwrap();
    let shot=screenshot(&scene(42));
    assert!(s.find_source(&shot,None,&cancel).unwrap().failures.is_empty());
    let pipe=root.join("cache/thumbs").join(thumbnail_pipeline(DEFAULT_DOWNSCALE));
    let pack=pipe.join("sdr/pack/index.sqlite");
    let info=|| println!("entries={} bytes={}",sql(&pack,"SELECT count(*) FROM entry"),sql(&pack,"SELECT total FROM usage"));
    info();
    let a=s.authorize_image(&id,&ids[0]).unwrap();
    for _ in 0..2 {
        for px in 151..331 { a.display_bytes(Some(px)).unwrap(); }
        info();
    }
    drop(a);
    let marker=pipe.join("retire");
    let groups=ReferenceGroups::open(&dir.path().join("groups")).unwrap();
    for i in [0,1] {
        if i==0 { fs::write(&marker,b"blocked").unwrap(); }
        lib.edit(&ids[i..=i],&[ImageEdit::Delete]).unwrap();
        let p=lib.preview_empty_trash(&groups).unwrap();
        lib.permanent_delete(&p.image_ids,&p.token,&groups).unwrap();
        if i==0 { fs::remove_file(&marker).unwrap(); }
        info();
    }
    s.find_source(&shot,None,&cancel).unwrap();
    drop(lib); drop(s);
    let _reopen=Library::open(&root).unwrap();
    std::thread::sleep(Duration::from_millis(500));
    info();
    let app=dir.path().join("app");
    println!("images={} debts={} colors={} features={}",
        sql(&root.join("library.sqlite"),"SELECT count(*) FROM image"),
        sql(&root.join("library.sqlite"),"SELECT count(*) FROM original_removal"),
        sql(&app.join("palettes-v2.sqlite"),"SELECT count(*) FROM palette"),
        sql(&app.join("visual-search").join(id).join("visual-search.sqlite"),"SELECT count(*) FROM features"));
    let remote=dir.path().join("browse-images");
    let img=ImageCache::new(&remote,1<<20);
    let folder=remote.join("pack-v1");
    let idx=folder.join("index.sqlite");
    let stats=|| {
        let bytes:u64=fs::read_dir(&folder).unwrap().flatten()
            .filter(|f|f.path().extension().is_some_and(|x|x=="pack"))
            .map(|f|f.metadata().unwrap().len()).sum();
        println!("usage={} pack={} wal={}",sql(&idx,"SELECT total FROM usage"),bytes,
            fs::metadata(folder.join("index.sqlite-wal")).map_or(0,|m|m.len()));
    };
    let ddl=|q:&str| {
        let db=rusqlite::Connection::open(&idx).unwrap();
        db.set_db_config(rusqlite::config::DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE,true).unwrap();
        db.execute_batch(q).unwrap();
    };
    for i in 0..540 { img.put(&i.to_string(),&[1;4096]).unwrap(); }
    stats();
    ddl("CREATE TRIGGER reject BEFORE INSERT ON entry BEGIN SELECT RAISE(ABORT,'fixture'); END;");
    for i in 0..10 { assert!(img.put(&format!("err{i}"),&vec![0;512*1024]).is_err()); }
    stats();
    ddl("DROP TRIGGER reject");
    img.put("normal",&[1;4096]).unwrap();
    stats();
    let pix=PixivImages::new(Arc::new(Pacers::default()),img);
    pix.recover_cache().unwrap(); stats();
    pix.prepare_cache_purge().unwrap(); pix.finish_cache_purge().unwrap(); stats();
    ddl("PRAGMA wal_checkpoint(TRUNCATE)"); stats();
}
RS
} | rustc --edition 2024 -Awarnings "${args[@]}" -o "$out/check" -
"$out/check"
{
sed '/^#\[test\]/,$d' crates/kinshoko-core/tests/v14_visual_search_integration.rs
cat <<'RS'
use std::{path::Path,fs,process};
use kinshoko_core::{backup::*,reference_groups::ReferenceGroups, RegisteredLibrary};
fn run(path:&Path, mode:&str,crash:bool){
 let lib=Library::open(&path.join("lib")).unwrap();
 let info=lib.info();
 let reg=[RegisteredLibrary{id:info.id,name:info.name,root:info.root}];
 let groups=ReferenceGroups::open(&path.join("groups")).unwrap();
 let scope=compute_scope(&reg,&groups.list().unwrap(),&ScopeSelection::All);
 let sources=BackupSources{libraries:&reg,groups:&groups};
 let at=Stamp::new(1_791_158_400_000,480);
 let progress=|n:u64|{if crash && n>=2<<20 {process::exit(99)}};
 let file=path.join(format!("{mode}.ksk"));
 match mode {
 "backup"=>{export_backup_package(&PackageExport{scope:&scope,sources:&sources,catalog:None,settings:None,at,volume:Default::default()},&file,&||false,&mut |p|progress(p.done_bytes)).unwrap();},
 "share"=>lib.export_share_package(&file,Default::default(),None,&[],Default::default(),&mut |p|{progress(p.done_bytes);Ok(())}).unwrap(),
 _=>{
   let target=BackupTarget::new(path);
   let sha=Library::dependencies_at(&reg[0].root,&reg[0].id).unwrap().originals[0].file.sha256.clone();
   let shard=path.join("kinshoko-backup/originals").join(&sha[..2]);
   fs::create_dir_all(&shard).unwrap();
   let tmp=shard.join(format!(".{sha}.tmp-0123456789ab4def8123456789abcdef"));
   fs::write(&tmp,b"truncated").unwrap();
   let loose=shard.join(format!("{}{}",&sha[..2],"0".repeat(62)));
   fs::write(&loose,b"unused").unwrap();
   let report=target.run(&scope,&sources,at,&mut |_|{}).unwrap();
   println!("folder ok={} .tmp remains={} loose remains={}",report.complete,tmp.exists(),loose.exists());
 }
 }
}
fn main(){
 let args:Vec<_>=std::env::args().collect();
 if args.len()>1 {run(Path::new(&args[1]),&args[2],true);return;}
 let dir=tempfile::tempdir().unwrap();
 let lib=Library::create(&dir.path().join("lib"),"lib").unwrap();
 let mut seed=19u64;
 let img=RgbImage::from_fn(1280,1024,|_,_|{seed=seed.wrapping_mul(6364136223846793005).wrapping_add(1);let s=seed.to_be_bytes();Rgb([s[0],s[1],s[2]])});
 import_images(&dir,&lib,[img].into_iter());drop(lib);
 for mode in ["share","backup"] {
 let status=process::Command::new(std::env::current_exe().unwrap()).arg(dir.path()).arg(mode).status().unwrap();
 assert_eq!(status.code(),Some(99));
 run(dir.path(),mode,false);
 println!("after {mode}:");
 for f in fs::read_dir(dir.path()).unwrap().flatten().filter(|f|f.file_name().to_string_lossy().starts_with(".kinshoko-")) { println!("{:?} {}",f.file_name(),f.metadata().unwrap().len()); }
 }
 run(dir.path(),"folder",false);
}
RS
} | rustc --edition 2024 -Awarnings "${args[@]}" -o "$out/export" -
"$out/export"
rustc --edition 2024 -Awarnings "${args[@]}" -o "$out/fds" - <<'RS'
use std::{fs,time::Duration,thread,sync::Arc};
use kinshoko_core::{DeviceLibraries,library::ImportSource};
fn handles(){
 let n=fs::read_dir("/proc/self/fd").unwrap().flatten().filter_map(|e|fs::read_link(e.path()).ok()).filter(|p|p.file_name().is_some_and(|f|f.to_string_lossy().starts_with("library.sqlite"))).count();
 eprintln!("library fds={n}");
}

fn main(){
 let dir=tempfile::tempdir().unwrap(); let root=dir.path();
 let mut d=DeviceLibraries::open(&root.join("app")).unwrap();
 let mut ids=Vec::new();
 for i in 0..5 {ids.push(d.create(&root.join(i.to_string()),"fixture").unwrap().info().id);}
 let path=root.join("seed.png");image::RgbaImage::new(16,16).save(&path).unwrap();
 thread::sleep(Duration::from_millis(300));handles();

 for id in &ids[..4] {
    let t=d.start_import(id,ImportSource{paths:vec![path.clone()]}).unwrap();
    for _ in 0..1000{
      if let Some(report)=d.import_task(&t).unwrap().report {assert!(report.items[0].outcome.image_id().is_some());break;}
      thread::sleep(Duration::from_millis(5));
    }

    d.dismiss_import(id,&t).unwrap(); assert!(d.import_tasks().is_empty());
    thread::sleep(Duration::from_millis(150));handles();
 }

 d.switch(&ids[0]).unwrap();thread::sleep(Duration::from_millis(300));handles();

 drop(d);thread::sleep(Duration::from_millis(300));handles();
}
RS
"$out/fds"
rustc --edition 2024 -Awarnings "${args[@]}" -o "$out/tag" - <<'RS'
#[path="crates/kinshoko-core/tests/support/mod.rs"] mod support;
use kinshoko_core::tagging::*;
use kinshoko_core::{Library,DeviceLibraries};
use std::{fs,sync::Arc,time::Duration};
use std::sync::{Mutex,atomic::{AtomicUsize, Ordering::SeqCst}};
struct Providers(Mutex<DeviceLibraries>,AtomicUsize);
impl TaggingLibraries for Providers {
 type Error=kinshoko_core::DeviceLibraryError;
 fn library_ids(&self)->Result<Vec<String>,Self::Error>{Ok(self.0.lock().unwrap().libraries().iter().map(|r|r.id.clone()).collect())}
 fn writer(&self,id:&str)->Result<Arc<Library>,Self::Error>{
   self.1.fetch_add(1,SeqCst);
   let regs=self.0.lock().unwrap().libraries().to_vec();
   DeviceLibraries::library_folder(&regs,id)?;
   self.0.lock().unwrap().write(id)
 }
}
fn handles(){
 let n=fs::read_dir("/proc/self/fd").unwrap().flatten().filter_map(|e|fs::read_link(e.path()).ok()).filter(|p|p.file_name().is_some_and(|f|f.to_string_lossy().starts_with("library.sqlite"))).count();
 eprintln!("library fds={n}");
}
fn main(){
 let dir=tempfile::tempdir().unwrap();
 let p=dir.path().join("fixture");
 fs::create_dir(&p).unwrap();
 let mut spec=support::test_spec("fixture", Device::Cpu,b"abc");
 let tags=support::TAGS_CSV.repeat(5000);
 println!("bytes={}", tags.len());
 spec.tags_sha256=support::sha256(tags.as_bytes());
 fs::write(p.join("model.onnx"),b"abc").unwrap();
 fs::write(p.join("model.onnx.verified"),&spec.sha256).unwrap();
 fs::write(p.join("selected_tags.csv"),tags).unwrap();
 let config=TaggingConfig::new(dir.path().into(),vec![spec]);
 let app=dir.path().join("app");
 let mut d=DeviceLibraries::open(&app).unwrap();
 for i in 0..4 { d.create(&dir.path().join(format!("lib{i}")),&format!("lib{i}")).unwrap(); }
 drop(d);
 std::thread::sleep(Duration::from_millis(180));
 let libraries=Arc::new(Providers(Mutex::new(DeviceLibraries::open(&app).unwrap()),AtomicUsize::new(0)));
 let counts=libraries.clone();
 handles();
 let t=Tagging::start(libraries,Arc::new(InMemoryTagger::new()),config);
 for _ in 0..400 {if matches!(t.status(),TaggingStatus::Idle{..}){break;} std::thread::sleep(Duration::from_millis(50));}
 assert!(matches!(t.status(),TaggingStatus::Idle{..}),"{:?}",t.status());
 handles();eprintln!("Idle begin calls={}",counts.1.load(SeqCst));
 std::thread::sleep(Duration::from_millis(4200));
 handles();eprintln!("Idle end calls={}",counts.1.load(SeqCst));
 t.pause();
 std::thread::sleep(Duration::from_millis(200));
 assert!(matches!(t.status(),TaggingStatus::Paused));
 eprintln!("Paused begin");
 std::thread::sleep(Duration::from_millis(2100));
 eprintln!("Paused end");
 handles(); t.shutdown();drop(t);drop(counts);std::thread::sleep(Duration::from_millis(200));handles();
}
RS
strace -f -tt -e trace=openat "$out/tag" 2>&1 |
    grep -E 'library fds|Idle|Paused|selected_tags.csv|bytes=|panic|error'
)
```
