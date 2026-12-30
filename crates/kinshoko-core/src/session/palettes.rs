//! 按颜色找图要用的色卡：读这一批原图已经算好的，在后台分批补齐缺少的（v1.3.1）。
//!
//! 色卡只存在本设备的可重建缓存（[`crate::palette_cache`]）里，按原图内容对应，不写资料库。给出
//! 和写入都经可见性许可：锁外准备（读缓存、读原图、取色），进门复核，门内按此刻的工作区快照重新
//! 核对每个来源（登记、内容、全部来源的分级），没通过的既不出现在结果里，也不计数。
//!
//! 缓存连接的锁在会话的取锁顺序之前：先取它再进门，拿着会话的锁时不能取它。

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use super::{Grant, Hold, VisibilityPermit, WorkspaceLensError, WorkspaceSession, lock};
use crate::data_dirs::DataDirs;
use crate::device::RegistrationVersion;
use crate::error_projection::Failure;
use crate::library::{Error, ImagePalette, VerifiedSource};
use crate::palette_cache::{
    CacheError, PaletteCache, PaletteKey, PaletteState, PrepareError, PreparedPalette,
};
use crate::palette_table::PaletteTable;
use crate::safe_mode::LensStale;
use crate::tag_catalog::CatalogError;
use crate::workspace::{VisibleOriginal, WorkspaceSourceTarget};

/// 后台每批补这么多张：一批写一次缓存，停下时至多丢掉这一批里已经算好的。
pub const PALETTE_FILL_BATCH: usize = 16;

/// 缓存正忙、或快照与登记的内容正在变时，连同第一次一共试几次。
pub(super) const ATTEMPTS: u32 = 3;

/// 一张可见原图的色卡。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaletteReadiness {
    Ready(ImagePalette),
    /// 没算过、缓存里的那条损坏，或这个位置登记的原图已经不是请求的那份内容。
    Pending,
}

/// 可见原图的色卡，只供这一次视图使用：安全模式、来源或可见集合变了就要重新读。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteView {
    /// 请求里的下标与色卡，顺序同请求。此刻看不到的来源（没登记、断开、已永久删除或被安全模式封印）
    /// 不在这里，也不说明是哪一种。
    pub entries: Vec<(usize, PaletteReadiness)>,
    pub ready: usize,
    pub pending: usize,
}

/// 后台补色的进度，按不同的原图内容计：多个来源是同一份内容时只算一次。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct PaletteFillProgress {
    pub filled: usize,
    pub failed: usize,
    pub remaining: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaletteFillEnd {
    /// 每一张都处理过了；没算出来的在 [`PaletteFillReport::failures`]。
    Completed,
    /// 同样的一批正在补，这次没有另起一份。
    AlreadyRunning,
    /// 调用方取消，或被之后的另一批取代。
    Cancelled,
    /// 其间安全模式有过提交；报告不带任何计数与失败。
    VisibilityChanged,
    /// 其间资料库取消登记、换了位置，或切换过。
    LibrariesChanged,
}

/// 没算出来的一张；它仍是 [`PaletteReadiness::Pending`]，下次补色会再试。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteFailure {
    pub source: WorkspaceSourceTarget,
    pub reason: Failure,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PaletteFillReport {
    pub end: PaletteFillEnd,
    /// 新写进缓存的色卡数。
    pub filled: usize,
    pub failures: Vec<PaletteFailure>,
}

/// 色卡读不了或补不下去。单张原图的失败不在这里，见 [`PaletteFailure`]。
#[derive(Debug)]
pub enum PaletteAccessError {
    Workspace(WorkspaceLensError),
    Cache(CacheError),
}

impl From<WorkspaceLensError> for PaletteAccessError {
    fn from(error: WorkspaceLensError) -> Self {
        Self::Workspace(error)
    }
}

impl From<LensStale> for PaletteAccessError {
    fn from(stale: LensStale) -> Self {
        Self::Workspace(stale.into())
    }
}

