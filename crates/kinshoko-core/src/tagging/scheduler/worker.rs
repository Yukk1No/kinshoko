//! 打标调度的后台循环：选档、下载与准备模型、逐张打标并写入、出错后重试。
use super::*;

struct Counts {
    library: std::sync::Weak<Library>,
    source: FactSource,
    external: i64,
    local: i64,
    max_seq: i64,
    remaining: u32,
    failed: FailedTagging,
}

type CountCache = HashMap<String, Counts>;

fn counts(
    cache: &mut CountCache,
    id: &str,
    library: &Arc<Library>,
    source: &FactSource,
) -> Result<(u32, FailedTagging), LibraryError> {
    // Sample before counting. A concurrent commit can force an extra recount,
    // but cannot stamp an older snapshot with a newer version.
    let Ok((external, local)) = library.tagging_version() else {
        cache.remove(id);
        return library.tagging_counts(source);
    };
    let handle = Arc::downgrade(library);
    if let Some(hit) = cache.get(id)
        && hit.library.ptr_eq(&handle)
        && hit.source == *source
        && (hit.external, hit.local) == (external, local)
    {
        return Ok((hit.remaining, hit.failed));
    }
    let (remaining, failed) = library.tagging_counts(source)?;
    cache.insert(
        id.to_owned(),
        Counts {
            library: handle,
            source: source.clone(),
            external,
            local,
            max_seq: i64::MAX,
            remaining,
            failed,
        },
    );
    Ok((remaining, failed))
}

fn next_batch(
    hit: Option<&mut Counts>,
    library: &Library,
    source: &FactSource,
) -> Result<Vec<String>, LibraryError> {
    let Some(hit) = hit else {
        return library.images_to_tag(source, BATCH);
    };
    let (mut ids, mut next) = library.tagging_batch(source, BATCH, hit.max_seq)?;
    if ids.is_empty() && hit.max_seq != i64::MAX {
        // A bounded miss is never evidence that the entire library is empty.
        (ids, next) = library.tagging_batch(source, BATCH, i64::MAX)?;
    }
    // Provisional until record_commits and the next pass's revision check.
    hit.max_seq = next;
    Ok(ids)
}

impl Counts {
    fn record_commits(&mut self, committed: u32, batch_len: usize) {
        self.local += i64::from(committed);
        self.remaining = self.remaining.saturating_sub(committed);
        if committed as usize != batch_len {
            self.max_seq = i64::MAX;
        }
    }
}

impl Worker {
    pub(super) fn run(mut self) {
        let mut cache = CountCache::new();
        loop {
            let (stop, paused) = self.shared.begin_pass();
            if stop {
                break;
            }
            if paused {
                self.end_session();
                self.shared.set(TaggingStatus::Paused);
                self.shared.wait_while_paused();
                continue;
            }
            if self.yields() {
                self.end_session();
                self.shared.set(TaggingStatus::YieldedToFullScreen);
                self.shared.sleep(self.config.poll_interval);
                continue;
            }
            self.step(&mut cache);
        }
        self.end_session();
    }

    /// 加载模型（显卡档首次可能要几分钟）期间在另一个线程盯着前台：要让出时立即结束正在加载的子进程，
    /// 不等加载完（#212）。返回值丢弃即停止盯着。
    fn watch_foreground_while_loading(&self) -> Option<impl Drop> {
        struct Watch(Arc<AtomicBool>);
        impl Drop for Watch {
            fn drop(&mut self) {
                self.0.store(true, Ordering::Relaxed);
            }
        }
        let check = self.config.foreground.clone()?;
        let (shared, poll) = (self.shared.clone(), self.config.poll_interval);
        let done = Arc::new(AtomicBool::new(false));
        let seen = done.clone();
        std::thread::Builder::new()
            .name("kinshoko-tagging-foreground".into())
            .spawn(move || {
                while !seen.load(Ordering::Relaxed) {
                    if check.yields() {
                        shared.stop_session();
                        return;
                    }
                    std::thread::sleep(poll);
                }
            })
            .ok()?;
        Some(Watch(done))
    }

    /// 有全屏程序或演示模式，要让出（#212）。
    fn yields(&self) -> bool {
        self.config.foreground.as_ref().is_some_and(|f| f.yields())
    }

