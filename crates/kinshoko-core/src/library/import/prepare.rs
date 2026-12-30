//! 导入的准备：读取、解码、哈希与暂存，按顺序提交前的每一项。
use super::*;

pub(super) fn ext(format: ImageFormat) -> &'static str {
    match format {
        ImageFormat::Jpeg => "jpg",
        ImageFormat::Png => "png",
        ImageFormat::Gif => "gif",
        _ => "webp",
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[cfg(test)]
pub(super) fn prepare_file(
    inner: &Inner,
    path: &Path,
    options: ImportOptions,
    context: &ImportContext,
) -> Prepared {
    prepare_input(inner, path, options, context, false)
}

/// 准备一个文件：读取、识别并完整解码、哈希、同库暂存，并用同一次解码生成占位图。只做文件 I/O 与计算，
/// 不写资料库，可以在工作线程上并行；提交由 [`complete`] 按顺序完成。
pub(super) fn prepare_input(
    inner: &Inner,
    path: &Path,
    options: ImportOptions,
    context: &ImportContext,
    capture: bool,
) -> Prepared {
    let failed =
        |reason: ImportItemError| Prepared::Done(ImportOutcome::read_failed(reason), false);
    if let Err(error) = save::validate_prepared(inner, &context.destination) {
        return failed(ImportItemError::TargetUnavailable(error));
    }
    let eagle = if eagle::is_item(path) {
        match eagle::load(inner, path) {
            Ok(item) => Some(item),
            Err(reason) => return Prepared::Done(ImportOutcome::read_failed(reason), false),
        }
    } else {
        None
    };
    let original = eagle.as_ref().map_or(path, |item| item.original.as_path());
    let read_failed = |error: std::io::Error| {
        let reason = if eagle.is_some() && error.kind() == std::io::ErrorKind::NotFound {
            ImportItemError::EagleOriginalMissing
        } else {
            ImportItemError::source_read(error)
        };
        failed(reason)
    };
    let source = MergeSource::File {
        path: original.to_path_buf(),
        eagle: eagle.is_some(),
    };
    // 读进来的字节一直留到这一项准备完，先按文件大小占用读取预算。
    let size = match std::fs::metadata(original) {
        Ok(meta) => meta.len(),
        Err(e) => return read_failed(e),
    };
    let Some(_read) = READ_BUDGET.acquire(size, context.cancel.as_deref()) else {
        return failed(ImportItemError::Cancelled);
    };
    let bytes = match timed(|s| &mut s.read, || std::fs::read(original)) {
        Ok(b) => b,
        Err(e) => return read_failed(e),
    };
    if let Some(item) = &eagle
        && item.metadata.size != bytes.len() as u64
    {
        return failed(ImportItemError::EagleSizeMismatch);
    }
    let original_name = eagle
        .as_ref()
        .map(|item| item.metadata.name.clone())
        .unwrap_or_else(|| {
            path.file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default()
        });
    let location = match &eagle {
        Some(item) => item.location.clone(),
        None => std::path::absolute(path)
            .unwrap_or_else(|_| path.to_path_buf())
            .to_string_lossy()
            .into_owned(),
    };
    prepare(
        inner,
        &bytes,
        (original_name, location),
        capture,
        Origin {
            eagle,
            package: None,
            subscription: None,
            source,
        },
        options,
        context,
    )
}

/// 原图从哪里来：普通文件（都为空）、Eagle 条目、参考组包或订阅。
pub(super) struct Origin {
    pub(super) eagle: Option<eagle::Item>,
    pub(super) package: Option<package::PackageFacts>,
    pub(super) subscription: Option<SubscriptionPage>,
    /// 合并项若要重新暂存，从哪里再取这份字节。
    pub(super) source: MergeSource,
}

/// Fixed destination and task-local journal are carried together through ingestion.
pub(super) struct ImportContext {
    pub(super) destination: SaveDestination,
    pub(super) task_created_images: Arc<Mutex<HashSet<String>>>,
    pub(super) decoding: Mutex<()>,
    /// 任务的取消标记；等解码预算时据此放弃（参考组包导入逐张同步进行，没有）。
    pub(super) cancel: Option<Arc<AtomicBool>>,
    /// 截图收藏（#149）：在提交事务里一起登记每项的放置。
    pub(super) placement: Option<Arc<CollectPlacement>>,
}

/// 合并项提交时若要重新暂存，从哪里取字节。普通文件与 Eagle 条目重读原文件，不在等待提交时占着内存；
/// 参考组包的原图在包里，逐张同步导入，直接保留这一份。
pub(super) enum MergeSource {
    File { path: PathBuf, eagle: bool },
    Bytes(Vec<u8>),
}

impl MergeSource {
    /// 重新取字节，并核对仍是准备时那份内容。重读原文件时与准备线程一样先占用读取预算，
    /// 调用方持有返回的占用直到暂存完。
    pub(super) fn bytes(
        self,
        sha: &str,
    ) -> Result<(Vec<u8>, Option<BudgetPermit>), ImportItemError> {
        let (bytes, permit) = match self {
            MergeSource::Bytes(bytes) => (bytes, None),
            MergeSource::File { path, eagle } => {
                let read_error = |error| {
                    if eagle {
                        ImportItemError::Io(error)
                    } else {
                        ImportItemError::source_read(error)
                    }
                };
                let size = std::fs::metadata(&path).map_err(read_error)?.len();
                let permit = READ_BUDGET.acquire(size, None);
                (std::fs::read(path).map_err(read_error)?, permit)
            }
        };
        if sha256_hex(&bytes) != sha {
            return Err(ImportItemError::OriginalChanged);
        }
        Ok((bytes, permit))
    }
}

/// 准备好、等待按顺序提交的一项。
pub(super) enum Prepared {
    /// 不用写资料库就有结果：读取失败、不支持的格式、跳过已删除的内容。
    Done(ImportOutcome, bool),
    /// 同库已有字节相同的原图：不暂存，提交时只合并来源。轮到提交前那份原图若被永久删除，
    /// 提交时从 `source` 重新取字节暂存。
    Merge {
        record: Record,
        source: MergeSource,
        derivatives: Derivatives,
    },
    /// 已暂存：提交时写 pending、发布原文件并提交。
    Staged {
        record: Record,
        pending: Pending,
        derivatives: Derivatives,
    },
}

/// 导入时与校验像素同一次解码生成的派生图，进库后再保存进缓存。生成失败的那一份为空，
/// 浏览时按需重建（占位图由打开资料库时的后台补齐，网格缩略图由 `thumb` 协议现场生成）。
pub(super) struct Derivatives {
    pub(super) palette: Option<ImportedPalette>,
    pub(super) placeholder: Option<SdrDerivative>,
    /// 网格缩略图与它的档位（#123）。
    pub(super) grid: Option<(u32, SdrDerivative)>,
}

// Only prepare can bind a frame to the hash of the bytes that produced it.
pub(crate) struct ImportedPalette(
    crate::palette_cache::PaletteKey,
    crate::library::ImagePalette,
);

impl ImportedPalette {
    pub(crate) fn into_parts(
        self,
    ) -> (
        crate::palette_cache::PaletteKey,
        crate::library::ImagePalette,
    ) {
        (self.0, self.1)
    }
}

impl Prepared {
    /// 不再提交（任务取消）：撤回暂存文件。还没有 pending 记录，不需要别的善后。
    pub(super) fn discard(self, inner: &Inner) {
        if let Prepared::Staged { mut pending, .. } = self {
            pending.staging_file.take();
            let _ = std::fs::remove_file(inner.root.join(&pending.staging_path));
        }
    }
}

/// 已按顺序提交了几项；准备线程据此不跑到提交前面太远。
#[derive(Default)]
pub(super) struct CommitGate {
    committed: Mutex<usize>,
    advanced: std::sync::Condvar,
}

impl CommitGate {
    pub(super) fn advance(&self, committed: usize) {
        *self.committed.lock().unwrap_or_else(|e| e.into_inner()) = committed;
        self.advanced.notify_all();
    }

    /// 等到第 `index` 项落在提交窗口内；任务取消时返回 `false`。
    pub(super) fn wait_for(&self, index: usize, window: usize, cancel: &AtomicBool) -> bool {
        let mut committed = self.committed.lock().unwrap_or_else(|e| e.into_inner());
        while index >= *committed + window {
            if cancel.load(Ordering::SeqCst) {
                return false;
            }
            // 取消不经过这把锁，定时醒来看一眼。
            committed = self
                .advanced
                .wait_timeout(committed, Duration::from_millis(50))
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
        true
    }
}

/// 同时读进内存、还在准备中的原文件字节上限（全进程）。读文件前先占用，准备完这一项才放开：
/// 几个准备线程不会同时攥着多份很大的原文件；超过上限的一份单独读（与串行时相同）。
pub(super) const READ_BUDGET_BYTES: u64 = 512 * 1024 * 1024;

pub(super) static READ_BUDGET: MemoryBudget = MemoryBudget::new(READ_BUDGET_BYTES);

/// 同时准备的线程数：留一个核给提交与界面，最多 8 个；文件很少时不多开。
pub(super) fn prepare_workers(files: usize, cores: usize) -> (usize, usize) {
    let decoders = cores.saturating_sub(1).clamp(1, 8).min(files.max(1));
    // A worker syncing an original has released its decoder. Other workers can
    // prepare and flush the next originals while keeping the same CPU limit.
    let workers = if files > IMMEDIATE_ITEMS {
        (decoders + 4).min(8).min(files)
    } else {
        decoders
    };
    (decoders, workers)
}

/// How far preparation may run ahead of the commit: two full batches. While one batch commits,
/// the next is staged instead of waiting for it, and a commit can take a full batch at once.
pub(super) const COMMIT_WINDOW: usize = 2 * BATCH_ITEMS;

/// 让一份原图字节走完写入顺序（参考组包导入用），进库后保存占位图（#110）。
/// 占位图是可重建缓存：生成失败不影响导入结果，打开资料库时的后台补齐会再试。
pub(super) fn ingest(
    inner: &Inner,
    bytes: &[u8],
    original_name: String,
    location: String,
    origin: Origin,
    options: ImportOptions,
    context: ImportContext,
) -> (ImportOutcome, bool) {
    if let Err(error) = save::validate_prepared(inner, &context.destination) {
        return (
            ImportOutcome::read_failed(ImportItemError::TargetUnavailable(error)),
            false,
        );
    }
    let prepared = prepare(
        inner,
        bytes,
        (original_name, location),
        false,
        origin,
        options,
        &context,
    );
    complete(inner, prepared)
}

/// 完整解码（同时生成占位图）→ 哈希 → 同库暂存校验。pending、发布与提交留给 [`complete`]。
pub(super) fn prepare(
    inner: &Inner,
    bytes: &[u8],
    (original_name, location): (String, String),
    capture: bool,
    origin: Origin,
    options: ImportOptions,
    context: &ImportContext,
) -> Prepared {
    let failed =
        |reason: ImportItemError| Prepared::Done(ImportOutcome::read_failed(reason), false);
    if bytes.is_empty() {
        return Prepared::Done(ImportOutcome::EmptyFile, false);
    }
    let probed = match timed(|s| &mut s.decode, || inspect(bytes)) {
        Ok(Some(p)) => p,
        Ok(None) => return Prepared::Done(ImportOutcome::Unsupported, false),
        Err(reason) => return failed(ImportItemError::Undecodable(reason.to_string())),
    };
    // 文件头有效不代表像素可读：发布前完整解码一遍，坏的作为可重试的读取失败。
    // 同一次解码顺带生成占位图（#120）与图片墙要用的网格缩略图（#123）：提交后不再重读原文件解码，
    // 浏览时也不必在滚动中现场生成。
    let placeholder_width = thumbnail::placeholder_width(probed.width, probed.height);
    let grid_px = thumbnail::grid_tier();
    let lane = context.decoding.lock().unwrap_or_else(|e| e.into_inner());
    if context
        .cancel
        .as_ref()
        .is_some_and(|c| c.load(Ordering::SeqCst))
    {
        return failed(ImportItemError::Cancelled);
    }
    let Some(decode) = budget::reserve_decode(&probed, context.cancel.as_deref()) else {
        // 任务已取消：这一项不会提交，不再解码。
        return failed(ImportItemError::Cancelled);
    };
    let mut sample = None;
    let mut derivatives = match timed(
        |s| &mut s.decode,
        || {
            render_with_sample(
                &decode,
                bytes,
                &probed,
                &[placeholder_width, grid_px],
                DEFAULT_DOWNSCALE,
                capture.then_some((super::super::palette::SAMPLE, &mut sample)),
            )
        },
    ) {
        Ok(rendered) => {
            let mut rendered = rendered.into_iter().map(Result::ok);
            let placeholder = rendered.next().flatten();
            let grid = rendered.next().flatten().map(|grid| (grid_px, grid));
            Derivatives {
                placeholder,
                grid,
                palette: None,
            }
        }
        Err(reason) => return failed(ImportItemError::Undecodable(reason.to_string())),
    };
    drop(decode);
    let sha = timed(|s| &mut s.hash, || sha256_hex(bytes));
    drop(lane);
    if let Some(sample) = sample
        && let Some(key) = crate::palette_cache::PaletteKey::from_sha256(&sha)
    {
        derivatives.palette = std::panic::catch_unwind(|| {
            ImportedPalette(key, super::super::palette::from_sample(&sample))
        })
        .ok();
    }
    if let Some(facts) = &origin.package
        && facts.snapshot.sha256 != sha
    {
        return failed(ImportItemError::PackageShaMismatch);
    }
    let rel_path = format!("{ORIGINALS_DIR}/{}/{sha}.{}", &sha[..2], ext(probed.format));
    let record = Record {
        id: uuid::Uuid::now_v7().simple().to_string(),
        sha,
        size: bytes.len() as i64,
        format: ext(probed.format),
        rel_path,
        width: probed.width,
        height: probed.height,
        orientation: probed.orientation.to_exif(),
        colour: probed.description,
        original_name,
        location,
        eagle: origin.eagle,
        package: origin.package,
        subscription: origin.subscription,
        options,
        destination: context.destination.clone(),
        task_created_images: context.task_created_images.clone(),
        cancel: context.cancel.clone(),
        placement: context.placement.clone(),
    };

    // 在暂存前快速跳过；事务提交时再次核对，覆盖导入与永久删除并发的情况。
    if record.respects_deletion() {
        match skip_deleted(&inner.readers.get(), &record.sha) {
            Ok(true) => return Prepared::Done(ImportOutcome::SkippedDeleted, false),
            Ok(false) => {}
            Err(e) => return failed(ImportItemError::DeletionMemoryUnreadable(e)),
        }
    }

    // 同库已有相同散列的记录：先保留取源方式，提交前核对原文件，缺失时重新暂存。
    if already_stored(inner, &record.sha)
        && !(record.eagle.is_some()
            && record.options.eagle_deleted_content == EagleDeletedContentChoice::AllowThisImport)
    {
        return Prepared::Merge {
            record,
            source: origin.source,
            derivatives,
        };
    }

    match timed(|s| &mut s.stage, || stage(inner, bytes, &record)) {
        Ok(pending) => Prepared::Staged {
            record,
            pending,
            derivatives,
        },
        Err(reason) => failed(reason),
    }
}

/// 按顺序提交准备好的一项，再保存占位图与网格缩略图。提交前再次核对保存目标。
pub(super) fn complete(inner: &Inner, prepared: Prepared) -> (ImportOutcome, bool) {
    complete_batch(inner, vec![prepared])
        .pop()
        .expect("one import result")
}
