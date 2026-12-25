import { InspectorTags } from "../shell/InspectorDetails";
import { use, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TagEdit } from "../bindings/TagEdit";
import type { TagLabel } from "../bindings/TagLabel";
import type { TagNamespace } from "../bindings/TagNamespace";
import type { ImageTag } from "../bindings/ImageTag";
import type { TagRef } from "../bindings/TagRef";
import type { SelectionTag } from "../bindings/SelectionTag";
import { editTags } from "../ipc";
import { useImageTags } from "./imageTagsMirror";
import { TagMarks, tagName } from "../search/SearchBox";
import { LIMIT, useCandidateState } from "../search/useCandidates";
import { useUiLang } from "../i18n";
import { tagOption } from "../search/tagOptions";
import { Combobox, type ComboboxOption } from "../ui/Combobox";
import { chipBand, TagChip } from "../tags/TagChip";
import { UntranslatedRename } from "../tags/UntranslatedRename";
import { useTagDisplay } from "../tags/TagDisplayContext";
import { useCanActOnSelection } from "../wall/SelectionActionGate";
import { AtSign, Ban, Check, ChevronDown, Plus, Sparkles, Undo2 } from "kubai-icons-react/line";
import { Tip } from "../ui/Tip";
import { EmptyState } from "../ui/EmptyState";
import { PartialTags, SharedTags } from "./SharedTags";
import { AliasEditor } from "./TagAliasEditor";
import { decisionOf, groupByStanding, NAMESPACES, ordered, parseTyped } from "./tagPanelInput";
import { foldLevels, useTagFold } from "./tagFold";
import { tagFind, TagSearchContext } from "./tagSearch";

export { AliasEditor } from "./TagAliasEditor";
export { parseTyped } from "./tagPanelInput";

type Props = {
  libraryId: string;
  /** 选中的参考图；只有一张时列出它的标签。 */
  ids: string[];
  frozen?: { count: number; revision: string; edit: (edits: TagEdit[]) => Promise<void> };
  /** 浏览视角：安全模式是否开启（候选按它取得）。 */
  safe: boolean;
  /** 词表代次（词表、图片或安全模式变化时递增）：重新取得标签、别名与候选。 */
  generation: number;
  onError: (error: unknown) => void;
  /** 只选一张时：没有作者标签的图用文件名当标题。 */
  title?: string;
  /** 选中几张时每个标签有几张：每张都有的和部分图片有的分开列。 */
  tallies?: SelectionTag[];
  /** 选中几张时写入成功后调用：张数要重新读。 */
  onEdited?: () => void;
  /** 只选一张时标题行尾的按钮（钉住与加入参考组）。 */
  actions?: ReactNode;
  /** 排在作者、角色、作品之后、一般标签之前的内容（尺寸与色卡）。 */
  children?: ReactNode;
};

/** 一级标签（#518）：作者是标题，角色与作品排在下面一行；其余是一般标签，留在“标签”区。 */
const PRIMARY: TagNamespace[] = ["artist", "character", "work"];
/** 写了类别前缀时取多少个候选再按类别筛（后端只按名称截断）。 */
const PREFIXED_POOL = 500;

const byId = (tag: TagLabel): TagRef => ({ kind: "id", id: tag.id });

/**
 * 选中参考图的标签（#51）：只选一张时列出有效标签及出处、被否决的标签，可以确认、否决或清除
 * 人工标签决定，给标签加别名；选几张都能按命名空间与名称（或别名）一次添加、否决或清除。
 * 人工标签决定优先于来源事实，重新打标或重新迁入不会覆盖。
 */
