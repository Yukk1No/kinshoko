import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { EagleTagMapping } from "../bindings/EagleTagMapping";
import type { MappedExternal } from "../bindings/MappedExternal";
import type { UnmatchedEagleTag } from "../bindings/UnmatchedEagleTag";
import { eagleTagMapping, errorText, externalSuggestions, mapTagExternal } from "../ipc";
import { TagMarks, tagName } from "../search/SearchBox";
import { useUiLang } from "../i18n";
import { Combobox, Highlight } from "../ui/Combobox";
import { DialogShell } from "../ui/DialogShell";
import { Name } from "../ui/Name";

const SUGGESTIONS = 8;

type Props = {
  /** 对话框开着时才读取标签对应；每次打开都重新读取。 */
  open?: boolean;
  libraryId: string;
  onClose: () => void;
};

type Done = { name: string; mapped: MappedExternal };

/** 外部名称的候选：匹配的字标出来。 */
export const externalOptions = (names: string[], query: string) =>
  names.map((external) => ({ id: external, label: <Highlight text={external} query={query} /> }));

/** 一个没对上的标签：输入外部名称补上对应，或跳过。 */
function UnmatchedRow({
  item,
  onMapped,
  onSkip,
  onError,
  libraryId,
}: {
  item: UnmatchedEagleTag;
  libraryId: string;
  onMapped: (mapped: MappedExternal) => void;
  onSkip: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation("importing", { keyPrefix: "tagStep" });
  const name = tagName(item.tag);
  const [draft, setDraft] = useState(item.candidates[0] ?? "");
  const [suggestions, setSuggestions] = useState<string[]>(item.candidates);
  const [busy, setBusy] = useState(false);

  const change = (text: string) => {
    setDraft(text);
    if (!text.trim()) {
      setSuggestions(item.candidates);
      return;
    }
    externalSuggestions(text, SUGGESTIONS).then(setSuggestions, () => {});
  };
  const submit = async (external = draft.trim()) => {
    if (!external) return;
    setBusy(true);
    try {
      onMapped(await mapTagExternal(libraryId, item.tag.id, external));
    } catch (error) {
      onError(t("mapFailed", { name, error: errorText(error) }));
      setBusy(false);
    }
  };

  return (
    <li className="eagle-tag-row">
      <div className="eagle-tag-info">
        <span className="eagle-tag-source k-parts">
          <span className="eagle-tag-name">
            <Name>{name}</Name>
            <TagMarks tag={item.tag} />
          </span>
          <span className="eagle-tag-count">{t("count", { count: item.count })}</span>
        </span>
        {/* 还要画师选的提示用强调色；已处理的说明（并入、补上）用次要色。 */}
        {item.candidates.length > 1 && <span className="import-report-reason eagle-tag-pending">{t("ambiguous")}</span>}
      </div>
      <div className="eagle-tag-controls">
        <Combobox
          label={t("externalLabel", { name })}
          placeholder={t("placeholder")}
          // 框里已预填第一个候选；箭头提示还有别的，选中候选就直接补上，不必再点“补上”。
          toggleLabel={item.candidates.length > 1 ? t("candidatesLabel", { name }) : undefined}
          value={draft}
          disabled={busy}
          autoHighlight={false}
          options={externalOptions(suggestions, draft)}
          onValueChange={change}
          onSelect={(option) => {
            setDraft(option.id);
            void submit(option.id);
          }}
          // 有高亮的候选时 Enter 由 Combobox 选它；没有时按输入的名称补上。
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.currentTarget.getAttribute("aria-activedescendant")) void submit();
          }}
        />
        <button
          type="button"
          className="k-btn is-sm"
          aria-label={t("mapLabel", { name })}
          disabled={busy || !draft.trim()}
          onClick={() => void submit()}
        >
          {t("map")}
        </button>
        <button
          type="button"
          className="k-btn is-quiet is-sm"
          aria-label={t("skipLabel", { name })}
          disabled={busy}
          onClick={onSkip}
        >
          <span className="k-label">{t("skip")}</span>
        </button>
      </div>
    </li>
  );
}