    /// 结束会话（打标子进程），归还显存。
    fn end_session(&mut self) {
        self.shared.set_stopper(None);
        self.session = None;
    }

    /// 显卡档在用的显卡名称；CPU 档为空。
    fn gpu_name(&self, device: Device) -> Option<String> {
        if device != Device::DirectMl {
            return None;
        }
        self.device_info
            .as_ref()
            .and_then(|info| info.gpu.as_ref())
            .map(|gpu| gpu.name.clone())
    }

    fn gpu_usable(&self) -> bool {
        self.gpu_failures < self.config.max_gpu_failures
    }

    /// 画师选了硬件档时只看这一档的模型；自动时按顺序取本机条件满足的第一个。
    fn choose(&mut self, preferred: Option<Device>) -> Result<Choice, Vec<TaggingProblem>> {
        let info = self
            .device_info
            .get_or_insert_with(|| self.tagger.probe())
            .clone();
        let mut reasons = Vec::new();
        let candidates = self
            .config
            .models
            .iter()
            .filter(|spec| preferred.is_none_or(|device| spec.device == device));
        for spec in candidates {
            let unusable = match spec.device {
                Device::DirectMl => match &info.gpu {
                    None => Some(Shortfall::NoGpu),
                    Some(_) if !self.gpu_usable() => Some(Shortfall::GpuUnreliable),
                    Some(gpu) if gpu.vram_budget < vram_wanted(spec) => {
                        Some(Shortfall::VramShort {
                            gpu: gpu.name.clone(),
                            need: gigabytes(vram_wanted(spec)),
                        })
                    }
                    Some(_) => None,
                },
                Device::Cpu => (spec.ram_need != 0
                    && info.available_ram < spec.ram_need + RAM_MARGIN)
                    .then(|| Shortfall::RamShort {
                        need: gigabytes(spec.ram_need + RAM_MARGIN),
                    }),
            };
            match unusable {
                Some(reason) => reasons.push(reason.into()),
                None => {
                    return Ok(Choice {
                        spec: spec.clone(),
                        fallback: (!reasons.is_empty()).then_some(reasons),
                    });
                }
            }
        }
        if reasons.is_empty() {
            reasons.push(Shortfall::NoModel.into());
        }
        Err(reasons)
    }

    fn step(&mut self, cache: &mut CountCache) {
        let scan = self.shared.control().round.scan(std::time::Instant::now());
        let preferred = self.shared.control().preferred;
        let Choice { spec, fallback } = match self.choose(preferred) {
            Ok(choice) => choice,
            Err(reasons) => {
                self.end_session();
                self.shared.set(TaggingStatus::NoDevice { reasons });
                // 内存可能稍后够用，重新探测。
                self.device_info = None;
                self.shared.sleep(self.config.retry_delay);
                return;
            }
        };
        if self.chosen.as_ref().is_some_and(|key| *key != spec.key) {
            // 自动档换到了另一个模型（例如显卡不可用退到 CPU）：它的下载要画师重新确认。
            let mut c = self.shared.control();
            c.round.invalidate();
            c.download = false;
        }
        self.chosen = Some(spec.key.clone());
        let Some(model) = self.model(&spec, fallback, preferred) else {
            return;
        };
        // A cached model or a successful prepare may race a settings change.
        if self.shared.control().preferred != preferred {
            return;
        }
        let source = FactSource::model(&spec.source);
        let Ok(order) = self.libraries.library_ids() else {
            self.end_session();
            self.shared.control().round.invalidate();
            self.shared.sleep(self.config.poll_interval);
            return;
        };
        let pending = self.retry_failed(&source, &order);
        let Pick {
            batch,
            remaining,
            unknown,
            failed,
        } = self.pick(&source, order, cache);
        let Some((library, ids)) = batch else {
            self.done = 0;
            self.end_session();
            if self.yields() {
                self.shared.set(TaggingStatus::YieldedToFullScreen);
                return;
            }
            if remaining > 0 || pending {
                self.shared.control().round.invalidate();
                self.shared.sleep(self.config.poll_interval);
                return;
            }
            let status = TaggingStatus::Idle {
                model: spec.label.clone(),
                device: spec.device,
                gpu: self.gpu_name(spec.device),
                tagged: self.tagged,
                unknown,
                failed,
            };
            {
                let mut c = self.shared.control();
                if c.stop || c.paused || c.retry_failed {
                    return;
                }
                c.set(status);
                c.round.empty(
                    scan,
                    std::time::Instant::now(),
                    self.config.quiet_period,
                    unknown > 0 || failed.unreadable > 0 || failed.crashed > 0,
                );
            }
            self.shared.sleep(self.config.poll_interval);
            return;
        };
        let library_id = library.info().id.clone();
        self.shared.set_tagging(Some(library_id.clone()));
        let before = self.tagged;
        for (i, id) in ids.iter().enumerate() {
            if self.shared.interrupted() || self.yields() {
                break;
            }
            // 资料库在这一批中途取消登记了：放下它，下一轮不再列出。
            if i > 0
                && !self
                    .libraries
                    .library_ids()
                    .is_ok_and(|ids| ids.contains(&library_id))
            {
                break;
            }
            self.remaining = remaining.saturating_sub(i as u32).max(1);
            {
                let mut c = self.shared.control();
                // 打不开的库这一轮不会打，不算进总数，也不挡住进度；结算时另记为没有全部处理。
                let counted = c.round.current(&scan);
                c.round.work(self.tagged, self.remaining, counted);
            }
            if !self.tag_one(&library, &model, &source, id) {
                break;
            }
            self.done += 1;
        }
        // Predict only successful commits. Extra writes (including failures,
        // imports and reservations) invalidate the prediction on the next pass.
        if let Some(hit) = cache.get_mut(&library_id) {
            hit.record_commits(self.tagged - before, ids.len());
        }
        self.shared.set_tagging(None);
    }