export function TagPanel({
  libraryId,
  ids,
  frozen,
  safe,
  generation,
  onError,
  title,
  tallies,
  onEdited,
  actions,
  children,
}: Props) {
  const { t } = useTranslation("tags");
  const canActOnSelection = useCanActOnSelection();
  const count = frozen?.count ?? ids.length;
  const single = !frozen && ids.length === 1 ? ids[0] : null;
  const [aliasFor, setAliasFor] = useState<TagLabel | null>(null);
  const [namespace, setNamespace] = useState<TagNamespace>("general");
  const [text, setText] = useState("");
  const [refresh, setRefresh] = useState(0);
  // 展开后换图也保持展开：连着核对标签时不用每张点一次。
  const [unfolded, setUnfolded] = useState(false);
  const foldBox = useRef<HTMLDivElement>(null);
  const display = useTagDisplay();
  const tagSearch = use(TagSearchContext);
  const identityKey = JSON.stringify([libraryId, frozen?.revision ?? ids, safe, generation]);
  const currentKey = useRef(identityKey);
  currentKey.current = identityKey;
  useEffect(() => {
    currentKey.current = identityKey;
    return () => {
      currentKey.current = "";
    };
  }, [identityKey]);
  const lang = useUiLang();
  // 标签读取收口到镜像（#780）：订阅、重读、防闪烁与失败上报都在 useImageTags 里。
  const { tags, identities, stale, failed } = useImageTags(
    libraryId,
    single,
    identityKey,
    safe,
    generation,
    refresh,
    lang,
    onError,
  );

  // 换了选中的图，别名编辑跟着关掉。在渲染中比较，换图的这一帧就不显示上一张的编辑。
  const [aliasImage, setAliasImage] = useState(single);
  if (aliasImage !== single) {
    setAliasImage(single);
    setAliasFor(null);
  }

  const edit = (edits: TagEdit[]) =>
    (frozen ? frozen.edit(edits) : editTags(libraryId, ids, edits)).then(
      () => {
        if (currentKey.current !== identityKey) return;
        setRefresh((n) => n + 1);
        onEdited?.();
      },
      (e) => {
        if (currentKey.current === identityKey) onError(e);
      },
    );

  // 写了类别前缀的按前缀，否则按新建项上选的类别。
  const parsed = parseTyped(text, (value) => t(`namespace.${value}`));
  const kind = parsed.namespace ?? namespace;
  const typed = (): TagRef | null => (parsed.name ? { kind: "named", namespace: kind, name: parsed.name, lang } : null);
  const decide = (kind: TagEdit["kind"], tag: TagRef | TagRef[] | null = typed()) => {
    if (!tag || !canActOnSelection()) return;
    setText("");
    // 新建项上选的类别只管这一次。
    setNamespace("general");
    void edit([tag].flat().map((ref) => ({ kind, tag: ref })));
  };

  // 名称偏好保存后重读标签（词表变化事件也会让代次递增）。
  const renamed = () => {
    if (currentKey.current === identityKey) setRefresh((n) => n + 1);
  };
  const renameFor = (tag: TagLabel) => {
    const identity = identities.find((entry) => entry.localTagId === tag.id);
    return identity && { catalogId: identity.catalogId, onSaved: renamed };
  };

  // 添加标签的候选：已经有的标签不列；最后是新建项，输入的正是某个标签的名称或别名时不给。
  const query = parsed.name;
  const has = new Set(single ? tags?.tags.map((entry) => entry.tag.id) : []);
  const keepKind = (c: { tag: TagLabel }) => parsed.namespace === null || c.tag.namespace === parsed.namespace;
  // 已经有的标签之后要去掉：多取这么多个，去掉后仍能列满。写了类别前缀时，候选在截断之后才按类别筛，
  // 排在前面的别的类别会把这个类别挤掉：多取一大截再筛。
  const { list: candidates, ready } = useCandidateState(
    { libraryId, safe, generation, picking: true },
    query,
    undefined,
    parsed.namespace ? PREFIXED_POOL : LIMIT + has.size,
  );
  const found = candidates.filter((c) => !has.has(c.tag.id) && keepKind(c)).slice(0, LIMIT);
  const exact = candidates.some((c) => c.tag.namespace === kind && (c.tag.name === query || c.via === query));
  // 候选行尾：排除；选了几张时还有改回自动（单张的已有标签在标签自己的浮层里改回）。悬停“排除”时名称划掉，示意结果。
  const rowActions = (tag: TagLabel) => {
    const name = tagName(tag);
    return (
      <>
        <Tip label={t("panel.reject")} keys="Alt+Enter">
          <button
            type="button"
            tabIndex={-1}
            className="k-option-act is-reject"
            aria-label={t("panel.rejectLabel", { name })}
            aria-keyshortcuts="Alt+Enter"
            onClick={() => decide("reject", byId(tag))}
            data-kubai-trigger
          >
            <Ban size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
        {count > 1 && (
          <Tip label={t("panel.revert")} keys="Shift+Enter">
            <button
              type="button"
              tabIndex={-1}
              className="k-option-act"
              aria-label={t("panel.clearLabel", { name })}
              aria-keyshortcuts="Shift+Enter"
              onClick={() => decide("clear", byId(tag))}
              data-kubai-trigger
            >
              <Undo2 size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
            </button>
          </Tip>
        )}
      </>
    );
  };
  // 新建项行尾：选类别。写了类别前缀时点别的类别，去掉前缀改用点的那个。
  // 选了几张时末尾还有改回自动：在所有图上都被排除的标签不在候选里（候选只列有图的），只能按输入的名称改回。
  const kindPicker = (
    <>
      <span className="k-tag-kinds" role="radiogroup" aria-label={t("panel.namespaceLabel")}>
        {NAMESPACES.map((value) => (
          <button
            key={value}
            type="button"
            tabIndex={-1}
            role="radio"
            aria-checked={value === kind}
            className="k-tag-kind"
            onClick={() => {
              if (parsed.namespace) setText(query);
              setNamespace(value);
            }}
          >
            <span className="k-label">{t(`namespaceOption.${value}`)}</span>
          </button>
        ))}
      </span>
      {count > 1 && (
        <Tip label={t("panel.revert")} keys="Shift+Enter">
          <button
            type="button"
            tabIndex={-1}
            className="k-option-act k-tag-kinds-clear"
            aria-label={t("panel.clearLabel", { name: query })}
            aria-keyshortcuts="Shift+Enter"
            onClick={() => decide("clear")}
            data-kubai-trigger
          >
            <Undo2 size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
      )}
    </>
  );
  const addOptions: (ComboboxOption & { tag: TagLabel | null })[] = found.map((c) => ({
    ...tagOption(c, query),
    actions: rowActions(c.tag),
  }));
  if (query && ready && !exact)
    addOptions.push({
      id: "create",
      create: true,
      tag: null,
      label: t("panel.create", { name: query }),
      actions: kindPicker,
    });
  const chip = ({ tag, origins }: ImageTag, meter: boolean, bare = false) => {
    const manual = origins.some((o) => o.kind === "manual");
    const name = tagName(tag);
    const unified = identities.filter((identity) => identity.localTagId === tag.id);
    // 属性表里的作者、角色、作品（Q94）：点名称到全部图片查这个标签。
    const catalogIds = unified.map((identity) => identity.catalogId);
    const find = bare ? tagFind(tagSearch, libraryId, single, catalogIds, t("panel.findLabel", { name })) : undefined;
    return (
      <TagChip
        key={tag.id}
        tag={tag}
        origins={origins}
        meter={meter}
        bare={bare}
        find={find}
        rename={renameFor(tag)}
        notes={unified.map((identity) => t("panel.unifiedAs", { name: tagName(identity.tag) }))}
        actions={
          <>
            {manual ? (
              <button
                type="button"
                className="k-tag-tip-btn"
                aria-label={t("panel.clearLabel", { name })}
                onClick={() => decide("clear", byId(tag))}
                data-kubai-trigger
              >
                <Undo2 size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
                <span className="k-label">{t("panel.revert")}</span>
              </button>
            ) : (
              <button
                type="button"
                className="k-tag-tip-btn"
                aria-label={t("panel.keepLabel", { name })}
                onClick={() => decide("add", byId(tag))}
                data-kubai-trigger
              >
                <Check size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
                <span className="k-label">{t("panel.keep")}</span>
              </button>
            )}
            <button
              type="button"
              className="k-tag-tip-btn"
              aria-label={t("panel.rejectLabel", { name })}
              onClick={() => decide("reject", byId(tag))}
              data-kubai-trigger
            >
              <Ban size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
              <span className="k-label">{t("panel.reject")}</span>
            </button>
            <button
              type="button"
              className="k-tag-tip-btn"
              aria-label={t("panel.aliasesLabel", { name })}
              onClick={() => setAliasFor(tag)}
              data-kubai-trigger
            >
              <AtSign size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
              <span className="k-label">{t("panel.aliases")}</span>
            </button>
          </>
        }
      />
    );
  };
  // 每张都有的标签：浮层里的两个动作都作用于选中的每一张。
  const sharedChip = ({ tag, localIds }: SelectionTag) => {
    const refs = localIds.map((id): TagRef => ({ kind: "id", id }));
    const name = tagName(tag);
    return (
      <TagChip
        key={tag.id}
        tag={tag}
        origins={[]}
        actions={
          <>
            <button
              type="button"
              className="k-tag-tip-btn"
              aria-label={t("panel.clearLabel", { name })}
              onClick={() => decide("clear", refs)}
              data-kubai-trigger
            >
              <Undo2 size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
              <span className="k-label">{t("panel.revert")}</span>
            </button>
            <button
              type="button"
              className="k-tag-tip-btn"
              aria-label={t("panel.rejectLabel", { name })}
              onClick={() => decide("reject", refs)}
              data-kubai-trigger
            >
              <Ban size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
              <span className="k-label">{t("panel.reject")}</span>
            </button>
          </>
        }
      />
    );
  };
  // 作者、角色、作品排在上面，一般标签留在标签区。
  const all = tags?.tags ?? [];
  const general = all.filter((entry) => entry.tag.namespace === "general");
  const primary = PRIMARY.map((value) => ({
    namespace: value,
    tags: ordered(all.filter((entry) => entry.tag.namespace === value)),
  })).filter((row) => row.tags.length > 0);
  const grouped = display.style === "grouped";
  const groups = groupByStanding(general);
  const last = groups.at(-1);
  // 地方不够时先收紧间距，再整档收起低可信、中可信的标签；分档按画师在设置里定的界线。
  const inBand = (band: string) => general.filter((entry) => chipBand(entry.origins, display) === band).length;
  const [low, mid] = single ? [inBand("low"), inBand("mid")] : [0, 0];
  const excluded = single ? (tags?.rejected.length ?? 0) : 0;
  const levels = foldLevels({ low, mid, excluded });
  const { tight, fold } = useTagFold(foldBox, single !== null, levels, tags);
  const open = unfolded && fold > 0;
  // 有得收就一直在页面里，全部放出时藏着：量各档高度时才算得进它自己占的地方。只剩已排除的标签时不在列表里。
  const Slot = general.length > 0 ? "li" : "div";
  const more = levels.length > 1 && (
    <Slot key="more" className="insp-more-slot" hidden={fold === 0}>
      <button
        type="button"
        className="insp-more"
        aria-expanded={open}
        onClick={() => setUnfolded(!open)}
        data-kubai-trigger
      >
        <span className="k-label">
          {open
            ? t("panel.fold.less")
            : fold === 2
              ? t("panel.fold.midLow", { count: low + mid })
              : low > 0
                ? t("panel.fold.low", { count: low })
                : t("panel.fold.excluded", { count: excluded })}
        </span>
        <ChevronDown size={12} aria-hidden="true" trigger="none" strokeWidth={2} />
      </button>
    </Slot>
  );
  const heading = (
    <>
      {title && (tags || failed) && !all.some((entry) => entry.tag.namespace === "artist") && (
        <h2 className="insp-file-name">{title}</h2>
      )}
      {primary.length > 0 && (
        <dl className="insp-props k-tags">
          {primary.map((row) => (
            <div key={row.namespace} className="insp-prop" data-namespace={row.namespace}>
              <dt>{t(`namespaceOption.${row.namespace}`)}</dt>
              <dd>
                <ul
                  className="tag-list k-tag-chips"
                  aria-label={t(`namespaceOption.${row.namespace}`)}
                  aria-busy={stale}
                  inert={stale}
                >
                  {row.tags.map((entry) => chip(entry, grouped, true))}
                </ul>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
  return (
    <>
      {single ? (
        <header className="insp-name">
          <div>{heading}</div>
          {actions}
        </header>
      ) : (
        heading
      )}
      {children}
      {/* aria-busy：这张图的标签还没读到，或还留着上一张的（src/perf/inspector.ts 靠它判断面板显示完了）。 */}
      <InspectorTags busy={single !== null && (tags === null || stale)} quietTitle={single !== null || !!tallies}>
        {tallies && (
          <SharedTags
            tallies={tallies.filter((entry) => entry.count === count)}
            title={t("shared.all")}
            empty={t("shared.none")}
            chip={sharedChip}
          />
        )}
        {tags && (
          <div
            ref={foldBox}
            className="insp-fold"
            data-tight={tight ? "" : undefined}
            data-fold={fold}
            data-open={open || undefined}
          >
            {grouped && general.length > 0
              ? groups.map((group) => (
                  <div key={group.kind} className="k-tag-group">
                    <p className="k-tags-sub">
                      {group.kind === "model" && (
                        <Sparkles size={12} aria-hidden="true" trigger="none" strokeWidth={2} />
                      )}
                      {t(`panel.group.${group.kind}`)}
                    </p>
                    <ul
                      className="tag-list k-tag-chips"
                      aria-label={t(`panel.group.${group.kind}`)}
                      aria-busy={stale}
                      inert={stale}
                    >
                      {group.tags.map((entry) => chip(entry, group.kind === "model"))}
                      {group === last && more}
                    </ul>
                  </div>
                ))
              : // 只有一级标签时不写“还没有标签”：上面的属性表里已经有了。
                (general.length > 0 || all.length === 0) && (
                  <ul className="tag-list k-tag-chips" aria-label={t("panel.active")} aria-busy={stale} inert={stale}>
                    {all.length === 0 && <EmptyState as="li" size="list" title={t("panel.empty")} />}
                    {ordered(general).map((entry) => chip(entry, false))}
                    {general.length > 0 && more}
                  </ul>
                )}
            {general.length === 0 && more}
            {tags.rejected.length > 0 && (
              <div className="insp-excluded">
                <p className="k-tags-sub">{t("panel.excluded")}</p>
                <ul
                  className="tag-list tag-list-rejected k-tag-chips"
                  aria-label={t("panel.excluded")}
                  aria-busy={stale}
                  inert={stale}
                >
                  {tags.rejected.map((tag) => {
                    const name = tagName(tag);
                    const rename = renameFor(tag);
                    // 已排除的标签：名称划掉，末尾的图标把它改回自动（与候选行尾的“改回自动”同一个图标）；悬停图标时划线先去掉，示意结果。
                    return (
                      <li key={tag.id} className="tag-row k-token is-26 is-tag-fill is-inspector is-rejected">
                        <span className="tag-name">{name}</span>
                        <TagMarks
                          tag={tag}
                          untranslated={
                            rename && (
                              <UntranslatedRename tag={tag} catalogId={rename.catalogId} onSaved={rename.onSaved} />
                            )
                          }
                        />
                        <Tip label={t("panel.revert")}>
                          <button
                            type="button"
                            className="k-token-action is-20 is-restore"
                            aria-label={t("panel.clearLabel", { name })}
                            onClick={() => decide("clear", byId(tag))}
                            data-kubai-trigger
                          >
                            <Undo2 size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
                          </button>
                        </Tip>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
        <div className="tag-add k-tag-add">
          <Combobox
            className="k-tag-field"
            label={t("panel.field")}
            placeholder={t("panel.placeholder")}
            value={text}
            leading={<Plus size={16} aria-hidden="true" trigger="none" strokeWidth={1.75} />}
            options={addOptions}
            empty={query && ready && found.length === 0 ? t("panel.noMatch") : undefined}
            onValueChange={setText}
            onSelect={(option, event) => decide(decisionOf(event), option.tag ? byId(option.tag) : typed())}
            onKeyDown={(e) => {
              // 候选还没到时，回车照样按输入的名称添加（Alt+回车排除，Shift+回车改回自动）。
              if (e.key === "Enter" && !ready) {
                e.preventDefault();
                decide(decisionOf(e));
              }
              if (e.key === "Escape") setText("");
            }}
          />
        </div>
        {tallies && <PartialTags tallies={tallies} total={count} onAdd={(tag) => decide("add", byId(tag))} />}
        {aliasFor && (
          <AliasEditor
            key={aliasFor.id}
            libraryId={libraryId}
            tag={aliasFor}
            generation={generation}
            onError={onError}
            onClose={() => setAliasFor(null)}
          />
        )}
      </InspectorTags>
    </>
  );
}
