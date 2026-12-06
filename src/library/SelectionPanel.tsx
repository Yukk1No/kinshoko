import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Name } from "../ui/Name";
import { useTranslation } from "react-i18next";
import { formatMoment } from "../i18n/format";
import { Folder, Link2, Sparkles, StickyNote } from "kubai-icons-react/line";
import { Segmented } from "../ui/Segmented";
import type { ContentRating } from "../bindings/ContentRating";
import type { ImageRating } from "../bindings/ImageRating";
import type { FolderNode } from "../bindings/FolderNode";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { SafeModeScope } from "../bindings/SafeModeScope";
import type { TaggingFailure } from "../bindings/TaggingFailure";
import { editImages } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { imageDetailKey, imageDetailMirror } from "./imageDetailMirror";
import { TagPanel } from "./TagPanel";
import { DEFAULT_SAFE_MODE_SCOPE, ratingInSafeScope } from "../shell/safeLens";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { useCanActOnSelection } from "../wall/SelectionActionGate";
import { keymapRegistry } from "../keymap/registry";

type Props = {
  libraryId: string;
  selected: ReadonlySet<string>;
  onClear: () => void;
  /** 资料库报告列表过期时递增：重新取文件夹列表与详情。 */
  reloadKey: number;
  onError: (error: unknown) => void;
  /** 安全模式开启时，改成安全模式范围内的分级会让图被封印：随即取消选择。 */
  safeMode?: boolean;
  /** 安全模式范围（#223 / #711）：从哪一档开始封印。 */
  safeModeScope?: SafeModeScope;
  /** 词表代次（词表、图片或安全模式变化时递增）：标签面板随之刷新。 */
  generation?: number;
};

/** 文件夹树摊平成带缩进的选项。 */
export function flattenFolders(nodes: FolderNode[], depth = 0): { id: string; label: string }[] {
  return nodes.flatMap((n) => [
    // 全角空格缩进，与文件夹名对齐，不是界面文案。
    { id: n.id, label: `${"\u3000".repeat(depth)}${n.name}` },
    ...flattenFolders(n.children, depth + 1),
  ]);
}

const RATINGS: ContentRating[] = ["general", "sensitive", "questionable", "explicit"];

/**
 * 内容分级（#518）：指示块始终停在当前生效的那一档，切换时滑过去。星标（“智能”）在模型给的那一档上：分级是自动的，
 * 星跟文字同色；画师改过之后星留在原处、变成图标色，点带星的那一档就是改回自动。没有说明行，也没有另外的按钮。
 */
function RatingPicker({ rating, edit }: { rating: ImageRating; edit: (edits: ImageEdit[]) => void }) {
  const { t } = useTranslation(["inspector", "common"]);
  const { suggested, manual, effective } = rating;
  // 画师的分级和模型的不一样时，带星的那一档是“改回自动”。
  const overridden = manual !== null && suggested !== null && manual !== suggested;
  return (
    <Segmented<ContentRating>
      label={t("rating.label")}
      className="insp-rate"
      value={effective}
      onChange={(value) =>
        edit([overridden && value === suggested ? { kind: "revertRating" } : { kind: "setRating", rating: value }])
      }
      options={RATINGS.map((r) => {
        const name = t(`common:rating.${r}`);
        if (r !== suggested) return { value: r, label: name };
        return {
          value: r,
          label: name,
          icon: (
            <Sparkles
              size={12}
              aria-hidden="true"
              className={manual === null ? "insp-rate-star" : "insp-rate-star is-idle"}
              trigger="none"
              strokeWidth={2}
            />
          ),
          tip: overridden ? t("rating.revert") : undefined,
          ariaLabel: overridden ? t("rating.revertOption", { rating: name }) : t("rating.autoOption", { rating: name }),
        };
      })}
    />
  );
}

/** 这张图没有完成自动标签（#475）：一行状态与重试，原因在悬停提示。紧跟在标签面板下面。 */
function TaggingUnfinished({ failure, edit }: { failure: TaggingFailure; edit: (edits: ImageEdit[]) => void }) {
  const { t } = useTranslation("inspector");
  return (
    <div className="insp-tagging">
      <Tip label={t(`tagging.${failure}`)}>
        <span className="k-list-desc is-warn">
          <WarnIcon size={13} />
          {t("tagging.unfinished")}
        </span>
      </Tip>
      <button type="button" className="k-btn is-quiet is-sm is-warn" onClick={() => edit([{ kind: "retryTagging" }])}>
        <span className="k-label">{t("tagging.retry")}</span>
      </button>
    </div>
  );
}