impl From<CacheError> for PaletteAccessError {
    fn from(error: CacheError) -> Self {
        Self::Cache(error)
    }
}

impl fmt::Display for PaletteAccessError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Workspace(error) => error.fmt(f),
            Self::Cache(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for PaletteAccessError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Workspace(error) => Some(error),
            Self::Cache(error) => Some(error),
        }
    }
}

/// 会话里与色卡有关的状态：随会话创建和放下。
#[derive(Default)]
pub(super) struct Palettes {
    /// 第一次用到时打开；读写失败后关掉，下次重新打开。
    cache: Mutex<Option<PaletteCache>>,
    /// 从缓存读到过、或写进过缓存的，供成批扫描；与工作区共用。
    pub(super) table: Arc<PaletteTable>,
    slot: Mutex<Slot>,
    /// 正在补的一批让出了位置。
    freed: Condvar,
}

/// 后台补色的位置：整个会话同时只补一批。
#[derive(Default)]
struct Slot {
    running: Option<Running>,
    /// 最近一次来排队的号。等着的一批发现有更新的号就不再等。
    latest: u64,
}

struct Running {
    grant: Grant,
    registry: RegistrationVersion,
    sources: Arc<[WorkspaceSourceTarget]>,
    cancel: Arc<AtomicBool>,
}

impl Running {
    /// 再补一遍 `sources` 不会比它做得更多。
    fn covers(&self, grant: &Grant, sources: &[WorkspaceSourceTarget]) -> bool {
        self.grant == *grant
            && !self.cancel.load(Ordering::SeqCst)
            && self.sources.as_ref() == sources
            && self.registry.same_locations()
    }
}

/// 占着补色的位置，放下即让出。
struct Occupied<'a>(&'a Palettes);

impl Drop for Occupied<'_> {
    fn drop(&mut self) {
        lock(&self.0.slot).running = None;
        self.0.freed.notify_all();
    }
}

impl Palettes {
    /// 占下补色的位置。同样的一批正在补时不占；正在补别的一批时让它停下，等它让出位置。
    fn occupy(&self, next: Running) -> Result<Occupied<'_>, PaletteFillEnd> {
        let mut slot = lock(&self.slot);
        if next.cancel.load(Ordering::SeqCst) {
            return Err(PaletteFillEnd::Cancelled);
        }
        if let Some(running) = &slot.running
            && running.covers(&next.grant, &next.sources)
        {
            return Err(PaletteFillEnd::AlreadyRunning);
        }
        slot.latest += 1;
        let ticket = slot.latest;
        while let Some(running) = &slot.running {
            running.cancel.store(true, Ordering::SeqCst);
            // 定时醒来看自己有没有被取消。
            slot = self
                .freed
                .wait_timeout(slot, Duration::from_millis(20))
                .unwrap_or_else(|e| e.into_inner())
                .0;
            if slot.latest != ticket || next.cancel.load(Ordering::SeqCst) {
                return Err(PaletteFillEnd::Cancelled);
            }
        }
        slot.running = Some(next);
        Ok(Occupied(self))
    }
}

/// 补色为什么停下。
enum Halt {
    End(PaletteFillEnd),
    Fail(PaletteAccessError),
}

impl From<WorkspaceLensError> for Halt {
    fn from(error: WorkspaceLensError) -> Self {
        match error {
            WorkspaceLensError::LensStale(_) => Self::End(PaletteFillEnd::VisibilityChanged),
            error => Self::Fail(error.into()),
        }
    }
}

impl From<CacheError> for Halt {
    fn from(error: CacheError) -> Self {
        Self::Fail(error.into())
    }
}

/// 一份缺色卡的原图内容，和它的全部可见来源。
struct Missing {
    key: PaletteKey,
    sources: Vec<WorkspaceSourceTarget>,
}

/// 一份内容在锁外处理的结果，进门复核之后才写入或上报。
struct Processed {
    missing: Missing,
    outcome: Outcome,
}

