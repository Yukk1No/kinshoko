//! 资料库的标签、分级与打标接口。

use super::*;

impl Library {
    /// 装上翻译表（ADR-0003 的首次初始化）：之后首次进库的外部名称按它取得各语言的初始名称与
    /// 别名；库里仍尚未翻译的标签现在就按它补上。已有名称的标签、画师加的别名与人工标签决定
    /// 不受影响。核心资料库本身不带翻译表，应用壳在打开每个资料库时装上随软件分发的
    /// [`TagTranslations::bundled`]。
    pub fn set_translations(&self, table: TagTranslations) -> Result<(), Error> {
        self.use_translations_for_new_tags(table);
        tags::apply_translations(&self.inner)
    }

    /// Install initial names for future tags without changing any existing label.
    pub fn use_translations_for_new_tags(&self, table: TagTranslations) {
        self.install_initial_names(tags::index(table));
    }

    /// Share the read-only bundled index without backfilling existing names.
    pub fn use_bundled_translations_for_new_tags(&self) {
        self.install_initial_names(Arc::clone(TranslationIndex::bundled()));
    }

    fn install_initial_names(&self, index: Arc<TranslationIndex>) {
        *self
            .inner
            .translations
            .write()
            .unwrap_or_else(|e| e.into_inner()) = index;
    }

    /// 对若干参考图批量应用标签编辑（添加、否决、清除人工标签决定）。
    pub fn edit_tags(&self, image_ids: &[String], edits: &[TagEdit]) -> Result<(), Error> {
        tags::edit_tags(&self.inner, image_ids, edits)
    }

    /// 一张参考图的有效标签及出处、被否决的标签，名称按界面语言 `lang`。
    pub fn image_tags(&self, image_id: &str, lang: &str) -> Result<ImageTags, Error> {
        Ok(self.effective_image_tags(image_id, lang)?.collapse())
    }

    pub(crate) fn effective_image_tags(
        &self,
        image_id: &str,
        lang: &str,
    ) -> Result<tags::identity::EffectiveImage, Error> {
        tags::image_tags(&self.inner, image_id, lang)
    }

    /// 用 `source` 这一层的标签事实替换参考图在该层的旧事实。
    /// 不碰其他来源，也不碰人工标签决定（#42“按来源分层”）。
    pub fn replace_source_tags(
        &self,
        source: &FactSource,
        image_id: &str,
        tags: &[SourceTag],
    ) -> Result<(), Error> {
        tags::replace_source_tags(&self.inner, source, image_id, tags)
    }

    /// 用 `source` 这一层的分级建议替换参考图在该层的旧建议；`None` 表示这一层没有建议。
    pub fn replace_source_rating(
        &self,
        source: &FactSource,
        image_id: &str,
        fact: Option<RatingFact>,
    ) -> Result<(), Error> {
        rating::replace_source_rating(&self.inner, source, image_id, fact)
    }

    /// 一张参考图的内容分级（自动与有效）。
    pub fn image_rating(&self, image_id: &str) -> Result<ImageRating, Error> {
        rating::image_rating(&self.inner, image_id)
    }

    /// 模型来源 `source` 还没打过标的参考图（不含回收站中的），新导入的在前，最多 `limit` 张。
    pub fn images_to_tag(&self, source: &FactSource, limit: u32) -> Result<Vec<String>, Error> {
        self.tagging_batch(source, limit, i64::MAX)
            .map(|(ids, _)| ids)
    }

    pub(crate) fn tagging_batch(
        &self,
        source: &FactSource,
        limit: u32,
        max_seq: i64,
    ) -> Result<(Vec<String>, i64), Error> {
        tagging_state::images_to_tag(&self.inner.readers.get(), source, limit, max_seq)
    }

    /// 模型来源 `source` 还没打过标的参考图有几张，范围同 [`Library::images_to_tag`]。
    pub fn count_images_to_tag(&self, source: &FactSource) -> Result<u32, Error> {
        tagging_state::count_images_to_tag(&self.inner, source)
    }

    /// 模型来源 `source` 打不上标的参考图按两类各有几张（#475），不含回收站中的。
    pub fn count_failed_tagging(&self, source: &FactSource) -> Result<FailedTagging, Error> {
        tagging_state::count_failed_tagging(&self.inner, source)
    }

