//! 资料库写入的统一入口：写入方在事务里登记影响，修订号推进与提交后事件由 [`Inner::commit`] 负责。

use std::collections::HashSet;
use std::sync::{Arc, Mutex};

use super::{Error, Inner, LibraryEvent, tags};

/// 一次写入事务对外的影响。写入方在事务里逐项登记；提交成功后由 [`Inner::commit`] 推进词表修订号
/// 并按“列表 → 图片 → 词表”的次序推送事件。事务失败或回滚时什么都不推。
/// 列表修订号由触发器维护（见 0077），这里不碰。
/// 这是“列表 → 图片 → 词表”次序的唯一出处；事件合并（`events.rs` 的 `Pending::flush`）按同一次序送出。
#[derive(Default)]
pub(in crate::library) struct MutationEffects {
    pub(super) list: bool,
    pub(super) images: Vec<String>,
    pub(super) vocabulary: bool,
}

impl MutationEffects {
    /// 浏览结果可能变了：推 `ListStale`。重复登记只推一次。
    pub(in crate::library) fn list_stale(&mut self) {
        self.list = true;
    }

    /// 这些图的详情变了：推一次 `ImagesChanged`，ids 按首次出现去重保序；全程为空时不推。
    pub(in crate::library) fn images(&mut self, ids: impl IntoIterator<Item = String>) {
        let mut seen: HashSet<String> = self.images.iter().cloned().collect();
        for id in ids {
            if seen.insert(id.clone()) {
                self.images.push(id);
            }
        }
    }

    /// 词表（标签、名称、计数，或安全模式下可见的部分）变了：提交前修订号加一，推 `VocabularyChanged`。
    /// 重复登记只加一次、只推一次。
    pub(in crate::library) fn vocabulary(&mut self) {
        self.vocabulary = true;
    }

    /// 有图跨过安全模式范围（被封印或放出）：等于 `list_stale()` 加 `vocabulary()`。
    // #328 PR 3/3 迁移人工编辑与分级路径后才有调用方，届时删掉这条 expect。
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "callers arrive with #328 PR 3/3")
    )]
    pub(in crate::library) fn resealed(&mut self) {
        self.list_stale();
        self.vocabulary();
    }

    /// 按登记的影响生成提交后要推的事件，次序为列表 → 图片 → 词表。
    /// `revision` 是事务里推进后的词表修订号，只在登记了词表变化时为 `Some`。
    fn events(self, library_id: &str, revision: Option<i64>) -> Vec<LibraryEvent> {
        let mut events = Vec::new();
        if self.list {
            events.push(LibraryEvent::ListStale {
                library_id: library_id.to_owned(),
            });
        }
        if !self.images.is_empty() {
            events.push(LibraryEvent::ImagesChanged {
                library_id: library_id.to_owned(),
                image_ids: self.images,
            });
        }
        if let Some(revision) = revision {
            events.push(LibraryEvent::VocabularyChanged {
                library_id: library_id.to_owned(),
                revision,
            });
        }
        events
    }
}

impl Inner {
    /// 在写线程上跑一个 IMMEDIATE 短事务。`f` 在事务里写数据并登记影响；
    /// 词表修订号在 `f` 之后、提交之前推进；提交成功后才推事件。
    /// `f` 返回错误或提交失败时事务回滚：修订号不前进，也不推任何事件。
    pub(in crate::library) fn commit<T: Send + 'static>(
        &self,
        f: impl FnOnce(&rusqlite::Transaction, &mut MutationEffects) -> Result<T, Error>
        + Send
        + 'static,
    ) -> Result<T, Error> {
        self.commit_holding(Arc::new(Mutex::new(())), move |tx, _, effects| {
            f(tx, effects)
        })
    }

    /// 同 [`Inner::commit`]，但从核对到提交一直持有 `lock`：拿这把锁核对后再登记的一方
    /// （例如导入登记保存文件夹）要么在这次写入之前，要么只看得到已提交的结果，不会夹在中间。
    pub(in crate::library) fn commit_holding<T: Send + 'static, G: Send + 'static>(
        &self,
        lock: Arc<Mutex<G>>,
        f: impl FnOnce(&rusqlite::Transaction, &mut G, &mut MutationEffects) -> Result<T, Error>
        + Send
        + 'static,
    ) -> Result<T, Error> {
        let (value, effects, revision) = self.writer.run(move |conn| {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let mut held = lock.lock().unwrap_or_else(|e| e.into_inner());
            let mut effects = MutationEffects::default();
            let value = f(&tx, &mut held, &mut effects)?;
            let revision = if effects.vocabulary {
                Some(tags::bump_revision(&tx)?)
            } else {
                None
            };
            tx.commit()?;
            drop(held);
            Ok::<_, Error>((value, effects, revision))
        })?;
        for event in effects.events(&self.info.id, revision) {
            self.hub.publish(event);
        }
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(events: &[LibraryEvent]) -> Vec<&'static str> {
        events
            .iter()
            .map(|e| match e {
                LibraryEvent::ListStale { .. } => "list",
                LibraryEvent::ImagesChanged { .. } => "images",
                LibraryEvent::VocabularyChanged { .. } => "vocabulary",
                _ => "other",
            })
            .collect()
    }

    #[test]
    fn nothing_registered_publishes_nothing() {
        assert!(MutationEffects::default().events("L", None).is_empty());
    }

    #[test]
    fn events_follow_list_images_vocabulary_order() {
        let mut effects = MutationEffects::default();
        effects.vocabulary();
        effects.images(["a".to_owned()]);
        effects.list_stale();
        assert_eq!(
            kinds(&effects.events("L", Some(7))),
            ["list", "images", "vocabulary"]
        );
    }

    #[test]
    fn repeated_registration_publishes_once() {
        let mut effects = MutationEffects::default();
        effects.list_stale();
        effects.resealed();
        effects.vocabulary();
        effects.images(["b".to_owned(), "a".to_owned()]);
        effects.images(["a".to_owned(), "c".to_owned(), "b".to_owned()]);
        let events = effects.events("L", Some(3));
        assert_eq!(kinds(&events), ["list", "images", "vocabulary"]);
        match &events[1] {
            LibraryEvent::ImagesChanged { image_ids, .. } => {
                assert_eq!(image_ids, &["b", "a", "c"]);
            }
            other => panic!("期望图片变化，得到 {other:?}"),
        }
    }

    #[test]
    fn empty_images_publish_no_images_changed() {
        let mut effects = MutationEffects::default();
        effects.images(Vec::new());
        effects.vocabulary();
        assert_eq!(kinds(&effects.events("L", Some(1))), ["vocabulary"]);
    }

    #[test]
    fn resealed_means_list_and_vocabulary() {
        let mut effects = MutationEffects::default();
        effects.resealed();
        assert!(effects.list);
        assert!(effects.vocabulary);
        assert!(effects.images.is_empty());
    }
}