enum Outcome {
    Ready(PreparedPalette),
    Failed(PaletteFailure),
    Hidden,
}

// At most one batch in flight. Workers borrow distinct output slots, so completion
// order cannot affect publication. The coordinator also works, even if spawn fails.
fn ordered_batch<T: Send, R: Send, E: Send>(
    items: Vec<T>,
    workers: usize,
    process: impl Fn(T) -> Result<R, E> + Sync,
) -> Result<Vec<R>, E> {
    if workers <= 1 || items.len() <= 1 {
        return items.into_iter().map(process).collect();
    }
    let mut results: Vec<_> = items.iter().map(|_| None).collect();
    let size = items.len();
    let queue = Mutex::new(items.into_iter().zip(&mut results));
    let work = || loop {
        let Some((item, slot)) = lock(&queue).next() else {
            return Ok::<_, E>(());
        };
        *slot = Some(process(item)?);
    };
    std::thread::scope(|scope| {
        let handles: Vec<_> = (1..workers.min(size))
            .filter_map(|_| std::thread::Builder::new().spawn_scoped(scope, work).ok())
            .collect();
        work()?;
        for handle in handles {
            handle
                .join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic))?;
        }
        Ok::<_, E>(())
    })?;
    Ok(results.into_iter().map(Option::unwrap).collect())
}

/// 正在补的一批。
struct Fill<'a> {
    session: &'a WorkspaceSession,
    grant: Grant,
    registry: RegistrationVersion,
    cancel: &'a AtomicBool,
}

