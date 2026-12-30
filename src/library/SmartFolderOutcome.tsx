// 智能文件夹对话框的下半部分：还没写条件时是这个范围里的常用标签，写了以后是一行状态（现在几张、以后怎样）加一排图。
import { useMemo, useRef } from "react";
import { InboxArrowDown } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import type { Condition } from "../bindings/Condition";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SearchInput } from "../bindings/SearchInput";
import type { TagLabel } from "../bindings/TagLabel";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { i18n, useUiLang } from "../i18n";
import { errorText, isLensChanged, thumbnailUrl } from "../ipc";
import type { MirrorSnapshot } from "../ipc/backendMirror";
import { useBackendMirror, useBackendMirrors, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { ratingName, tagName } from "../search/tagLabel";
import { resolvedTerm } from "../search/termResolution";
import {
  commonTagsKey,
  commonTagsMirror,
  smartFolderPreviewKey,
  smartFolderPreviewMirror,
} from "../state/smartFolders";
import { useTaggingStatus } from "../tagging/useTaggingStatus";
import { Name } from "../ui/Name";
import { cardThumbnail } from "../wall/thumbnailTier";

const NO_CONDITIONS: ConditionTree = { conditions: [] };
/** 预览一排最多几格；超出时末格写“+N”。 */
const GALLERY = 6;

/** 收图范围是哪一种、叫什么：常用标签的标题与自动收图那一句按它说。 */
export type OutcomeRange = { kind: "library" | "folder" | "smartFolder"; name: string };
/** 一张也没有时最多试着去掉几个条件。 */
const MOST_REMOVALS = 6;
// 先用占位符拆开译文，再放入用户的名字。张数在中文里靠后，在英文里靠前。
const NAME_SLOT = "\uFFFC";

/**
 * 新的一份还在路上时先留着上一份；`keep` 为假时放下。`lens` 是安全模式的视角：换了就立即放下，
 * 打开安全模式后，之前读到的图和标签名不能还留在屏幕上。
 */
export function useHeld<T>(value: T | null, keep: boolean, lens: string): T | null {
  const last = useRef({ lens, value });
  if (!keep) last.current = { lens, value: null };
  else if (value !== null || last.current.lens !== lens) last.current = { lens, value };
  return last.current.value;
}

// 只在同名标签跨类别时沿用条件框的类别前缀。同类同名仍按各自的 id 选择。
function tagNames(tags: TagLabel[]) {
  const byName = Map.groupBy(tags, (tag) => tag.name);
  return (tag: TagLabel) =>
    byName.get(tag.name)?.some((other) => other.namespace !== tag.namespace) ? tagName(tag) : tag.name;
}

/** 一个条件写成名称：标签、文字、分级照原样，几项任一用顿号隔开；文件夹、日期这类项写不成时为 null。 */
export function conditionName(input: SearchInput["conditions"][number], resolved: Condition | undefined) {
  return conditionText(input, resolved, (tag) => tag.name);
}

function conditionText(
  input: SearchInput["conditions"][number],
  resolved: Condition | undefined,
  label: typeof tagName,
) {
  const names = input.any.flatMap((item) => {
    if (item.kind === "text") return [item.text];
    const term = resolved && resolvedTerm(resolved, item);
    if (term?.kind === "tag") return [label(term.tag)];
    if (term?.kind === "rating") return [ratingName(term.rating)];
    return [];
  });
  return names.length > 0 ? names.join(i18n.t("search:listSeparator")) : null;
}

function Thumb({ card, px }: { card: WorkspaceCard; px: number }) {
  return (
    <span
      className="smart-folder-thumb"
      style={card.placeholder ? { backgroundImage: `url("${card.placeholder}")` } : undefined}
    >
      <img
        src={thumbnailUrl(cardThumbnail(card, px))}
        alt=""
        crossOrigin="anonymous"
        decoding="async"
        draggable={false}
      />
    </span>
  );
}

/** 一张也没有时：去掉哪个条件就有图。仍是 0 张、或还没读到的不出现；几个一起读不到时原因只说一次。 */
function Removals({
  scope,
  tree,
  input,
  safe,
  generation,
  onRemove,
  onError,
}: {
  scope: WorkspaceScope;
  tree: ConditionTree;
  input: SearchInput;
  safe: boolean;
  generation: number;
  onRemove: (condition: number) => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  // 键照内容比较：每次渲染的 `scope` 是新对象，键没变就不重新订阅。
  const wanted = JSON.stringify(
    tree.conditions
      .slice(0, MOST_REMOVALS)
      .map((_, at) =>
        smartFolderPreviewKey(scope, { conditions: tree.conditions.filter((_, i) => i !== at) }, safe, generation),
      ),
  );
  const keys = useMemo(() => JSON.parse(wanted) as string[], [wanted]);
  const found = useBackendMirrors(smartFolderPreviewMirror, keys);
  const failures: unknown[] = found.flatMap(({ error }) => (error === null || isLensChanged(error) ? [] : [error]));
  const told = useRef<unknown>(null);
  if (!failures.includes(told.current)) told.current = failures[0] ?? null;
  useMirrorErrorReport(told.current, onError);
  const label = tagNames(
    tree.conditions.flatMap(({ any }) => any.flatMap((term) => (term.kind === "tag" ? [term.tag] : []))),
  );
  return (
    <div className="smart-folder-removals">
      {found.map(({ value }, at) => {
        const condition = input.conditions[at];
        if (!value?.total || !condition) return null;
        const name = conditionText(condition, tree.conditions[at], label);
        const [before, after] =
          name === null
            ? [t("withoutNth", { nth: at + 1, count: value.total }), ""]
            : t("without", { name: NAME_SLOT, count: value.total }).split(NAME_SLOT);
        return (
          <button
            key={keys[at]}
            type="button"
            className="k-btn is-quiet is-sm"
            aria-label={name === null ? undefined : `${before}${name}${after}`}
            onClick={() => onRemove(at)}
          >
            <span className="k-label">
              {before}
              {name !== null && <Name>{name}</Name>}
              {after}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 还没写条件：这个范围里常见的标签，看着图挑。没有标签、或读不到时不列；读不到的原因另说一次。 */
function CommonTags({
  scope,
  range,
  exact,
  safe,
  generation,
  enabled,
  onTag,
  onError,
}: {
  scope: WorkspaceScope;
  range: OutcomeRange;
  exact: boolean;
  safe: boolean;
  generation: number;
  enabled: boolean;
  onTag: (id: string) => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const key = commonTagsKey(scope, useUiLang(), exact, safe, generation);
  const { value: tags, error } = useBackendMirror(commonTagsMirror, key, enabled);
  useMirrorErrorReport(error, onError, isLensChanged);
  if (error || !tags?.length) return <section className="smart-folder-outcome" data-none={tags ? "" : undefined} />;
  const label = tagNames(tags.map(({ tag }) => tag));
  return (
    <section className="smart-folder-outcome">
      <h3 className="k-section-label smart-folder-heading">
        {range.kind === "library" ? t("commonWhole") : t("commonIn", { name: range.name })}
        {range.kind === "folder" && <span className="smart-folder-heading-note">{t("children")}</span>}
      </h3>
      <ul className="smart-folder-tags">
        {tags.map(({ tag, count, cards }) => (
          <li key={tag.id}>
            <button type="button" className="smart-folder-tag" onClick={() => onTag(tag.id)}>
              <span className="smart-folder-tag-cards" aria-hidden="true">
                {cards.map((card) => (
                  <Thumb key={card.id} card={card} px={128} />
                ))}
              </span>
              <span className="smart-folder-tag-name">{label(tag)}</span>{" "}
              <span className="k-description smart-folder-tag-count">{t("tagCount", { count })}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 局部范围一张也没有：整个图库里有几张。有的时候给一个切过去的按钮；也是 0 张时不出现，读不到时说一次原因。 */
function Rescue({
  scope,
  tree,
  safe,
  generation,
  onUse,
  onError,
}: {
  scope: WorkspaceScope;
  tree: ConditionTree;
  safe: boolean;
  generation: number;
  onUse: () => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const { value, error } = useBackendMirror(
    smartFolderPreviewMirror,
    smartFolderPreviewKey(scope, tree, safe, generation),
  );
  useMirrorErrorReport(error, onError, isLensChanged);
  if (error || !value?.total) return null;
  return (
    <button type="button" className="k-btn is-sm smart-folder-rescue" onClick={onUse}>
      <span className="k-label">{t("rescue", { count: value.total })}</span>
    </button>
  );
}

export function SmartFolderOutcome({
  libraryId,
  scope,
  generation,
  range,
  whole,
  input,
  tree,
  saved,
  safe,
  open,
  onTag,
  onRemove,
  onError,
}: {
  libraryId: string;
  scope: WorkspaceScope;
  generation: number;
  range: OutcomeRange;
  /** 范围不是整个图库时：整个图库的浏览范围与切过去的动作，0 张时用来救场。 */
  whole: { scope: WorkspaceScope; use: () => void } | null;
  input: SearchInput;
  /** 现在的条件解析成的条件树。 */
  tree: MirrorSnapshot<ConditionTree>;
  /** 正在编辑的那个；`unchanged` 时条件和范围都还是保存的样子。 */
  saved: { id: string; unchanged: boolean } | null;
  safe: boolean;
  open: boolean;
  onTag: (id: string) => void;
  onRemove: (condition: number) => void;
  /** 常用标签、去掉条件后的张数读取失败；条件和预览的读取失败写在预览的位置。 */
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const tagging = useTaggingStatus();
  const searching = input.conditions.length > 0;
  const own: WorkspaceScope = { kind: "smartFolder", libraryId, id: saved?.id ?? "" };
  const ownKey = smartFolderPreviewKey(own, NO_CONDITIONS, safe, generation);
  const before = useBackendMirror(smartFolderPreviewMirror, ownKey, open && saved !== null);
  const now = useBackendMirror(
    smartFolderPreviewMirror,
    smartFolderPreviewKey(scope, tree.value ?? NO_CONDITIONS, safe, generation),
    open && searching && tree.value !== null && !saved?.unchanged,
  );
  const preview = saved?.unchanged ? before : now;
  const cards =
    useHeld(preview.value, searching && !preview.error && !tree.error, `${safe} ${generation}`)?.cards ?? [];

  if (!searching)
    return (
      <CommonTags
        scope={scope}
        range={range}
        exact={input.exact}
        safe={safe}
        generation={generation}
        enabled={open}
        onTag={onTag}
        onError={onError}
      />
    );

  const count = preview.error || tree.error ? undefined : preview.value?.total;
  const changed = saved && !saved.unchanged && before.value !== null && count !== undefined;
  const failure =
    [tree.error, preview.error, saved && before.error].find((e) => e !== null && !isLensChanged(e)) ?? null;
  const remaining = tagging?.state === "running" ? tagging.remaining : 0;
  const auto =
    range.kind === "library"
      ? t("autoWhole")
      : t(range.kind === "folder" ? "autoFolder" : "autoSmart", { name: range.name });
  // 一排最多 GALLERY 格；还有更多时末格盖一层“+N”。
  const total = count ?? cards.length;
  const shown = cards.slice(0, GALLERY);
  const more = total > shown.length ? total - (shown.length - 1) : 0;
  return (
    <section className="smart-folder-outcome" aria-busy={count === undefined && failure === null}>
      <div className="smart-folder-status">
        <span className="smart-folder-count" role="status">
          {failure
            ? t("unreadable")
            : count === 0
              ? whole
                ? t("emptyHere")
                : t("emptyAll")
              : count === undefined
                ? t("matchLoading")
                : changed
                  ? t("matchChange", { before: before.value!.total, count })
                  : t("match", { count })}
        </span>
        {count !== 0 && (
          <span className="k-description smart-folder-auto">
            <InboxArrowDown size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            {auto}
          </span>
        )}
      </div>
      {remaining > 0 && <p className="k-description">{t("tagging", { count: remaining })}</p>}
      {failure !== null && (
        <p className="k-error-text" role="alert">
          {t("readFailed", { error: errorText(failure) })}
        </p>
      )}
      {count === 0 ? (
        <>
          {whole && tree.value !== null && (
            <Rescue
              scope={whole.scope}
              tree={tree.value}
              safe={safe}
              generation={generation}
              onUse={whole.use}
              onError={onError}
            />
          )}
          {input.conditions.length > 1 && tree.value !== null && (
            <Removals
              scope={scope}
              tree={tree.value}
              input={input}
              safe={safe}
              generation={generation}
              onRemove={onRemove}
              onError={onError}
            />
          )}
        </>
      ) : (
        <div className="smart-folder-cards" aria-hidden="true">
          {shown.map((card, at) => (
            <span key={card.id} className="smart-folder-card">
              <Thumb card={card} px={192} />
              {more > 0 && at === shown.length - 1 && (
                <span className="smart-folder-more">{t("moreCards", { count: more })}</span>
              )}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
