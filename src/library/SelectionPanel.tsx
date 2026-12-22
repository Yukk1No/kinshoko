import { InspectorDetails } from "../shell/InspectorDetails";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUiLang } from "../i18n";
import { formatMoment } from "../i18n/format";
import type { ContentRating } from "../bindings/ContentRating";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { ImageEdit } from "../bindings/ImageEdit";
import type { SafeModeScope } from "../bindings/SafeModeScope";
import type { TaggingFailure } from "../bindings/TaggingFailure";
import { editImages } from "../ipc";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { imageDetailKey, imageDetailMirror, imageTagsKey, imageTagsMirror } from "../state/library";
import { TagPanel } from "./TagPanel";
import { FolderDirectory } from "./FolderDirectory";
import { ImageHero, ImageHeroActions } from "./ImageHero";
import { RatingSelect } from "./RatingSelect";
import { SelectionStrip, SharedFacts } from "./SharedDetails";
import { useSelectionOverview } from "./useSelectionOverview";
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

const isWebLink = (url: string) => /^https?:\/\//i.test(url) && URL.canParse(url);

/** 只选中一张时，标签下面的内容：备注，以及文件夹、分级、尺寸、收进时间、来源和文件名。 */
function Detail({
  libraryId,
  detail,
  edit,
  note,
  safeMode,
  stale = false,
}: {
  libraryId: string;
  detail: ImageDetail;
  edit: (edits: ImageEdit[]) => void;
  note: ReactNode;
  safeMode: boolean;
  /** 已选中别的图、它的详情还没到：先留着这张的，但不能操作。 */
  stale?: boolean;
}) {
  const { t } = useTranslation("inspector");
  const lang = useUiLang();
  // 没有作者标签的图用文件名当标题（TagPanel 的 `title`），下面不再写一遍。
  const tags = useBackendMirror(imageTagsMirror, imageTagsKey(libraryId, detail.id, lang)).value;
  const hasArtist = tags?.image.tags.some((entry) => entry.tag.namespace === "artist") ?? false;

  return (
    <div className="selection-detail" aria-busy={stale} inert={stale}>
      {detail.versions.previous && <p className="selection-version">{t("file.newVersion")}</p>}
      {detail.versions.newer.length > 0 && <p className="selection-version">{t("file.oldVersion")}</p>}
      {detail.taggingFailure && <TaggingUnfinished failure={detail.taggingFailure} edit={edit} />}
      {note}
      <dl className="insp-facts">
        <FolderDirectory libraryId={libraryId} detail={detail} safeMode={safeMode} />
        <dt>{t("rating.title")}</dt>
        <dd>
          <RatingSelect rating={detail.rating} edit={edit} />
        </dd>
        <dt>{t("file.size")}</dt>
        <dd>
          {detail.width} × {detail.height}
        </dd>
        <dt>{t("file.collected")}</dt>
        <dd>{formatMoment(detail.collectedAt)}</dd>
        {detail.sourceLinks?.length > 0 && (
          <>
            <dt>{t("links.title")}</dt>
            <dd>
              <ul className="insp-links" aria-label={t("links.label")}>
                {detail.sourceLinks.map((url) => (
                  <li key={url}>
                    {isWebLink(url) ? (
                      <Tip label={url} align="start">
                        <a href={url} target="_blank" rel="noreferrer">
                          {new URL(url).host.replace(/^www\./, "")}
                        </a>
                      </Tip>
                    ) : (
                      <span>{url}</span>
                    )}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        {hasArtist && (
          <>
            <dt>{t("file.name")}</dt>
            <dd className="insp-file-original">{detail.originalName}</dd>
          </>
        )}
      </dl>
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
  const overview = useSelectionOverview(libraryId, ids, [reloadKey, generation, visibility], onError);
  const detail = loaded?.detail ?? null;
  const stale = loaded?.key !== detailKey;

  // 安全模式一开，已经画出来的图当场收起，不等重读的结果：读到过分级的按分级判断；几张的汇总还没读到时，
  // 只有这次选择是在安全模式里做的才显示。
  const [picked, setPicked] = useState({ key: selectionKey, safeMode });
  if (picked.key !== selectionKey || (picked.safeMode && !safeMode)) setPicked({ key: selectionKey, safeMode });
  const sealed = (rating: ContentRating | null) => safeMode && ratingInSafeScope(rating, safeModeScope);
  const heroSealed = detail !== null && sealed(detail.rating.effective);
  const stripSealed = overview.value
    ? overview.value.ratings.some((entry) => sealed(entry.rating))
    : safeMode && !picked.safeMode;

  const edit = (edits: ImageEdit[]) => {
    if (!canActOnSelection()) return;
    void editImages(libraryId, ids, edits).then(
      (details) => {
        if (currentKey.current !== requestKey) return;
        if (!single) overview.reload();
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
    <InspectorDetails label={t("selection.label")}>
      {single
        ? loaded &&
          !heroSealed && (
            <div className="insp-hero-slot" aria-busy={stale} inert={stale}>
              <ImageHero key={loadedTarget} libraryId={loaded.libraryId} detail={loaded.detail} />
            </div>
          )
        : ids.length > 1 && <SelectionStrip libraryId={libraryId} ids={ids} sealed={stripSealed} />}
      {/* 标签面板保持在原位置（编辑中的输入不因详情重读而重置）。 */}
      {!failed && (
        <TagPanel
          libraryId={libraryId}
          ids={ids}
          workId={
            single && !stale && showNote && !mirror.refreshing && detail === mirror.value && detail?.deletedAt === null
              ? detail.pixivWorkId
              : undefined
          }
          safe={safeMode}
          generation={generation}
          onError={onError}
          title={detail?.originalName}
          tallies={overview.value?.tags}
          onEdited={overview.reload}
        >
          {detail && (
            <div className="insp-hero-slot" aria-busy={stale} inert={stale}>
              <ImageHeroActions libraryId={loaded?.libraryId ?? libraryId} detail={detail} />
            </div>
          )}
        </TagPanel>
      )}
      {!single && overview.value && (
        <SharedFacts
          libraryId={libraryId}
          overview={overview.value}
          total={ids.length}
          safeMode={safeMode}
          edit={edit}
          onError={onError}
        />
      )}
      {loaded && (
        <Detail
          key={loadedTarget}
          libraryId={loaded.libraryId}
          detail={loaded.detail}
          stale={stale}
          safeMode={safeMode}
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
    </InspectorDetails>
  );
}
