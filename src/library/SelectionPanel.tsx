import { type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Name } from "../ui/Name";
import { useTranslation } from "react-i18next";
import { formatMoment } from "../i18n/format";
import { Folder, Link2, Sparkles } from "kubai-icons-react/line";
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
import { imageDetailKey, imageDetailMirror } from "../state/library";
import { TagPanel } from "./TagPanel";
import { DEFAULT_SAFE_MODE_SCOPE, ratingInSafeScope } from "../shell/safeLens";
import { Tip } from "../ui/Tip";
import { WarnIcon } from "../ui/WarnIcon";
import { useCanActOnSelection } from "../wall/SelectionActionGate";
import { InspectorNote } from "./InspectorNote";
import {
  createInspectorNoteDrafts,
  InspectorNoteDraftsContext,
  type NoteEdit,
  type NoteVisibility,
} from "./inspectorNoteDrafts";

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

type LoadedDetail = { key: string; libraryId: string; detail: ImageDetail; visibility: NoteVisibility };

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
  detail,
  edit,
  note,
  stale = false,
}: {
  detail: ImageDetail;
  edit: (edits: ImageEdit[]) => void;
  note: ReactNode;
  /** 已选中别的图、它的详情还没到：先留着这张的，但不能操作。 */
  stale?: boolean;
}) {
  const { t } = useTranslation("inspector");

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
      {note}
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
  const sharedNotes = useContext(InspectorNoteDraftsContext);
  const localDrafts = useRef<ReturnType<typeof createInspectorNoteDrafts> | null>(null);
  const drafts = sharedNotes?.drafts ?? (localDrafts.current ??= createInspectorNoteDrafts());
  const ids = [...selected];
  const single = ids.length === 1 ? ids[0] : null;
  // 读到的详情记着它属于哪一次读取与哪座资料库：切换选中图时先留着上一张的（不可操作），新的到了再换（#158）。
  const [loaded, setLoadedState] = useState<LoadedDetail | null>(null);
  const selectionKey = ids.join("\n");
  const requestKey = JSON.stringify([libraryId, selectionKey, safeMode, safeModeScope]);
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
  const visibility = useMemo(
    () => sharedNotes?.visibility ?? { safeMode, scope: safeModeScope },
    [sharedNotes, safeMode, safeModeScope],
  );
  const currentVisibility = useRef(visibility);
  currentVisibility.current = visibility;

  // 详情读取收口到镜像（#780）：面板只订阅当前这张图，镜像交付时以当时的 detailKey 记进 loaded，
  // 切换选中图时上一张先留着（不可操作），新的到了再换（#158）。
  const mirrorKey = single === null ? "" : imageDetailKey(libraryId, single);
  useLayoutEffect(() => drafts.bindView(mirrorKey, visibility), [drafts, mirrorKey, visibility]);
  // reloadKey 或词表代次前进时重读详情；词表代次随 imagesChanged 前进（例如这张图打标失败被记下，#475）：
  // 重读详情，但不算换了一张，不先变成不可操作。
  const mirror = useBackendMirror(imageDetailMirror, mirrorKey, single !== null, [reloadKey, generation, visibility]);

  useEffect(() => {
    if (!single) {
      setLoadedState(null);
      return;
    }
    if (mirror.value !== null) {
      setLoadedState({
        key: currentDetailKey.current,
        libraryId,
        detail: mirror.value,
        visibility: currentVisibility.current,
      });
    }
  }, [mirror.value, single, libraryId]);

  // 每次读取失败都先清空已读结果；上报去重留在共用钩子里，不能吞掉这一步。镜像重读成功后错误消失，面板随之恢复。
  useEffect(() => {
    if (mirror.error !== null) setLoadedState(null);
  }, [mirror.error]);
  useMirrorErrorReport(mirror.error, onError);
  const failed = mirror.error !== null;
  const detail = loaded?.detail ?? null;
  const stale = loaded?.key !== detailKey;

  const edit = (edits: ImageEdit[]) => {
    if (!canActOnSelection()) return;
    void editImages(libraryId, ids, edits).then(
      (details) => {
        if (currentKey.current !== requestKey) return;
        // 写入已成功：最新详情直接交回镜像，还在路上的旧读取不能把它盖掉。
        if (single && details[0]) {
          const key = imageDetailKey(libraryId, single);
          const current = imageDetailMirror.snapshot(key).value;
          // 分级和标签重试的回包可能比备注写入早生成，只接受它们负责的字段。
          imageDetailMirror.accept(key, { ...details[0], note: current?.note ?? details[0].note });
        }
        if (safeMode && details.some((d) => ratingInSafeScope(d.rating.effective, safeModeScope))) onClear();
      },
      (e) => {
        if (currentKey.current === requestKey) onError(e);
      },
    );
  };

  const commitNoteEdit = (target: LoadedDetail, noteEdit: NoteEdit) => {
    const key = imageDetailKey(target.libraryId, target.detail.id);
    return editImages(target.libraryId, [target.detail.id], [noteEdit]).then(
      (details) => {
        const written = details[0];
        if (
          drafts.canAccept(key, target.visibility) &&
          written &&
          written.id === target.detail.id &&
          !(target.visibility.safeMode && ratingInSafeScope(written.rating.effective, target.visibility.scope))
        ) {
          const current = imageDetailMirror.snapshot(key).value;
          imageDetailMirror.accept(key, { ...(current ?? written), note: written.note });
        } else {
          // 别的视角可能已在读同一张图；按它的权限重读，作废提交之前发出的读取。
          imageDetailMirror.invalidate(key);
        }
        return true;
      },
      (e) => {
        onError(e);
        return false;
      },
    );
  };
  const loadedTarget = loaded && imageDetailKey(loaded.libraryId, loaded.detail.id);
  const noteDetail = loadedTarget === mirrorKey ? (mirror.value ?? detail) : detail;
  const showNote =
    !failed &&
    loaded?.libraryId === libraryId &&
    loaded.visibility === visibility &&
    noteDetail &&
    !(safeMode && ratingInSafeScope(noteDetail.rating.effective, safeModeScope));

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
          key={loadedTarget}
          detail={loaded.detail}
          stale={stale}
          edit={(e) => void edit(e)}
          note={
            showNote &&
            loadedTarget && (
              <InspectorNote
                target={loadedTarget}
                note={noteDetail.note}
                drafts={drafts}
                commit={(noteEdit) => commitNoteEdit(loaded, noteEdit)}
                leaving={loadedTarget !== mirrorKey}
              />
            )
          }
        />
      )}
    </div>
  );
}