    /// 让模型来源 `source` 打不上标的图（`which` 指定哪一类）重新成为待打标的图，返回张数（#475）。
    /// 再打不上时照常记下，不在一次重试里反复试。
    pub fn retry_failed_tagging(
        &self,
        source: &FactSource,
        which: RetryTagging,
    ) -> Result<u32, Error> {
        tagging_state::retry_failed_tagging(&self.inner, source, which)
    }

    /// 提交模型来源 `source` 对一张参考图的一次成功推理（#318）：模型标签、分级建议与完成状态
    /// 在同一个事务里写入，提交后才推送事件；任何一步失败都整体回滚，这张图仍是待打标的图。
    /// 人工标签决定、人工分级与其他来源不受影响。
    pub fn commit_tagging_result(
        &self,
        source: &FactSource,
        image_id: &str,
        result: &TaggingResult,
    ) -> Result<(), Error> {
        rating::commit_tagging_result(&self.inner, source, image_id, result)
    }

    /// 记下模型来源 `source` 对一张参考图的打标结果；之后它不再是待打标的图。
    /// 成功推理的结果用 [`Library::commit_tagging_result`] 连同完成状态一起提交。
    pub fn finish_tagging(
        &self,
        source: &FactSource,
        image_id: &str,
        outcome: TaggingOutcome,
    ) -> Result<(), Error> {
        tagging_state::finish_tagging(&self.inner, source, image_id, outcome)
    }

    // Only identities are recorded for name provenance. Hidden labels remain private to the library.
    pub(crate) fn catalog_existing_tag_ids(&self) -> Result<Vec<String>, Error> {
        let conn = self.inner.readers.get();
        let mut statement = conn.prepare("SELECT id FROM tag")?;
        Ok(statement
            .query_map([], |row| row.get(0))?
            .collect::<Result<_, _>>()?)
    }

    /// 并掉的标签与它并入的标签（`from`, `to`）。
    pub(crate) fn tag_merges(&self) -> Result<Vec<(String, String)>, Error> {
        let conn = self.inner.readers.get();
        let mut statement =
            conn.prepare("SELECT from_tag, to_tag FROM tag_merge ORDER BY from_tag")?;
        Ok(statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?)
    }

    /// 标签词表快照：标签、各语言名称、别名、命名空间、外部对应与计数。
    pub fn vocabulary(&self) -> Result<Vocabulary, Error> {
        tags::vocabulary(&self.inner)
    }

    /// 统一标签目录同步读的词表：不按安全模式过滤，含只在被封印的图上出现的标签（#335）。
    /// 同步写下的只是对应关系，各入口仍按自己的视角读词表来投影，所以各种视角共用一次同步。
    pub(crate) fn catalog_vocabulary(&self) -> Result<Vocabulary, Error> {
        tags::vocabulary_in(&self.inner, SafeMode::new(false, self.inner.safe().scope))
    }

    /// 当前的词表修订号：可见词表变化时前进，安全模式另计。供缓存核对快照是否过期。
    pub fn vocabulary_revision(&self) -> Result<i64, Error> {
        tags::revision(&self.inner)
    }

    /// 给标签设置某种语言的名称（改名）。
    pub fn rename_tag(&self, tag_id: &str, lang: &str, name: &str) -> Result<(), Error> {
        tags::rename_tag(&self.inner, tag_id, lang, name)
    }

    /// 改标签某个来源名称的语言（纠正按文字判断的误判）；`und` 表示未注明语言。
    pub fn set_source_name_lang(&self, tag_id: &str, name: &str, lang: &str) -> Result<(), Error> {
        tags::set_source_name_lang(&self.inner, tag_id, name, lang)
    }

    pub fn add_tag_alias(&self, tag_id: &str, alias: &TagAlias) -> Result<(), Error> {
        tags::add_tag_alias(&self.inner, tag_id, alias)
    }

    pub fn remove_tag_alias(&self, tag_id: &str, alias: &str) -> Result<(), Error> {
        tags::remove_tag_alias(&self.inner, tag_id, alias)
    }

