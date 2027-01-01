import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TagLabel } from "../bindings/TagLabel";
import { addTagAlias, removeTagAlias } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { aliasKey, aliasVocabularyMirror, nameConflictMirror } from "../state/tags";
import { nameConflict } from "../tags/nameConflict";
import { NameConflictWarning } from "../tags/NameConflictWarning";
import { tagName } from "../search/SearchBox";
import { useUiLang } from "../i18n";
import { escapeKey } from "../keymap/escape";
import { isComposingKey } from "../ui/composing";
import { XSmall } from "kubai-icons-react/line";
import { Tip } from "../ui/Tip";
import { EmptyState } from "../ui/EmptyState";

/** 一个标签的别名：列出已有的，加新的叫法或去掉一个。别名随词表（vocabulary）刷新。 */
export function AliasEditor({
  libraryId,
  tag,
  generation,
  onError,
  onClose,
}: {
  libraryId: string;
  tag: TagLabel;
  generation: number;
  onError: (error: unknown) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("tags");
  const lang = useUiLang();
  const [draft, setDraft] = useState("");
  const name = tagName(tag);

  // 词表与重名对照的读取收口到镜像（#780）：词表代次前进时重读。
  const key = aliasKey(libraryId, tag.id);
  const vocabularyMirror = useBackendMirror(aliasVocabularyMirror, key, true, [generation]);
  const conflictMirror = useBackendMirror(nameConflictMirror, key, true, [generation]);
  const entry = vocabularyMirror.value?.tags.find((v) => v.id === tag.id) ?? null;
  const others = conflictMirror.value ?? [];

  // 词表读取失败报告一次；同一份失败不重复上报。重名对照的失败按原样忽略。
  useMirrorErrorReport(vocabularyMirror.error, onError);

  /** 正在写的别名：按住回车或连点时同一条只写一次。 */
  const adding = useRef(new Set<string>());
  const add = () => {
    const alias = draft.trim();
    if (!alias || adding.current.has(alias)) return;
    const submitted = draft;
    adding.current.add(alias);
    addTagAlias(libraryId, tag.id, { name: alias, lang })
      .then(
        () => setDraft((current) => (current === submitted ? "" : current)),
        (e) => onError(e),
      )
      .finally(() => adding.current.delete(alias));
  };

  return (
    <div className="tag-alias-editor k-tag-alias" role="dialog" aria-label={t("panel.aliasesLabel", { name })}>
      <p className="k-section-label">{t("panel.aliasesLabel", { name })}</p>
      {entry && entry.aliases.length > 0 ? (
        <ul className="tag-aliases k-tag-chips">
          {entry.aliases.map((a) => (
            <li key={a.name} className="k-token is-24 is-square is-paper is-alias-editor">
              <span>{a.name}</span>
              <Tip label={t("alias.removeTitle")}>
                <button
                  type="button"
                  className="k-token-action is-20 is-editor-action"
                  aria-label={t("alias.removeLabel", { name: a.name })}
                  onClick={() => removeTagAlias(libraryId, tag.id, a.name).catch((e) => onError(e))}
                  data-kubai-trigger
                >
                  <XSmall size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
                </button>
              </Tip>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState size="list" title={t("alias.none")} />
      )}
      <input
        className="k-input"
        placeholder={t("alias.placeholder")}
        aria-label={t("alias.placeholder")}
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (escapeKey(e)) return onClose();
          if (isComposingKey(e)) return;
          if (e.key === "Enter") add();
        }}
      />
      <NameConflictWarning tag={nameConflict(others, { namespace: tag.namespace }, draft)} lang={lang} />
      <span className="k-tag-alias-acts">
        <button type="button" className="k-btn is-sm" onClick={onClose}>
          <span className="k-label">{t("alias.done")}</span>
        </button>
        <button type="button" className="k-btn is-sm is-primary" disabled={!draft.trim()} onClick={add}>
          <span className="k-label">{t("alias.add")}</span>
        </button>
      </span>
    </div>
  );
}