    /// 逐个询问各库：画师正在整理的库在前，其余按登记顺序。取第一个有未打标的图的库的一批，
    /// 并数出各库的未打标张数与打不上标的张数合计。打不开或数不出来的库跳过，不中断其他库。
    fn pick(&self, source: &FactSource, mut order: Vec<String>, cache: &mut CountCache) -> Pick {
        let preferred = self.shared.control().library.clone();
        if let Some(at) = preferred.and_then(|id| order.iter().position(|entry| *entry == id)) {
            let first = order.remove(at);
            order.insert(0, first);
        }
        let mut pick = Pick::default();
        cache.retain(|_, hit| hit.library.strong_count() > 0);
        for id in order {
            let Ok(library) = self.libraries.writer(&id) else {
                pick.unknown += 1;
                continue;
            };
            let Ok((count, failed)) = counts(cache, &id, &library, source) else {
                pick.unknown += 1;
                continue;
            };
            pick.failed = pick.failed + failed;
            if count > 0 && pick.batch.is_none() {
                match next_batch(cache.get_mut(&id), &library, source) {
                    Ok(ids) if !ids.is_empty() => pick.batch = Some((library, ids)),
                    Ok(_) => {
                        cache.remove(&id);
                    }
                    Err(_) => {
                        pick.unknown += 1;
                        continue;
                    }
                }
            }
            pick.remaining = pick.remaining.saturating_add(count);
        }
        pick
    }

    /// 模型就绪时返回；否则显示需要下载或下载进度，返回 `None`。
    fn model(
        &mut self,
        spec: &ModelSpec,
        fallback: Option<Vec<TaggingProblem>>,
        preferred: Option<Device>,
    ) -> Option<PreparedModel> {
        if let Some(model) = self.store.ready(spec) {
            return Some(model);
        }
        self.end_session();
        let control = self.shared.control();
        if control.paused || control.stop || control.preferred != preferred {
            return None;
        }
        let (confirmed, cancelled) = (control.download, control.cancelled);
        if confirmed {
            // 之前的暂停或取消已经生效；这一次下载重新开始计。
            self.shared.cancel.store(false, Ordering::Relaxed);
        }
        drop(control);
        if !confirmed {
            self.shared.set(TaggingStatus::NeedsDownload {
                model: spec.label.clone(),
                size: spec.download_size(),
                downloaded: self.store.downloaded(spec),
                fallback,
                cancelled,
            });
            self.shared.sleep(self.config.poll_interval);
            return None;
        }
        let shared = self.shared.clone();
        let label = spec.label.clone();
        let mut progress = |stage: PrepareStage| {
            shared.set(match stage {
                PrepareStage::Downloading { downloaded, total } => TaggingStatus::Downloading {
                    model: label.clone(),
                    downloaded,
                    total,
                },
                PrepareStage::Verifying => TaggingStatus::Preparing {
                    model: label.clone(),
                },
            })
        };
        match self.store.prepare(spec, &mut progress, &self.shared.cancel) {
            Ok(model) => Some(model),
            // 暂停、取消或停止打断了下载：不算出错，由主循环转到对应的状态。同时出的真错误（例如校验不过）
            // 留到下一次下载时再报。
            Err(_) if self.shared.cancel.load(Ordering::Relaxed) => None,
            Err(reason) => {
                self.fail(reason);
                None
            }
        }
    }