impl Fill<'_> {
    fn check(&self) -> Result<(), Halt> {
        let end = if !self.session.is_grant_current(&self.grant) {
            PaletteFillEnd::VisibilityChanged
        } else if self.cancel.load(Ordering::SeqCst) {
            PaletteFillEnd::Cancelled
        } else if !self.registry.same_locations() {
            PaletteFillEnd::LibrariesChanged
        } else {
            return Ok(());
        };
        Err(Halt::End(end))
    }

    fn run(
        &self,
        sources: &[WorkspaceSourceTarget],
        report: &mut PaletteFillReport,
        mut progress: impl FnMut(PaletteFillProgress),
    ) -> Result<(), Halt> {
        self.check()?;
        let missing = self.missing(sources)?;
        let workers = std::thread::available_parallelism()
            .map_or(1, |n| n.get().saturating_sub(1).clamp(1, 3));
        let mut missing = missing.into_iter();
        loop {
            self.check()?;
            progress(PaletteFillProgress {
                filled: report.filled,
                failed: report.failures.len(),
                remaining: missing.len(),
            });
            if missing.len() == 0 {
                return self.check();
            }
            let items = missing.by_ref().take(PALETTE_FILL_BATCH).collect();
            let batch = ordered_batch(items, workers, |missing| {
                self.process(&missing)
                    .map(|outcome| Processed { missing, outcome })
            })?;
            self.publish(batch, report)?;
        }
    }

    /// 按此刻登记的内容找出缺色卡的原图，每份内容一条，顺序同它第一次出现。
    fn missing(&self, sources: &[WorkspaceSourceTarget]) -> Result<Vec<Missing>, Halt> {
        let originals = self.session.palette_originals(self.grant.on(), sources)?;
        let mut found: Vec<Missing> = Vec::new();
        let mut index = HashMap::new();
        for (source, original) in sources.iter().zip(originals) {
            let Some(key) = original.and_then(|original| original.key) else {
                continue;
            };
            let at = *index.entry(key).or_insert_with(|| {
                found.push(Missing {
                    key,
                    sources: Vec::new(),
                });
                found.len() - 1
            });
            found[at].sources.push(source.clone());
        }
        let keys: Vec<_> = found.iter().map(|missing| missing.key).collect();
        let states = self.session.learn_palettes(&keys)?;
        Ok(found
            .into_iter()
            .zip(states)
            .filter_map(|(missing, state)| ready(&state).is_none().then_some(missing))
            .collect())
    }

    /// 读原图并取色，在一切锁与许可之外。一个来源读不出时换同一份内容的下一个来源；都不行时
    /// 报第一个来源的失败。
    fn process(&self, missing: &Missing) -> Result<Outcome, Halt> {
        let mut failure = None;
        for source in &missing.sources {
            self.check()?;
            let reason = match self.original(source) {
                Ok(original) => {
                    self.check()?;
                    match extract(missing.key, &original) {
                        Ok(card) => return Ok(Outcome::Ready(card)),
                        Err(error) => Failure::project(error),
                    }
                }
                Err(WorkspaceLensError::LensStale(_)) => {
                    return Err(Halt::End(PaletteFillEnd::VisibilityChanged));
                }
                // 已删除或刚被封印：不留下痕迹。
                Err(WorkspaceLensError::Catalog(CatalogError::Library(Error::UnknownImage))) => {
                    continue;
                }
                Err(error) => Failure::project(error),
            };
            failure.get_or_insert_with(|| PaletteFailure {
                source: source.clone(),
                reason,
            });
        }
        Ok(failure.map_or(Outcome::Hidden, Outcome::Failed))
    }

    fn original(
        &self,
        source: &WorkspaceSourceTarget,
    ) -> Result<VerifiedSource, WorkspaceLensError> {
        let mut attempt = 1;
        loop {
            let read = self
                .session
                .read_image(&source.library_id, &source.image_id, |access| {
                    Ok(access.original().map_err(CatalogError::from)?)
                });
            match read {
                Err(WorkspaceLensError::CursorExpired) if attempt < ATTEMPTS => attempt += 1,
                read => return read,
            }
        }
    }

    /// 写入一批。缓存正忙、或快照正在变时出门再试几次。
    fn publish(&self, batch: Vec<Processed>, report: &mut PaletteFillReport) -> Result<(), Halt> {
        let mut attempt = 1;
        let kept = loop {
            match self.write(&batch) {
                Err(Halt::Fail(_)) if attempt < ATTEMPTS => attempt += 1,
                result => break result?,
            }
        };
        for (processed, kept) in batch.into_iter().zip(kept) {
            match processed.outcome {
                Outcome::Ready(_) if kept => report.filled += 1,
                Outcome::Failed(failure) if kept => report.failures.push(failure),
                _ => {}
            }
        }
        Ok(())
    }

    /// 进门复核授权、登记与每份内容的来源，仍可见的才写。返回每一条有没有留下。
    fn write(&self, batch: &[Processed]) -> Result<Vec<bool>, Halt> {
        self.session.with_palette_cache(|cache| {
            let _permit = VisibilityPermit::enter_unless_cancelled(self.session, self.cancel)
                .ok_or(Halt::End(PaletteFillEnd::Cancelled))?;
            self.check()?;
            let sources: Vec<_> = batch
                .iter()
                .flat_map(|processed| processed.missing.sources.iter().cloned())
                .collect();
            let visible = self.session.palette_originals(self.grant.on(), &sources)?;
            let mut visible = visible.as_slice();
            let mut cards = Vec::new();
            let mut kept = Vec::with_capacity(batch.len());
            for Processed { missing, outcome } in batch {
                // 先取完这一条的全部来源，下一条才对得上。
                let (current, rest) = visible.split_at(missing.sources.len());
                visible = rest;
                let mut current = missing.sources.iter().zip(current).filter(|(_, original)| {
                    original.as_ref().and_then(|o| o.key) == Some(missing.key)
                });
                kept.push(match outcome {
                    Outcome::Ready(card) => {
                        let keep = current.next().is_some();
                        if keep {
                            cards.push(card.clone());
                        }
                        keep
                    }
                    Outcome::Failed(failure) => {
                        current.any(|(source, _)| *source == failure.source)
                    }
                    Outcome::Hidden => false,
                });
            }
            // 一批在一个事务里写完，取消不会留下半批。
            self.check()?;
            cache.write(&cards, || false)?;
            let written: Vec<_> = cards.iter().filter_map(PreparedPalette::card).collect();
            let table = &self.session.palettes.table;
            table.learn(written.iter().map(|(key, card)| (*key, Some(card))));
            Ok(kept)
        })
    }
}

