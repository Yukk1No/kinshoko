//! 导入的准备：读取、解码、哈希与暂存，按顺序提交前的每一项。
use super::*;

pub(in crate::library) fn ext(format: ImageFormat) -> &'static str {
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
    if let Err(error) = save::validate_prepared(inner, &context.destination) {
        return Prepared::failed(ImportItemError::TargetUnavailable(error));
    }
    let eagle = if eagle::is_item(path) && path.is_dir() {
        match eagle::load(inner, path) {
            Ok(item) => Some(item),
            Err(reason) => return Prepared::Done(ImportOutcome::read_failed(reason)),
        }
    } else {
        None
    };
    let original = eagle.as_ref().map_or(path, |item| item.original.as_path());
    let (bytes, _read) = match read_source(original, context.cancel.as_deref(), |error| {
        if eagle.is_some() && error.kind() == std::io::ErrorKind::NotFound {
            ImportItemError::EagleOriginalMissing
        } else {
            ImportItemError::source_read(error)
        }
    }) {
        Ok(input) => input,
        Err(reason) => return Prepared::failed(reason),
    };
    if let Some(item) = &eagle
        && item.metadata.size != bytes.len() as u64
    {
        return Prepared::failed(ImportItemError::EagleSizeMismatch);
    }
    let names = match &eagle {
        Some(item) => (item.metadata.name.clone(), item.location.clone()),
        None => {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            let location = std::path::absolute(path).unwrap_or_else(|_| path.to_owned());
            (name.into_owned(), location.to_string_lossy().into_owned())
        }
    };
    prepare(
        inner,
        bytes.into(),
        names,
        capture,
        Origin {
            eagle,
            path: Some(path),
            ..Default::default()
        },
        options,
        context,
    )
}

/// 原图从哪里来：普通文件（都为空）、Eagle 条目、参考组包或订阅。
#[derive(Default)]
pub(super) struct Origin<'a> {
    pub(super) eagle: Option<eagle::Item>,
    pub(super) package: Option<package::PackageFacts>,
    pub(super) subscription: Option<SubscriptionPage>,
    /// 合并项若要重新暂存，从哪里再取这份字节。
    pub(super) path: Option<&'a Path>,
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
    pub(super) subfolders: Arc<Subfolders>,
}

/// 合并项提交时若要重新暂存，从哪里取字节。普通文件与 Eagle 条目重读原文件，不在等待提交时占着内存；
/// 参考组包的原图在包里，逐张同步导入，直接保留这一份。
pub(super) enum MergeSource {
    File(PathBuf),
    Bytes(Vec<u8>),
}

// Budget and read the same open file, even if its name is replaced.
fn read_source(
    path: &Path,
    cancel: Option<&AtomicBool>,
    error: impl Fn(std::io::Error) -> ImportItemError,
) -> Result<(Vec<u8>, BudgetPermit), ImportItemError> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(&error)?;
    let size = file.metadata().map_err(&error)?.len();
    let permit = READ_BUDGET
        .acquire(size, cancel)
        .ok_or(ImportItemError::Cancelled)?;
    // Take uses the generic read loop without another file length probe. Read through EOF.
    let mut bytes = Vec::new();
    bytes
        .try_reserve_exact(size as usize)
        .map_err(|_| error(std::io::ErrorKind::OutOfMemory.into()))?;
    timed(
        |s| &mut s.read,
        || file.take(u64::MAX).read_to_end(&mut bytes),
    )
    .map_err(error)?;
    Ok((bytes, permit))
}

impl MergeSource {
    pub(super) fn restage(
        self,
        inner: &Inner,
        record: &Record,
    ) -> Result<Pending, ImportItemError> {
        // Owned package/subscription bytes cannot change while queued.
        let path = match self {
            Self::Bytes(bytes) => return stage(inner, &bytes, record),
            Self::File(path) => path,
        };
        let error = if record.eagle.is_some() {
            ImportItemError::Io
        } else {
            ImportItemError::source_read
        };
        let (bytes, _permit) = read_source(&path, None, error)?;
        if sha256_hex(&bytes) != record.sha {
            return Err(ImportItemError::OriginalChanged);
        }
        stage(inner, &bytes, record)
    }
}