    fn fail(&mut self, reason: impl Into<TaggingProblem>) {
        self.end_session();
        self.shared.set(TaggingStatus::Failed {
            reason: reason.into(),
        });
        self.shared.sleep(self.config.retry_delay);
    }

    /// 打一张图并写入。返回 `false` 表示这一批要中止（会话失效等）。
    fn tag_one(
        &mut self,
        library: &Library,
        model: &PreparedModel,
        source: &FactSource,
        id: &str,
    ) -> bool {
        let spec = &model.spec;
        let crash_key = (library.info().id.clone(), id.to_owned());
        let path = match library.original_to_tag(id) {
            Ok(path) => path,
            // 图在此期间被删除了。
            Err(LibraryError::UnknownImage) => return true,
            Err(e) => {
                self.fail(Fault::OriginalUnreadable(e));
                return false;
            }
        };
        if self
            .session
            .as_ref()
            .is_none_or(|(key, _)| *key != spec.key)
        {
            self.end_session();
            // 加载可能要几分钟：不留着上一个状态，那可能是“已全部打完”“已暂停”或“出错”。
            self.shared.set(TaggingStatus::Starting {
                device: Some(spec.device),
            });
            let loading = std::time::Instant::now();
            let shared = self.shared.clone();
            let watch = self.watch_foreground_while_loading();
            let started = self.tagger.start(model, spec.device, &move |stopper| {
                shared.register_stopper(stopper)
            });
            drop(watch);
            crate::diagnostics::took("打标：加载模型", loading, None);
            match started {
                Ok(session) => {
                    self.session = Some((spec.key.clone(), session));
                }
                Err(_) if self.shared.interrupted() || self.yields() => {
                    // 加载中画师暂停（或关闭资料库）结束了子进程：不算出错，恢复后重新开始。
                    self.end_session();
                    return false;
                }
                Err(failure) => {
                    if spec.device == Device::DirectMl {
                        self.gpu_failures += 1;
                    }
                    self.fail(Fault::StartFailed(failure));
                    return false;
                }
            }
            // 加载刚完成时画师暂停了或全屏程序出现了：开关可能已被按过，这里确保会话结束。
            if self.shared.interrupted() || self.yields() {
                self.end_session();
                return false;
            }
        }
        self.shared.set(TaggingStatus::Running {
            model: spec.label.clone(),
            device: spec.device,
            gpu: self.gpu_name(spec.device),
            tagged: self.tagged,
            done: self.done,
            remaining: self.remaining,
        });
        let (_, session) = self.session.as_mut().expect("会话已开始");
        match session.tag(&path) {
            Ok(raw) => {
                let result = interpret(spec, &raw);
                self.publish(library, |worker| {
                    worker.crashes.remove(&crash_key);
                    library.commit_tagging_result(source, id, &result)?;
                    worker.tagged += 1;
                    worker.shared.control().round.committed(worker.tagged);
                    Ok(())
                })
            }
            Err(TagFailure::BadImage(reason)) => self.publish(library, |_| {
                library.finish_tagging(source, id, TaggingOutcome::BadImage(reason))
            }),
            Err(_) if self.shared.interrupted() => {
                // 画师暂停（或停止、资料库取消登记）时结束了会话：这张不算出错，恢复后重打。
                self.end_session();
                false
            }
            Err(failure) => {
                // 会话已失效：结束它，稍后重启。
                self.end_session();
                if matches!(failure, TagFailure::DeviceLost(_)) && spec.device == Device::DirectMl {
                    // 输入尺寸固定，显卡重置或显存溢出不怪这张图：记在显卡头上，多次后退到 CPU 档。
                    self.gpu_failures += 1;
                    self.fail(Fault::Session(failure));
                    return false;
                }
                let crashes = self.crashes.entry(crash_key.clone()).or_default();
                *crashes += 1;
                if *crashes >= self.config.max_crashes_per_image {
                    self.crashes.remove(&crash_key);
                    // 不上界面：只记进资料库的打标记录，界面不读
                    let reason = format!("{CRASHED_REASON}：{failure}");
                    if !self.publish(library, |_| {
                        library.finish_tagging(source, id, TaggingOutcome::Crashed(reason))
                    }) {
                        return false;
                    }
                }
                self.fail(Fault::Session(failure));
                false
            }
        }
    }