fn ready(state: &PaletteState) -> Option<&ImagePalette> {
    match state {
        PaletteState::Ready(card) => Some(card),
        PaletteState::Pending | PaletteState::Invalid => None,
    }
}

/// 解码器崩溃也只算这一张的失败。
// 不上界面：失败的说明只进日志，界面按错误代码显示
fn extract(key: PaletteKey, original: &VerifiedSource) -> Result<PreparedPalette, Error> {
    match std::panic::catch_unwind(|| PreparedPalette::verified(key, original)) {
        Ok(Ok(card)) => Ok(card),
        Ok(Err(PrepareError::IdentityMismatch)) => Err(Error::SourceChanged),
        Ok(Err(PrepareError::Extract(error))) => Err(Error::Undecodable(error.to_string())),
        Err(_) => Err(Error::Undecodable("取色时解码器崩溃".into())),
    }
}

/// Committed originals from one import. Dropping the receiver leaves normal fill available.
pub struct ImportPalettes {
    grant: Grant,
    registry: RegistrationVersion,
    table: Arc<PaletteTable>,
    batches: std::sync::mpsc::Receiver<crate::library::PaletteBatch>,
}

impl WorkspaceSession {
    /// Start a device import with definition publication and a bounded palette queue.
    pub fn start_import_with_palettes(
        &self,
        destination: crate::library::SaveDestination,
        source: crate::library::ImportSource,
        options: crate::library::ImportOptions,
    ) -> Result<(String, ImportPalettes), crate::DeviceLibraryError> {
        let grant = self.grant();
        let (tx, batches) = std::sync::mpsc::sync_channel(2);
        self.with_libraries(|device| {
            let registry = device.registration_version();
            let id = device.start_publishing_import(destination, source, options, Some(tx))?;
            Ok((
                id,
                ImportPalettes {
                    grant,
                    registry,
                    table: self.palettes.table.clone(),
                    batches,
                },
            ))
        })
    }

    /// Drain on the import owner thread, outside all locks. Cache failures never fail import.
    pub fn cache_import_palettes(&self, pending: ImportPalettes) {
        if !Arc::ptr_eq(&pending.table, &self.palettes.table) {
            return;
        }
        for (cancel, cards) in pending.batches {
            let fill = Fill {
                session: self,
                grant: pending.grant,
                registry: pending.registry.clone(),
                cancel: &cancel,
            };
            let mut cards = cards.into_iter();
            while cards.len() > 0 {
                if fill.check().is_err() {
                    return;
                }
                let batch: Vec<_> = cards
                    .by_ref()
                    .take(PALETTE_FILL_BATCH)
                    .map(|(source, frame)| {
                        let (key, card) = PreparedPalette::imported(frame);
                        Processed {
                            missing: Missing {
                                key,
                                sources: vec![source],
                            },
                            outcome: Outcome::Ready(card),
                        }
                    })
                    .collect();
                if fill.write(&batch).is_err() {
                    return;
                }
            }
        }
    }