/**
 * 迁入向导“标签的外部对应”：Eagle 标签迁入后按名称与翻译表自动匹配外部对应，列出没对上的，
 * 画师可以逐个补上或跳过。跳过的标签早已照常迁入，只是不参与内置近似对应表。
 * 外部对应已属于库内另一个标签（例如打标模型先建了“蓝瞳”）的 Eagle 标签并入那个标签，单独列出（#217）。
 * 它是一个对话框：标题在左上，匹配结果作说明，“全部跳过 / 完成”在底栏右下，旁边说明跳过也会保留标签。
 */
export function EagleTagStep({ open = true, libraryId, onClose }: Props) {
  const lang = useUiLang();
  const { t } = useTranslation("importing", { keyPrefix: "tagStep" });
  const [mapping, setMapping] = useState<EagleTagMapping | null>(null);
  const [remaining, setRemaining] = useState<UnmatchedEagleTag[]>([]);
  const [done, setDone] = useState<Done[]>([]);
  const [error, setError] = useState<string | null>(null);
  // 关上时内容留着，缩回去的是整个对话框；再打开时先清掉上一次的结果。
  const [shown, setShown] = useState(open);
  if (open !== shown) {
    setShown(open);
    if (open) {
      setMapping(null);
      setRemaining([]);
      setDone([]);
      setError(null);
    }
  }

  useEffect(() => {
    if (!open) return;
    let alive = true;
    eagleTagMapping(libraryId, lang).then(
      (value) => {
        if (!alive) return;
        setMapping(value);
        setRemaining(value.unmatched);
      },
      (e) => alive && setError(t("matchFailed", { error: errorText(e) })),
    );
    return () => {
      alive = false;
    };
  }, [open, libraryId, lang, t]);

  const drop = (id: string) => setRemaining((rows) => rows.filter((r) => r.tag.id !== id));
  const merged = mapping?.matched.filter((m) => m.mergedInto) ?? [];

  return (
    <DialogShell
      open={open}
      purpose="form"
      title={t("title")}
      description={mapping ? t("summary", { matched: mapping.matched.length, remaining: remaining.length }) : undefined}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      className="k-import-dialog is-wide eagle-tag-step"
      autoHeight
      footer={
        <>
          {remaining.length > 0 && <span className="k-description">{t("skipKeeps")}</span>}
          <span className="k-grow" />
          <button type="button" className="k-btn is-primary" onClick={onClose}>
            <span className="k-label">{remaining.length ? t("skipAll") : t("done")}</span>
          </button>
        </>
      }
    >
      {mapping && mapping.vocabularySize === 0 && <p>{t("noVocabulary")}</p>}
      {error && (
        <p className="k-error-text" role="alert">
          {error}
        </p>
      )}
      {merged.length > 0 && (
        <ul aria-label={t("mergedLabel")}>
          {merged.map((m) => (
            <li key={m.tag.id}>
              <span>{t("mergedInto", { tag: tagName(m.tag), into: m.mergedInto ? tagName(m.mergedInto) : "" })}</span>
              <span className="import-report-reason">{t("mergedReason")}</span>
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 && (
        <ul aria-label={t("mappedLabel")}>
          {done.map((d) => (
            <li key={d.name}>
              <span>
                {d.name} → {d.mapped.external}
              </span>
              {d.mapped.mergedInto && <span className="import-report-reason">{t("mappedMerged")}</span>}
              {!d.mapped.known && <span className="import-report-reason">{t("unknown")}</span>}
            </li>
          ))}
        </ul>
      )}
      {remaining.length > 0 && (
        <ul className="eagle-tag-rows" aria-label={t("unmatchedLabel")}>
          {remaining.map((item) => (
            <UnmatchedRow
              key={item.tag.id}
              item={item}
              libraryId={libraryId}
              onError={setError}
              onSkip={() => drop(item.tag.id)}
              onMapped={(mapped) => {
                setError(null);
                setDone((d) => [...d, { name: tagName(item.tag), mapped }]);
                drop(item.tag.id);
              }}
            />
          ))}
        </ul>
      )}
    </DialogShell>
  );
}
