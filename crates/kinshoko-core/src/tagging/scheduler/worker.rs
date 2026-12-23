//! 打标调度的后台循环：选档、下载与准备模型、逐张打标并写入、出错后重试。
use super::*;

impl Worker {
    pub(super) fn run(mut self) {
        loop {
            let (stop, paused) = self.shared.begin_pass();
            let wake_seq = self.shared.control().wake_seq;
            if wake_seq != self.last_wake_seq {
                self.last_wake_seq = wake_seq;
                self.idle_backoff.reset();
            }
            if stop {
                break;
            }
            if paused {
                self.idle_backoff.reset();
                self.end_session();
                self.shared.set(TaggingStatus::Paused);
                self.shared.wait_while_paused();
                continue;
            }
            if self.yields() {
                self.idle_backoff.reset();
                self.end_session();
                self.shared.set(TaggingStatus::YieldedToFullScreen);
                self.shared.sleep(self.config.poll_interval);
                continue;
            }
            self.step();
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
    fn choose(&mut self) -> Result<Choice, Vec<TaggingProblem>> {
        let info = self
            .device_info
            .get_or_insert_with(|| self.tagger.probe())
            .clone();
        let preferred = self.shared.control().preferred;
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

    fn step(&mut self) {
        let scan = self.shared.control().round.scan(std::time::Instant::now());
        let Choice { spec, fallback } = match self.choose() {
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
            self.shared.update_control(|c| {
                c.round.invalidate();
                c.download = false;
            });
        }
        self.chosen = Some(spec.key.clone());
        let Some(model) = self.model(&spec, fallback) else {
            return;
        };
        let source = FactSource::model(&spec.source);
        let Ok(order) = self.libraries.library_ids() else {
            self.idle_backoff.reset();
            self.end_session();
            self.shared.update_control(|c| c.round.invalidate());
            self.shared.sleep(self.config.poll_interval);
            return;
        };
        let pending = self.retry_failed(&source, &order);
        let Pick {
            batch,
            remaining,
            unknown,
            failed,
        } = self.pick(&source, order);
        let Some((library, ids)) = batch else {
            self.done = 0;
            self.end_session();
            if self.yields() {
                self.idle_backoff.reset();
                self.shared.set(TaggingStatus::YieldedToFullScreen);
                return;
            }
            if remaining > 0 || pending {
                self.idle_backoff.reset();
                self.shared.update_control(|c| c.round.invalidate());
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
            let wait = self.shared.update_control(|c| {
                if c.stop || c.paused || c.retry_failed {
                    return None;
                }
                let now = std::time::Instant::now();
                c.set(status);
                c.round.empty(
                    scan,
                    now,
                    self.config.quiet_period,
                    unknown > 0 || failed.unreadable > 0 || failed.crashed > 0,
                );
                Some(c.round.certification_wait(
                    now,
                    self.config.quiet_period,
                    self.config.poll_interval,
                ))
            });
            let Some(certification_wait) = wait else {
                return;
            };
            let sleep_for = match certification_wait {
                Some(deadline_wait) => {
                    self.idle_backoff.reset();
                    deadline_wait
                }
                None => {
                    let delay = self.idle_backoff.delay(self.config.poll_interval);
                    self.idle_backoff.advance(self.config.poll_interval);
                    delay
                }
            };
            if !sleep_for.is_zero() {
                self.shared.sleep(sleep_for);
            }
            return;
        };
        self.idle_backoff.reset();
        let library_id = library.info().id.clone();
        self.shared.set_tagging(Some(library_id.clone()));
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
            self.shared.update_control(|c| {
                // 打不开的库这一轮不会打，不算进总数，也不挡住进度；结算时另记为没有全部处理。
                let counted = c.round.current(&scan);
                c.round.work(self.tagged, self.remaining, counted);
            });
            if !self.tag_one(&library, &model, &source, id) {
                break;
            }
            self.done += 1;
        }
        self.shared.set_tagging(None);
    }

    /// 逐个询问各库：画师正在整理的库在前，其余按登记顺序。取第一个有未打标的图的库的一批，
    /// 并数出各库的未打标张数与打不上标的张数合计。打不开或数不出来的库跳过，不中断其他库。
    fn pick(&self, source: &FactSource, mut order: Vec<String>) -> Pick {
        let preferred = self.shared.control().library.clone();
        if let Some(at) = preferred.and_then(|id| order.iter().position(|entry| *entry == id)) {
            let first = order.remove(at);
            order.insert(0, first);
        }
        let mut pick = Pick::default();
        for id in order {
            let Ok(library) = self.libraries.writer(&id) else {
                pick.unknown += 1;
                continue;
            };
            let (Ok(count), Ok(failed)) = (
                library.count_images_to_tag(source),
                library.count_failed_tagging(source),
            ) else {
                self.libraries.on_writer_error(&id);
                pick.unknown += 1;
                continue;
            };
            pick.failed = pick.failed + failed;
            if count > 0 && pick.batch.is_none() {
                match library.images_to_tag(source, BATCH) {
                    Ok(ids) if !ids.is_empty() => pick.batch = Some((library, ids)),
                    Ok(_) => {}
                    Err(_) => {
                        self.libraries.on_writer_error(&id);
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
    ) -> Option<PreparedModel> {
        if let Some(model) = self.store.ready(spec) {
            return Some(model);
        }
        self.end_session();
        let control = self.shared.control();
        if control.paused || control.stop {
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
                self.libraries.on_writer_error(&library.info().id);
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
        let result = session.tag(&path);
        let written = match result {
            Ok(raw) => {
                let result = interpret(spec, &raw);
                // Only publication joins the application's final side-effect boundary.
                // Inference and model loading above must never hold it.
                let gate = self.config.publication_gate.clone();
                let publication = gate.as_ref().map(PublicationGate::lock);
                // 资料库取消登记与写入都在闸门里：取消之后不再写进它。
                let registered = self
                    .libraries
                    .library_ids()
                    .is_ok_and(|ids| ids.contains(&library.info().id));
                if self.shared.interrupted() || !registered {
                    drop(publication);
                    self.end_session();
                    return false;
                }
                self.crashes.remove(&crash_key);
                let written = library.commit_tagging_result(source, id, &result);
                if written.is_ok() {
                    self.tagged += 1;
                    self.shared
                        .update_control(|c| c.round.committed(self.tagged));
                }
                written
            }
            Err(TagFailure::BadImage(reason)) => {
                library.finish_tagging(source, id, TaggingOutcome::BadImage(reason))
            }
            Err(_) if self.shared.interrupted() => {
                // 画师暂停（或停止、资料库取消登记）时结束了会话：这张不算出错，恢复后重打。
                self.end_session();
                return false;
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
                    let _ = library.finish_tagging(source, id, TaggingOutcome::Crashed(reason));
                }
                self.fail(Fault::Session(failure));
                return false;
            }
        };
        match written {
            // 换位置正锁着这张图（#149）：跳过，移动做完后再打。
            Ok(()) | Err(LibraryError::UnknownImage) | Err(LibraryError::CaptureMoveConflict) => {
                true
            }
            Err(e) => {
                self.libraries.on_writer_error(&library.info().id);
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