/// 准备好、等待按顺序提交的一项。
pub(super) enum Prepared {
    /// 不用写资料库就有结果：读取失败、不支持的格式、跳过已删除的内容。
    Done(ImportOutcome),
    /// 同库已有字节相同的原图：不暂存，提交时只合并来源。轮到提交前那份原图若被永久删除，
    /// 提交时从 `source` 重新取字节暂存。
    Merge(Record, MergeSource, Derivatives),
    /// 已暂存：提交时写 pending、发布原文件并提交。
    Staged(Record, Pending, Derivatives),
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
    pub(super) fn failed(reason: ImportItemError) -> Self {
        Self::Done(ImportOutcome::read_failed(reason))
    }

    /// 不再提交（任务取消）：撤回暂存文件。还没有 pending 记录，不需要别的善后。
    pub(super) fn discard(self, inner: &Inner) {
        if let Prepared::Staged(_, pending, _) = self {
            pending.discard(inner);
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

/// 完整解码（同时生成占位图）→ 哈希 → 同库暂存校验。pending、发布与提交留给 [`complete`]。
pub(super) fn prepare(
    inner: &Inner,
    input: std::borrow::Cow<'_, [u8]>,
    (original_name, location): (String, String),
    capture: bool,
    origin: Origin<'_>,
    options: ImportOptions,
    context: &ImportContext,
) -> Prepared {
    let bytes = input.as_ref();
    if bytes.is_empty() {
        return Prepared::Done(ImportOutcome::EmptyFile);
    }
    let probed = match timed(|s| &mut s.decode, || inspect(bytes)) {
        Ok(Some(p)) => p,
        Ok(None) => return Prepared::Done(ImportOutcome::Unsupported),
        Err(reason) => return Prepared::failed(ImportItemError::Undecodable(reason.to_string())),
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
        return Prepared::failed(ImportItemError::Cancelled);
    }
    let Some(decode) = budget::reserve_decode(&probed, context.cancel.as_deref()) else {
        // 任务已取消：这一项不会提交，不再解码。
        return Prepared::failed(ImportItemError::Cancelled);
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
        Err(reason) => return Prepared::failed(ImportItemError::Undecodable(reason.to_string())),
    };
    drop(decode);
    drop(lane);
    let sha = timed(|s| &mut s.hash, || sha256_hex(bytes));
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
        return Prepared::failed(ImportItemError::PackageShaMismatch);
    }
    let format = ext(probed.format);
    let rel_path = format!("{ORIGINALS_DIR}/{}/{sha}.{format}", &sha[..2]);
    let subfolder = match (&origin.eagle, origin.path) {
        (None, Some(path)) => context.subfolders.of(path),
        _ => Vec::new(),
    };
    let record = Record {
        id: uuid::Uuid::now_v7().simple().to_string(),
        sha,
        size: bytes.len() as i64,
        format,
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
        subfolder,
        subfolders: context.subfolders.clone(),
    };

    // 在暂存前快速跳过；事务提交时再次核对，覆盖导入与永久删除并发的情况。
    let force_stage = record.eagle.is_some()
        && record.options.eagle_deleted_content == EagleDeletedContentChoice::AllowThisImport;
    let stored = if record.respects_deletion() {
        match content_state(&inner.readers.get(), &record.sha) {
            Ok(ContentState::Deleted) => return Prepared::Done(ImportOutcome::SkippedDeleted),
            Ok(ContentState::Stored) => true,
            Ok(ContentState::Missing) => false,
            Err(e) => return Prepared::failed(ImportItemError::DeletionMemoryUnreadable(e)),
        }
    } else {
        !force_stage && already_stored(inner, &record.sha)
    };

    if stored && !force_stage {
        let source = match origin.path {
            Some(path) => {
                let original = record.eagle.as_ref().map_or(path, |item| &item.original);
                MergeSource::File(original.to_owned())
            }
            None => MergeSource::Bytes(input.into_owned()),
        };
        return Prepared::Merge(record, source, derivatives);
    }

    match timed(|s| &mut s.stage, || stage(inner, bytes, &record)) {
        Ok(pending) => Prepared::Staged(record, pending, derivatives),
        Err(reason) => Prepared::failed(reason),
    }
}

/// 按顺序提交准备好的一项，再保存占位图与网格缩略图。提交前再次核对保存目标。
pub(super) fn complete(inner: &Inner, prepared: Prepared) -> (ImportOutcome, bool) {
    complete_batch(inner, vec![prepared])
        .pop()
        .expect("one import result")
}