/** 只选中一张时：文件名、所在文件夹与备注。分级在标签面板的属性表里（见 SelectionPanel）。 */
function Detail({
  libraryId,
  detail,
  edit,
  saveNote,
  revertNote,
  stale = false,
}: {
  libraryId: string;
  detail: ImageDetail;
  edit: (edits: ImageEdit[]) => void;
  saveNote: (
    targetLibraryId: string,
    targetImageId: string,
    text: string,
    silentOnUnmount?: boolean,
  ) => Promise<boolean>;
  revertNote: (targetLibraryId: string, targetImageId: string) => Promise<boolean>;
  /** 已选中别的图、它的详情还没到：先留着这张的，但不能操作。 */
  stale?: boolean;
}) {
  const { t } = useTranslation("inspector");
  const { manual, sources } = detail.note;
  const sourceText = sources.map((s) => s.text).join("\n");
  const saved = manual ?? sourceText;
  const [draft, setDraft] = useState(saved);
  const noteSectionRef = useRef<HTMLElement>(null);
  const draftRef = useRef(draft);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const lastSubmittedRef = useRef(saved);
  const revertingRef = useRef(false);
  const saveNoteRef = useRef(saveNote);
  saveNoteRef.current = saveNote;
  // 保存或退回后备注变了，草稿跟着换。在渲染中比较而不用 effect：effect 晚一拍执行时
  // 会冲掉刚打的字；用户正在继续编辑且尚未提交新内容时，也不让早先的保存响应覆盖当前草稿。
  const [shown, setShown] = useState(saved);
  if (shown !== saved) {
    setShown(saved);
    const wasReverting = revertingRef.current;
    revertingRef.current = false;
    if (wasReverting || draft === shown || draft === saved) {
      setDraft(saved);
      draftRef.current = saved;
      if (wasReverting || lastSubmittedRef.current === shown || lastSubmittedRef.current === saved) {
        lastSubmittedRef.current = saved;
      }
    } else {
      draftRef.current = draft;
    }
  } else {
    draftRef.current = draft;
  }

  const flushNote = useCallback(
    (text: string, { onUnmount = false, force = false }: { onUnmount?: boolean; force?: boolean } = {}) => {
      if (text === savedRef.current) return;
      if (!force && text === lastSubmittedRef.current) return;
      lastSubmittedRef.current = text;
      void saveNoteRef.current(libraryId, detail.id, text, onUnmount).then((ok) => {
        if (!ok && lastSubmittedRef.current === text) {
          lastSubmittedRef.current = savedRef.current;
        }
      });
    },
    [libraryId, detail.id],
  );

  // 切换选中图使当前详情立即失效时、或卸载前兜底提交未保存草稿（按发起时的 libraryId 与 detail.id）。
  useEffect(() => {
    if (stale) flushNote(draftRef.current, { onUnmount: false });
  }, [stale, flushNote]);
  useEffect(() => () => flushNote(draftRef.current, { onUnmount: true }), [flushNote]);

  return (
    <div className="selection-detail" aria-busy={stale} inert={stale}>
      <div className="insp-file">
        <Tip label={detail.originalName} align="start">
          <div className="insp-file-name">{detail.originalName}</div>
        </Tip>
        <div className="insp-file-meta k-parts">
          <span>
            {detail.width} × {detail.height}
          </span>
          <span>{t("file.collectedAt", { at: formatMoment(detail.collectedAt) })}</span>
        </div>
      </div>
      {detail.versions.previous && <p className="selection-version">{t("file.newVersion")}</p>}
      {detail.versions.newer.length > 0 && <p className="selection-version">{t("file.oldVersion")}</p>}
      {detail.taggingFailure && <TaggingUnfinished failure={detail.taggingFailure} edit={edit} />}
      {/* 不在任何文件夹里时整块不出现（左栏已有“未归类”），与没有标签的类别不占行同一条规则。 */}
      {detail.folders.length > 0 && (
        <section className="insp-sec selection-folders" aria-label={t("folders.label")}>
          <h4>
            <Folder size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
            {t("folders.title")}
          </h4>
          <ul className="insp-chips">
            {detail.folders.map((folder) => (
              <li key={folder.id} className="insp-chip">
                <Name className="k-label">{folder.name}</Name>
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* 备注（#98）：字段用改版样式；有未保存的改动才出现“保存”，有自己写的备注才能“用来源的”。 */}
      <section className="insp-sec k-note" ref={noteSectionRef}>
        <label className="selection-note-field">
          <span className="insp-h">
            <StickyNote size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
            {manual === null && sources.length > 0 ? t("note.fromSource") : t("note.title")}
          </span>
          <textarea
            className="k-textarea"
            aria-label={t("note.title")}
            placeholder={t("note.placeholder")}
            value={draft}
            rows={3}
            onChange={(e) => {
              revertingRef.current = false;
              draftRef.current = e.target.value;
              setDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (keymapRegistry.matches("inspector.saveNote", e.nativeEvent)) {
                e.preventDefault();
                flushNote(draftRef.current);
              }
            }}
            onBlur={(e) => {
              if (e.relatedTarget instanceof Node && noteSectionRef.current?.contains(e.relatedTarget)) return;
              flushNote(draftRef.current);
            }}
          />
        </label>
        {(draft !== saved || manual !== null) && (
          <div className="selection-actions k-note-acts">
            {draft !== saved && (
              <button
                type="button"
                className="k-btn is-sm is-quiet"
                aria-label={t("note.saveLabel")}
                onClick={() => flushNote(draftRef.current, { force: true })}
              >
                <span className="k-label">{t("note.save")}</span>
              </button>
            )}
            <Tip label={sources.length ? t("note.revertTitle") : t("note.revertEmptyTitle")}>
              <button
                type="button"
                className="k-btn is-sm is-quiet selection-revert-note"
                aria-label={t("note.revertLabel")}
                disabled={manual === null}
                onClick={() => {
                  const snapshot = draftRef.current;
                  revertingRef.current = true;
                  lastSubmittedRef.current = snapshot;
                  void revertNote(libraryId, detail.id).then((ok) => {
                    if (!ok) {
                      revertingRef.current = false;
                      if (lastSubmittedRef.current === snapshot) {
                        lastSubmittedRef.current = savedRef.current;
                      }
                    }
                  });
                }}
              >
                <span className="k-label">{t("note.revert")}</span>
              </button>
            </Tip>
          </div>
        )}
      </section>
      {detail.sourceLinks?.length > 0 && (
        <ul className="insp-links" aria-label={t("links")}>
          {detail.sourceLinks.map((url) => (
            <li key={url}>
              <Link2 size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
              {/^https?:\/\//i.test(url) ? (
                <a href={url} target="_blank" rel="noreferrer">
                  {url}
                </a>
              ) : (
                <span>{url}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export { PermanentDeleteConfirm } from "./PermanentDeleteConfirm";

/** 选中参考图的详情：标签、分级、所在文件夹与备注；移动、删除这些操作在图片墙的右键菜单与悬浮栏里。 */
export function SelectionPanel({
  libraryId,
  selected,
  onClear,
  reloadKey,
  onError,
  safeMode = false,
  safeModeScope = DEFAULT_SAFE_MODE_SCOPE,
  generation = 0,
}: Props) {
  const { t } = useTranslation("inspector");
  const canActOnSelection = useCanActOnSelection();
  const ids = [...selected];
  const single = ids.length === 1 ? ids[0] : null;
  // 读到的详情记着它属于哪一次读取与哪座资料库：切换选中图时先留着上一张的（不可操作），新的到了再换（#158）。
  const [loaded, setLoadedState] = useState<{ key: string; libraryId: string; detail: ImageDetail } | null>(null);
  const selectionKey = ids.join("\n");
  const requestKey = JSON.stringify([libraryId, selectionKey, safeMode]);
  const currentKey = useRef(requestKey);
  currentKey.current = requestKey;
  useEffect(() => {
    currentKey.current = requestKey;
    return () => {
      currentKey.current = "";
    };
  }, [requestKey]);

  const detailKey = JSON.stringify([requestKey, reloadKey]);
  const currentDetailKey = useRef(detailKey);
  currentDetailKey.current = detailKey;
  const currentSafeMode = useRef(safeMode);
  currentSafeMode.current = safeMode;
  const noteSeqRef = useRef(new Map<string, number>());

  // 详情读取收口到镜像（#780）：面板只订阅当前这张图，镜像交付时以当时的 detailKey 记进 loaded，
  // 切换选中图时上一张先留着（不可操作），新的到了再换（#158）。
  const mirrorKey = single === null ? "" : imageDetailKey(libraryId, single);
  const mirror = useBackendMirror(imageDetailMirror, mirrorKey, single !== null);
  // reloadKey 或词表代次前进时重读详情；词表代次随 imagesChanged 前进（例如这张图打标失败被记下，#475）：
  // 重读详情，但不算换了一张，不先变成不可操作。
  const refreshed = useRef({ key: mirrorKey, reloadKey, generation, safeMode });
  useLayoutEffect(() => {
    const before = refreshed.current;
    refreshed.current = { key: mirrorKey, reloadKey, generation, safeMode };
    if (
      single !== null &&
      before.key === mirrorKey &&
      (before.reloadKey !== reloadKey || before.generation !== generation || before.safeMode !== safeMode)
    )
      imageDetailMirror.invalidate(mirrorKey);
  }, [single, mirrorKey, reloadKey, generation, safeMode]);

  useEffect(() => {
    if (!single) {
      setLoadedState(null);
      return;
    }
    if (mirror.value !== null) setLoadedState({ key: currentDetailKey.current, libraryId, detail: mirror.value });
  }, [mirror.value, single, libraryId]);

  // 每次读取失败都先清空已读结果；上报去重留在共用钩子里，不能吞掉这一步。镜像重读成功后错误消失，面板随之恢复。
  useEffect(() => {
    if (mirror.error !== null) setLoadedState(null);
  }, [mirror.error]);
  useMirrorErrorReport(mirror.error, onError);
  const failed = mirror.error !== null;
  const detail = loaded?.detail ?? null;
  const stale = loaded?.key !== detailKey;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const edit = (edits: ImageEdit[]) => {
    if (!canActOnSelection()) return;
    void editImages(libraryId, ids, edits).then(
      (details) => {
        if (currentKey.current !== requestKey) return;
        // 写入已成功：最新详情直接交回镜像，还在路上的旧读取不能把它盖掉。
        if (single && details[0]) imageDetailMirror.accept(imageDetailKey(libraryId, single), details[0]);
        if (safeMode && details.some((d) => ratingInSafeScope(d.rating.effective, safeModeScope))) onClear();
      },
      (e) => {
        if (currentKey.current === requestKey) onError(e);
      },
    );
  };

  const commitNoteEdit = (
    targetLibraryId: string,
    targetImageId: string,
    edits: ImageEdit[],
    silentOnUnmount = false,
  ) => {
    const noteTarget = `${targetLibraryId}\n${targetImageId}`;
    const seq = (noteSeqRef.current.get(noteTarget) ?? 0) + 1;
    noteSeqRef.current.set(noteTarget, seq);
    return editImages(targetLibraryId, [targetImageId], edits).then(
      (details) => {
        if (
          mountedRef.current &&
          noteSeqRef.current.get(noteTarget) === seq &&
          currentKey.current === JSON.stringify([targetLibraryId, targetImageId, currentSafeMode.current]) &&
          details[0]
        ) {
          imageDetailMirror.accept(imageDetailKey(targetLibraryId, targetImageId), details[0]);
        }
        return true;
      },
      (e) => {
        if (!silentOnUnmount && mountedRef.current) onError(e);
        // 忽略失败：面板卸载时的兜底提交，不再向已卸载界面报错。
        return false;
      },
    );
  };

  const saveNoteFor = (targetLibraryId: string, targetImageId: string, text: string, silentOnUnmount = false) =>
    commitNoteEdit(targetLibraryId, targetImageId, [{ kind: "setNote", text }], silentOnUnmount);

  const revertNoteFor = (targetLibraryId: string, targetImageId: string) =>
    commitNoteEdit(targetLibraryId, targetImageId, [{ kind: "revertNote" }]);

  return (
    <div className="selection" aria-label={t("selection.label")}>
      {/* 标签面板保持在原位置（编辑中的输入不因详情重读而重置）；详情面板用 CSS order 把文件名排在它前面。
          分级是标签面板里属性表的最后一行（#518）：控件按图片重挂，换一张图时指示块直接出现在新位置，不从上一张的档位滑过来。 */}
      {!failed && (
        <TagPanel
          libraryId={libraryId}
          ids={ids}
          safe={safeMode}
          generation={generation}
          onError={onError}
          rating={
            detail
              ? {
                  label: t("rating.title"),
                  control: (
                    <div className="insp-rate-slot" aria-busy={stale} inert={stale}>
                      <RatingPicker key={detail.id} rating={detail.rating} edit={(e) => void edit(e)} />
                    </div>
                  ),
                }
              : undefined
          }
        />
      )}
      {loaded && (
        <Detail
          key={`${loaded.libraryId}\n${loaded.detail.id}`}
          libraryId={loaded.libraryId}
          detail={loaded.detail}
          stale={stale}
          edit={(e) => void edit(e)}
          saveNote={saveNoteFor}
          revertNote={revertNoteFor}
        />
      )}
    </div>
  );
}