    /// 一次读出这些来源的色卡与就绪进度，不解码、不写任何东西。`safe` 是界面的安全模式开关，
    /// 与设置不一致、或读的途中有过提交时得到 [`WorkspaceLensError::LensStale`]。
    ///
    /// 结果只反映这一刻。之后色卡补齐了，由调用方决定何时重读，这里不通知、不改变任何排序。
    pub fn read_palettes(
        &self,
        safe: bool,
        sources: &[WorkspaceSourceTarget],
    ) -> Result<PaletteView, PaletteAccessError> {
        VisibilityPermit::commit_with(
            self,
            self.grant_expecting(safe)?,
            || {
                let keys: HashSet<_> = self
                    .palette_originals(safe, sources)?
                    .into_iter()
                    .flatten()
                    .filter(|original| original.as_requested)
                    .filter_map(|original| original.key)
                    .collect();
                let keys: Vec<_> = keys.into_iter().collect();
                Ok(self.cached_palettes(&keys)?)
            },
            |_, cards| {
                let entries: Vec<_> = self
                    .palette_originals(safe, sources)?
                    .into_iter()
                    .enumerate()
                    .filter_map(|(index, original)| {
                        let original = original?;
                        let card = original
                            .key
                            .filter(|_| original.as_requested)
                            .and_then(|key| cards.get(&key));
                        Some((
                            index,
                            card.map_or(PaletteReadiness::Pending, |card| {
                                PaletteReadiness::Ready(*card)
                            }),
                        ))
                    })
                    .collect();
                let pending = entries
                    .iter()
                    .filter(|(_, readiness)| *readiness == PaletteReadiness::Pending)
                    .count();
                Ok(PaletteView {
                    ready: entries.len() - pending,
                    pending,
                    entries,
                })
            },
        )
    }

    /// 为这些来源里缺少色卡的可见原图取色并写进缓存，每批 [`PALETTE_FILL_BATCH`] 张，最多并发解码
    /// 三张。会阻塞到补完或停下，只在后台线程调用，不能拿着会话的锁。
    ///
    /// 整个会话同时只补一批：同样的一批正在补时返回 [`PaletteFillEnd::AlreadyRunning`]；另一批
    /// 来了就取代正在补的，置上它的 `cancel`，等它停下再开始。所以每次调用用自己的 `cancel`，
    /// 也不能在 `progress` 里另起不同的一批。取消在两张图之间生效，正在解码的几张会先做完。
    ///
    /// `progress` 在找出缺少的之后调用一次，每写完一批再调用一次，都不持锁；计数按开始时的安全
    /// 模式，交给界面之前仍要复核。
    pub fn fill_palettes(
        &self,
        safe: bool,
        sources: Vec<WorkspaceSourceTarget>,
        cancel: &Arc<AtomicBool>,
        progress: impl FnMut(PaletteFillProgress),
    ) -> Result<PaletteFillReport, PaletteAccessError> {
        self.fill_granted(self.grant_expecting(safe)?, sources, cancel, progress)
    }

    pub(super) fn fill_granted(
        &self,
        grant: Grant,
        sources: Vec<WorkspaceSourceTarget>,
        cancel: &Arc<AtomicBool>,
        progress: impl FnMut(PaletteFillProgress),
    ) -> Result<PaletteFillReport, PaletteAccessError> {
        let safe = grant.on();
        let registry = self
            .with_libraries(|device| Ok(device.registration_version()))
            .map_err(WorkspaceLensError::Device)?;
        let mut report = PaletteFillReport {
            end: PaletteFillEnd::Completed,
            filled: 0,
            failures: Vec::new(),
        };
        let sources: Arc<[_]> = sources.into();
        if !self.is_grant_current(&grant) {
            report.end = PaletteFillEnd::VisibilityChanged;
            return Ok(report);
        }
        let occupied = self.palettes.occupy(Running {
            grant,
            registry: registry.clone(),
            sources: sources.clone(),
            cancel: cancel.clone(),
        });
        let fill = Fill {
            session: self,
            grant,
            registry,
            cancel,
        };
        let halted = match &occupied {
            Ok(_) => fill.run(&sources, &mut report, progress),
            Err(end) => Err(Halt::End(*end)),
        };
        match halted {
            Ok(()) => {}
            Err(Halt::End(end)) => report.end = end,
            Err(Halt::Fail(error)) => return Err(error),
        }
        // 失败里点名了来源：前几批记下之后才被封印或移除的也去掉；不论因为什么停下，视角变过
        // 就都不给。
        if !report.failures.is_empty() {
            let named: Vec<_> = report.failures.iter().map(|f| f.source.clone()).collect();
            match self.palette_originals(safe, &named) {
                Ok(visible) => {
                    let mut visible = visible.iter();
                    report
                        .failures
                        .retain(|_| visible.next().is_some_and(Option::is_some));
                }
                // 下面按视角变过处理。
                Err(WorkspaceLensError::LensStale(_)) => {}
                Err(error) => return Err(error.into()),
            }
        }
        if !self.is_grant_current(&grant) {
            report = PaletteFillReport {
                end: PaletteFillEnd::VisibilityChanged,
                filled: 0,
                failures: Vec::new(),
            };
        }
        Ok(report)
    }