    /// 给标签补上外部对应。一个外部名称只能对应一个标签。
    pub fn add_tag_external(&self, tag_id: &str, external: &str) -> Result<(), Error> {
        tags::add_tag_external(&self.inner, tag_id, external)
    }

    /// 迁入向导：把还没有外部对应的 Eagle 标签按名称与翻译表精确匹配到 `vocabulary`
    /// 并写入外部对应（规范化后只对上一个、且没被别的标签占用的才写），返回已对上与没对上的
    /// Eagle 标签。安全模式开启时不列出只出现在被封印图上的标签。
    pub fn map_eagle_tags(
        &self,
        vocabulary: &ExternalVocabulary,
        lang: &str,
    ) -> Result<EagleTagMapping, Error> {
        eagle_tags::map_eagle_tags(&self.inner, vocabulary, lang)
    }

    /// 迁入向导：画师给一个标签补上外部对应。输入规范化后在词表中只对上一个名称时写词表的写法，
    /// 否则原样写入。
    pub fn map_tag_external(
        &self,
        tag_id: &str,
        input: &str,
        vocabulary: &ExternalVocabulary,
    ) -> Result<MappedExternal, Error> {
        eagle_tags::map_tag_external(&self.inner, tag_id, input, vocabulary)
    }

    /// 在个人近似对应表中记下 `a` 与 `b` 相近或不相近（无方向）。同一对已有记录时改为这次的判断。
    /// “以后都不展开”记不相近，“＋”记相近。
    pub fn set_tag_approx(&self, a: &str, b: &str, relation: ApproxRelation) -> Result<(), Error> {
        tags::set_tag_approx(&self.inner, a, b, relation)
    }

    /// 删除个人近似对应表中 `a` 与 `b` 这一对（无方向）；之后按内置近似对应表。
    pub fn remove_tag_approx(&self, a: &str, b: &str) -> Result<(), Error> {
        tags::remove_tag_approx(&self.inner, a, b)
    }

    /// 个人近似对应表的全部条目，最近记下的在前，名称按界面语言 `lang`。
    pub fn personal_approx(&self, lang: &str) -> Result<Vec<PersonalApproxEntry>, Error> {
        tags::personal_approx(&self.inner, lang)
    }

    /// Legacy group configuration for application migration. It carries only local member
    /// identities, never hidden image names/counts, and never changes the Library's safe mode.
    pub fn tag_group_definitions(&self) -> Result<Vec<TagGroupDefinition>, Error> {
        tags::tag_group_definitions(&self.inner)
    }

    /// 库内遗留标签分组及计数，名称按界面语言 `lang`。分组改写由应用统一标签目录负责。
    pub fn tag_groups(&self, lang: &str) -> Result<Vec<TagGroupView>, Error> {
        tags::tag_groups(&self.inner, lang)
    }

    /// 参考图原文件的位置。
    pub fn original_path(&self, image_id: &str) -> Result<PathBuf, Error> {
        self.inner
            .require_visible(&self.inner.readers.get(), image_id)?;
        self.inner.original_path(image_id)
    }

    /// 参考组包（#68）：把包里的一份原图连同导出时的整理信息快照导入，返回它在本库的参考图。
    /// 走普通导入的写入顺序；字节须与快照的 SHA-256 一致。同库已有字节相同的原图只合并来源，
    /// 同一个包重复导入不重复建图。快照按 `package:<包 id>:<来源库 id>:<来源图 id>` 来源分层写入，不碰人工整理。
    pub fn import_from_package(
        &self,
        origin: &PackageOrigin,
        bytes: &[u8],
        snapshot: &ImageSnapshot,
    ) -> Result<String, Error> {
        let (outcome, list_changed) = import::import_package_original(
            &self.inner,
            origin.clone(),
            bytes,
            snapshot.clone(),
            self.save_destination.clone(),
        );
        if list_changed {
            self.inner.hub.publish(LibraryEvent::ListStale {
                library_id: self.inner.info.id.clone(),
            });
        }
        imported_image_id(outcome, Error::PackageImage)
    }

