// 智能文件夹对话框的下半部分：还没写条件时是这个位置里的常见标签，写了以后是现在有哪些图、以后会怎样。
import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Condition } from "../bindings/Condition";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { SearchInput } from "../bindings/SearchInput";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { i18n, useUiLang } from "../i18n";
import { errorText, isLensChanged, thumbnailUrl } from "../ipc";
import type { MirrorSnapshot } from "../ipc/backendMirror";
import { useBackendMirror, useBackendMirrors, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { ratingName } from "../search/tagLabel";
import { resolvedTerm } from "../search/termResolution";
import { SAFE_MODE_KEY, safeModeMirror } from "../state/settings";
import {
  commonTagsKey,
  commonTagsMirror,
  smartFolderPreviewKey,
  smartFolderPreviewMirror,
} from "../state/smartFolders";
import { useTaggingStatus } from "../tagging/useTaggingStatus";
import { cardThumbnail } from "../wall/thumbnailTier";
import type { SmartFolderLocation } from "./SmartFolderDialog";

const NO_CONDITIONS: ConditionTree = { conditions: [] };
/** 一张也没有时最多试着去掉几个条件。 */
const MOST_REMOVALS = 6;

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

/** 一个条件写成名称：标签、文字、分级照原样，几项任一用顿号隔开；文件夹、日期这类项写不成时为 null。 */
export function conditionName(input: SearchInput["conditions"][number], resolved: Condition | undefined) {
  const names = input.any.flatMap((item) => {
    if (item.kind === "text") return [item.text];
    const term = resolved && resolvedTerm(resolved, item);
    if (term?.kind === "tag") return [term.tag.name];
    if (term?.kind === "rating") return [ratingName(term.rating)];
    return [];
  });
  return names.length > 0 ? names.join(i18n.t("search:listSeparator")) : null;
}

/** 建好以后它在哪些图里找：上级智能文件夹的结果、所在文件夹连同子文件夹，或整个图库。 */
function placeScope(libraryId: string, { parent, folderId }: SmartFolderLocation): WorkspaceScope {
  if (parent) return { kind: "smartFolder", libraryId, id: parent };
  return { kind: "library", libraryId, scope: folderId ? { kind: "folderTree", id: folderId } : { kind: "all" } };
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
  return (
    <div className="smart-folder-removals">
      {found.map(({ value }, at) => {
        const condition = input.conditions[at];
        if (!value?.total || !condition) return null;
        const name = conditionName(condition, tree.conditions[at]);
        return (
          <button key={keys[at]} type="button" className="k-btn" onClick={() => onRemove(at)}>
            <span className="k-label">
              {name === null
                ? t("withoutNth", { nth: at + 1, count: value.total })
                : t("without", { name, count: value.total })}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 还没写条件：这个位置里常见的标签，看着图挑。没有标签、或读不到时不列；读不到的原因另说一次。 */
function CommonTags({
  scope,
  placeName,
  exact,
  safe,
  generation,
  enabled,
  onTag,
  onError,
}: {
  scope: WorkspaceScope;
  placeName: string;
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
  if (!tags?.length) return <section className="smart-folder-outcome" data-none={tags ? "" : undefined} />;
  return (
    <section className="smart-folder-outcome">
      <h3 className="k-section-label">{t("common", { place: placeName })}</h3>
      <ul className="smart-folder-tags">
        {tags.map(({ tag, count, cards }) => (
          <li key={tag.id}>
            <button type="button" className="smart-folder-tag" onClick={() => onTag(tag.id)}>
              <span className="smart-folder-tag-cards" aria-hidden="true">
                {cards.map((card) => (
                  <Thumb key={card.id} card={card} px={128} />
                ))}
              </span>
              <span className="smart-folder-tag-name">{tag.name}</span>{" "}
              <span className="k-description smart-folder-tag-count">{t("tagCount", { count })}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SmartFolderOutcome({
  libraryId,
  location,
  placeName,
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
  location: SmartFolderLocation;
  placeName: string;
  input: SearchInput;
  /** 现在的条件解析成的条件树。 */
  tree: MirrorSnapshot<ConditionTree>;
  /** 正在编辑的那个；`unchanged` 时条件和位置都还是保存的样子。 */
  saved: { id: string; unchanged: boolean } | null;
  safe: boolean;
  open: boolean;
  onTag: (id: string) => void;
  onRemove: (condition: number) => void;
  /** 常见标签、去掉条件后的张数读取失败；条件和预览的读取失败写在预览的位置。 */
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("library", { keyPrefix: "smartFolders.dialog" });
  const generation = useBackendMirror(safeModeMirror, SAFE_MODE_KEY).value?.generation ?? 0;
  const tagging = useTaggingStatus();
  const searching = input.conditions.length > 0;
  const scope = placeScope(libraryId, location);
  const own: WorkspaceScope = { kind: "smartFolder", libraryId, id: saved?.id ?? "" };
  const ownKey = smartFolderPreviewKey(own, NO_CONDITIONS, safe, generation);
  const before = useBackendMirror(smartFolderPreviewMirror, ownKey, open && saved !== null);
  const now = useBackendMirror(
    smartFolderPreviewMirror,
    smartFolderPreviewKey(scope, tree.value ?? NO_CONDITIONS, safe, generation),
    open && searching && tree.value !== null && !saved?.unchanged,
  );
  const preview = saved?.unchanged ? before : now;
  const cards = useHeld(preview.value, searching, `${safe} ${generation}`)?.cards ?? [];

  if (!searching)
    return (
      <CommonTags
        scope={scope}
        placeName={placeName}
        exact={input.exact}
        safe={safe}
        generation={generation}
        enabled={open}
        onTag={onTag}
        onError={onError}
      />
    );

  const count = preview.value?.total;
  const changed = saved && !saved.unchanged && before.value !== null && count !== undefined;
  const failure =
    [tree.error, preview.error, saved && before.error].find((e) => e !== null && !isLensChanged(e)) ?? null;
  const remaining = tagging?.state === "running" ? tagging.remaining : 0;
  return (
    <section className="smart-folder-outcome" aria-busy={count === undefined && failure === null}>
      <dl className="smart-folder-facts">
        <div>
          <dt className="k-section-label">{t("now")}</dt>
          <dd role="status">
            {count === undefined
              ? t("nowLoading", { place: placeName })
              : changed
                ? t("nowChange", { before: before.value!.total, count })
                : t("nowCount", { place: placeName, count })}
          </dd>
          {remaining > 0 && (
            <dd className="k-description smart-folder-fact-more">{t("tagging", { count: remaining })}</dd>
          )}
        </div>
        <div>
          <dt className="k-section-label">{t("later")}</dt>
          <dd>{t("laterAdded", { place: placeName })}</dd>
        </div>
      </dl>
      {failure !== null && (
        <p className="k-error-text" role="alert">
          {t("readFailed", { error: errorText(failure) })}
        </p>
      )}
      {count === 0 ? (
        input.conditions.length > 1 &&
        tree.value !== null && (
          <Removals
            scope={scope}
            tree={tree.value}
            input={input}
            safe={safe}
            generation={generation}
            onRemove={onRemove}
            onError={onError}
          />
        )
      ) : (
        <div className="smart-folder-cards" aria-hidden="true">
          {cards.map((card) => (
            <Thumb key={card.id} card={card} px={192} />
          ))}
        </div>
      )}
    </section>
  );
}