    #[track_caller]
    fn palette_originals(
        &self,
        safe: bool,
        sources: &[WorkspaceSourceTarget],
    ) -> Result<Vec<Option<VisibleOriginal>>, WorkspaceLensError> {
        self.with_lens(safe, Hold::Read, |workspace, device, catalog| {
            workspace.visible_originals(device, catalog, sources, safe)
        })
    }

    /// 缓存里可用的色卡；没有的与损坏的都不在里面。
    fn cached_palettes(
        &self,
        keys: &[PaletteKey],
    ) -> Result<HashMap<PaletteKey, ImagePalette>, CacheError> {
        let states = self.learn_palettes(keys)?;
        Ok(keys
            .iter()
            .zip(states)
            .filter_map(|(key, state)| Some((*key, ready(&state)?.to_owned())))
            .collect())
    }

    /// 从缓存读这些内容，顺带记进内存里的色卡。读与记在同一次持有里：同时在写的一批不会让
    /// 刚读到的“没有”盖过它。
    pub(super) fn learn_palettes(
        &self,
        keys: &[PaletteKey],
    ) -> Result<Vec<PaletteState>, CacheError> {
        let mut attempt = 1;
        loop {
            let read = self.with_palette_cache(|cache| {
                let states = cache.read(keys, || false)?;
                let found = keys.iter().copied().zip(states.iter().map(ready));
                self.palettes.table.learn(found);
                Ok::<_, CacheError>(states)
            });
            match read {
                Err(_) if attempt < ATTEMPTS => attempt += 1,
                read => return read,
            }
        }
    }

    /// 拿着缓存连接调用 `f`；失败后关掉连接，下次重新打开。不能在会话的锁里调用。
    fn with_palette_cache<T, E: From<CacheError>>(
        &self,
        f: impl FnOnce(&mut PaletteCache) -> Result<T, E>,
    ) -> Result<T, E> {
        let mut held = lock(&self.palettes.cache);
        let mut cache = match held.take() {
            Some(cache) => cache,
            None => PaletteCache::open(&DataDirs::resolve(
                &self.device_dir,
                Some(self.device_dir.clone()),
            ))?,
        };
        let value = f(&mut cache)?;
        *held = Some(cache);
        Ok(value)
    }
}

#[cfg(test)]
#[test]
fn palette_workers_overlap_but_return_input_order_and_stop_on_cancel() {
    let barrier = std::sync::Barrier::new(2);
    let cancel = AtomicBool::new(false);
    let results = ordered_batch(vec![0, 1, 2, 3], 2, |i| {
        if i < 2 {
            barrier.wait();
        }
        Ok::<_, ()>(i)
    });
    assert_eq!(results, Ok(vec![0, 1, 2, 3]));
    let stopped = ordered_batch(vec![0, 1, 2, 3], 2, |i| {
        if i == 0 {
            cancel.store(true, Ordering::SeqCst);
        }
        if cancel.load(Ordering::SeqCst) {
            Err(())
        } else {
            Ok(i)
        }
    });
    assert_eq!(stopped, Err(()));
}