    /// 订阅收进来的一页作品（#368）：走普通导入的写入顺序，来源层按 `<订阅来源>:<作品 id>` 写入
    /// 来源链接、作者与作品标签（来源名称）和成人分级。同库已有字节相同的原图只合并来源。
    pub fn import_from_subscription(
        &self,
        page: SubscriptionPage,
        bytes: &[u8],
    ) -> Result<String, Error> {
        let (outcome, list_changed) = import::import_subscription_original(
            &self.inner,
            page,
            bytes,
            self.save_destination.clone(),
        );
        if list_changed {
            self.inner.hub.publish(LibraryEvent::ListStale {
                library_id: self.inner.info.id.clone(),
            });
        }
        imported_image_id(outcome, Error::SubscriptionImage)
    }

    /// 打标子接口：待打标的图的原文件位置，不受安全模式影响（被封印的图也要重新打标）。
    pub fn original_to_tag(&self, image_id: &str) -> Result<PathBuf, Error> {
        self.inner.original_path(image_id)
    }
}

/// 解释一次包或订阅导入的单项结果：只有真正把字节放进资料库的结果才有参考图。
fn imported_image_id(
    outcome: ImportOutcome,
    error: fn(Box<ImageNotImported>) -> Error,
) -> Result<String, Error> {
    let cause = match outcome {
        ImportOutcome::ReadFailed { reason } => ImageNotImported::ReadFailed(reason),
        ImportOutcome::EmptyFile => ImageNotImported::EmptyFile,
        ImportOutcome::Unsupported => ImageNotImported::Unsupported,
        other => return Ok(other.image_id().expect("进库的结果都有参考图").to_owned()),
    };
    Err(error(Box::new(cause)))
}

#[cfg(test)]
#[test]
fn bundled_initial_names_share_one_index_across_attachments_and_libraries() {
    let dir = tempfile::tempdir().unwrap();
    let a = Library::create(&dir.path().join("a"), "a").unwrap();
    let b = Library::create(&dir.path().join("b"), "b").unwrap();
    let table = TagTranslations::prepare_bundled();
    assert!(Arc::ptr_eq(&table, &TagTranslations::prepare_bundled()));
    a.use_bundled_translations_for_new_tags();
    let first = a.inner.translations();
    a.use_bundled_translations_for_new_tags();
    b.use_bundled_translations_for_new_tags();
    assert!(Arc::ptr_eq(&first, &a.inner.translations()));
    assert!(Arc::ptr_eq(&first, &b.inner.translations()));
    assert!(Arc::ptr_eq(&first, TranslationIndex::bundled()));
}

#[test]
fn sealed_only_tags_cannot_be_edited_by_saved_id() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "test").unwrap();
    library
        .inner
        .write(|tx| {
            tx.execute_batch(
                "INSERT INTO image
                 (id, sha256, size, format, rel_path, width, height, orientation, original_name, imported_at)
                 VALUES ('a', 'hash', 1, 'png', 'a.png', 1, 1, 1, 'a.png', 0);
                 INSERT INTO tag VALUES ('hidden', 'general', 0), ('visible', 'general', 0);
                 INSERT INTO tag_decision (image_id, tag_id, decision, decided_at)
                 VALUES ('a', 'hidden', 'add', 0);",
            )?;
            Ok(())
        })
        .unwrap();
    library
        .set_tag_approx("visible", "hidden", ApproxRelation::Similar)
        .unwrap();
    library
        .edit_batch(
            &["a".into()],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    library.set_safe_mode(true);
    let revision = library.vocabulary_revision().unwrap();
    let edits = [
        library.rename_tag("hidden", "en", "private"),
        library.add_tag_external("hidden", "private_tag"),
        library.set_tag_approx("hidden", "visible", ApproxRelation::NotSimilar),
        library.remove_tag_approx("visible", "hidden"),
    ];
    assert!(
        edits.iter().all(|r| matches!(r, Err(Error::UnknownTag))),
        "{edits:?}"
    );
    assert_eq!(library.vocabulary_revision().unwrap(), revision);
    library.set_safe_mode(false);
    assert_eq!(library.personal_approx("en").unwrap().len(), 1);
    library.add_tag_external("hidden", "private_tag").unwrap();
    assert!(library.vocabulary_revision().unwrap() > revision);
}