    /// 取消登记与结果写入共用闸门。推理、结束会话和等待重试都在门外。
    /// 返回 false 时中止这一批，保留写入失败的原因。
    fn publish(
        &mut self,
        library: &Library,
        write: impl FnOnce(&mut Self) -> Result<(), LibraryError>,
    ) -> bool {
        let gate = self.config.publication_gate.clone();
        let publication = gate.as_ref().map(PublicationGate::lock);
        let registered = self
            .libraries
            .library_ids()
            .is_ok_and(|ids| ids.contains(&library.info().id));
        if self.shared.interrupted() || !registered {
            drop(publication);
            self.end_session();
            return false;
        }
        let written = write(self);
        drop(publication);
        match written {
            // 换位置正锁着这张图（#149）：跳过，移动做完后再打。
            Ok(()) | Err(LibraryError::UnknownImage) | Err(LibraryError::CaptureMoveConflict) => {
                true
            }
            Err(e) => {
                self.fail(Fault::WriteFailed(e));
                false
            }
        }
    }
}

/// 显卡档要求的显存额度：比峰值估计多 25%。
fn vram_wanted(spec: &ModelSpec) -> u64 {
    spec.vram_need / 4 * 5
}

/// 给画师看的大小，例如 `2.3 GB`。
fn gigabytes(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / 1e9)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frontier_requires_a_complete_batch_and_matching_library_revision_and_source() {
        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::create(dir.path(), "test").unwrap());
        let db = rusqlite::Connection::open(dir.path().join("library.sqlite")).unwrap();
        db.execute_batch(
            "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<36)
             INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
             SELECT x,x,x,1,'png',x,1,1,1,x,0 FROM n;
             INSERT INTO capture_move VALUES('m','local','prepared','p','35','35','{}',0);",
        ).unwrap();
        let source = FactSource::model("a");
        library
            .finish_tagging(&source, "36", TaggingOutcome::BadImage("bad".into()))
            .unwrap();
        let mut cache = CountCache::new();
        let key = &library.info().id;
        let pick = |cache: &mut CountCache, source: &FactSource| {
            counts(cache, key, &library, source).unwrap();
            next_batch(cache.get_mut(key), &library, source).unwrap()
        };
        let first = pick(&mut cache, &source);
        assert_eq!(first.len(), BATCH as usize);
        assert_eq!(first[0], "34");
        for id in &first {
            library
                .finish_tagging(&source, id, TaggingOutcome::Done)
                .unwrap();
        }
        cache
            .get_mut(key)
            .unwrap()
            .record_commits(BATCH, first.len());
        counts(&mut cache, key, &library, &source).unwrap();
        assert_eq!(cache[key].max_seq, 18);
        let second = pick(&mut cache, &source);
        assert_eq!(second[0], "18");
        library
            .finish_tagging(&source, "18", TaggingOutcome::Done)
            .unwrap();
        cache.get_mut(key).unwrap().record_commits(1, second.len());
        assert_eq!(pick(&mut cache, &source)[0], "17");

        db.execute_batch("UPDATE capture_move SET phase='applied'")
            .unwrap();
        assert_eq!(pick(&mut cache, &source)[0], "35");
        library
            .retry_failed_tagging(&source, RetryTagging::AllFailed)
            .unwrap();
        assert_eq!(pick(&mut cache, &source)[0], "36");
        db.execute_batch(
            "INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
             VALUES('new','new',1,'png','new',1,1,1,'new',0)",
        ).unwrap();
        assert_eq!(pick(&mut cache, &source)[0], "new");
        assert_eq!(pick(&mut cache, &FactSource::model("b"))[0], "new");
        cache.get_mut(key).unwrap().max_seq = 0;
        assert_eq!(pick(&mut cache, &FactSource::model("b"))[0], "new");
    }
}
