import { useSyncExternalStore } from "react";
import {
  ArrowDownToLine,
  Check,
  ExternalLink,
  FolderInput,
  FolderOpen,
  Heart,
  HeartOff,
  LoaderCircle,
  MoreHorizontal,
  PanelRightClose,
  RotateCw,
  User,
} from "lucide-react";
import { InspectorResizer } from "../../../src/shell/InspectorResizer";
import { Menu, MenuItem, MenuPopup, MenuSeparator } from "../../../src/ui/Menu";
import { Tip } from "../../../src/ui/Tip";
import { WinCtrls } from "../../../src/ui/WinCtrls";
import { InspectorEmpty } from "../../../src/workspace/InspectorEmpty";
import { protoPximgUrl } from "./artwork";
import { formatDestinationName, protoStore } from "./store";
import type { SelectionModel } from "./workState";
import { derivePageModel, deriveWorkModel } from "./workState";

function openWorkOnPixiv(workId: string) {
  window.open(`https://www.pixiv.net/artworks/${workId}`, "_blank", "noopener,noreferrer");
}

function DestinationRow({
  destLabel,
  onChange,
}: {
  destLabel: string;
  onChange: () => void;
}) {
  return (
    <div className="p737-insp-dest">
      <div className="p737-insp-dest-text">
        <span className="k-description">默认收进</span>
        <strong className="p737-insp-dest-name">{destLabel}</strong>
      </div>
      <button type="button" className="k-btn is-sm is-quiet" onClick={onChange}>
        更改
      </button>
    </div>
  );
}

export function DetailPanel({
  open,
  width,
  draggedWidth,
  onResize,
  onClose,
  selection,
  panelRef,
  onOpenViewer,
  onOpenTray,
}: {
  open: boolean;
  width: number;
  draggedWidth: number | null;
  onResize: (width: number, done: boolean) => void;
  onClose: () => void;
  selection: SelectionModel;
  panelRef: (node: HTMLElement | null) => void;
  onOpenViewer: (workId: string, pageIndex: number) => void;
  onOpenTray: (workId: string) => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const destLabel = formatDestinationName(snap.pixivDestination, snap.libraries);
  const promptDestinationChange = () =>
    void protoStore.ensureDestination({
      forcePrompt: true,
      title: "更改保存目标",
      summary: "之后收藏或收进图库都会默认存到这个位置",
    });

  return (
    <aside
      ref={panelRef}
      className="inspector"
      aria-label="详情"
      data-collapsed={!open}
      data-resizing={draggedWidth !== null}
      aria-hidden={!open}
      inert={!open}
    >
      <InspectorResizer width={draggedWidth ?? width} onResize={onResize} />
      <header className="insp-head" data-tauri-drag-region>
        <Tip label="收起详情">
          <button type="button" className="k-icon-btn" aria-label="收起详情" onClick={onClose}>
            <PanelRightClose size={16} aria-hidden="true" />
          </button>
        </Tip>
        <span className="insp-title">详情</span>
        {open && <WinCtrls />}
      </header>
      <div className="insp-body">
        {selection.mode === "empty" && <InspectorEmpty />}

        {selection.mode === "singleWork" && (() => {
          const work = selection.work;
          const artist = snap.artists.get(work.artistId);
          const model = deriveWorkModel(work, snap.busyMap.get(work.id), snap.libraries);
          const page0 = work.pages[0]!;
          const thumbUrl = protoPximgUrl(`https://i.pximg.net/proto/work/${work.id}/0`) ?? "";
          const libNames = model.collectedLibraries.map((l) => `「${l.name}」`).join("、");

          return (
            <div className="p737-insp-stack">
              <button
                type="button"
                className="p737-insp-preview"
                onClick={() => onOpenViewer(work.id, 0)}
                aria-label={`打开大图：${work.title}`}
              >
                <img src={thumbUrl} alt={work.title} />
                {model.isAnimation && <span className="p737-insp-kind">动图</span>}
                {model.isMultiPage && <span className="p737-insp-kind">{model.totalPages} 页</span>}
              </button>

              <div className="p737-insp-header">
                <h3 className="k-title p737-insp-work-title">{work.title}</h3>
                {artist && (
                  <div className="p737-insp-artist-row">
                    <button
                      type="button"
                      className="p737-insp-link"
                      onClick={() => protoStore.openArtist({ userId: artist.userId, name: artist.name })}
                    >
                      <User size={13} aria-hidden="true" />
                      <span>{artist.name}</span>
                    </button>
                    <button
                      type="button"
                      className="k-btn is-sm is-quiet"
                      onClick={() => void protoStore.toggleFollowArtist(artist.userId, !artist.followed)}
                    >
                      {artist.followed ? "已关注" : "关注"}
                    </button>
                  </div>
                )}
                <p className="insp-file-meta">
                  {page0.width} × {page0.height}
                  {model.isMultiPage ? `  共 ${model.totalPages} 页` : ""}
                  {work.explicit ? "  R-18" : ""}
                </p>
              </div>

              <section className="p737-insp-card" aria-label="两套状态">
                <div className="p737-insp-row">
                  <span className="k-description">pixiv 收藏</span>
                  <span className={`p737-insp-val${model.bookmarked ? " is-accent" : ""}`}>
                    <Heart size={13} fill={model.bookmarked ? "currentColor" : "none"} aria-hidden="true" />
                    {model.bookmarked ? (work.bookmarkPrivate ? "已收藏（非公开）" : "已收藏") : "未收藏"}
                  </span>
                </div>
                <div className="p737-insp-row">
                  <span className="k-description">图库保存</span>
                  <span className="p737-insp-val">
                    {model.isAnimation ? (
                      "动图不收进图库"
                    ) : model.coverage === "full" ? (
                      <>
                        <Check size={13} aria-hidden="true" />
                        已收进{libNames}
                      </>
                    ) : model.coverage === "partial" ? (
                      <button
                        type="button"
                        className="p737-insp-link"
                        onClick={() => onOpenTray(work.id)}
                      >
                        已收 {model.collectedCount} / {model.totalPages} 页（展开查看）
                      </button>
                    ) : (
                      "尚未收进图库"
                    )}
                  </span>
                </div>
                {!model.isAnimation && (
                  <DestinationRow destLabel={destLabel} onChange={promptDestinationChange} />
                )}
              </section>

              <div className="p737-insp-actions">
                {model.primaryIntent && (
                  <button
                    type="button"
                    className="k-btn is-primary p737-insp-primary"
                    disabled={model.busyAny}
                    onClick={() => void protoStore.runPrimaryAction(work.id)}
                  >
                    {model.busyAny && <LoaderCircle size={14} className="k-spinner" aria-hidden="true" />}
                    <span>{model.primaryLabel}</span>
                  </button>
                )}
                {model.isMultiPage ? (
                  <button type="button" className="k-btn" onClick={() => onOpenTray(work.id)}>
                    展开各页
                  </button>
                ) : (
                  <button type="button" className="k-btn" onClick={() => onOpenViewer(work.id, 0)}>
                    查看大图
                  </button>
                )}
                <Menu.Root>
                  <Menu.Trigger className="k-icon-btn" aria-label="更多操作">
                    <MoreHorizontal size={16} aria-hidden="true" />
                  </Menu.Trigger>
                  <MenuPopup label="更多操作" align="end" width={220}>
                    {model.canCollectOnly && model.primaryIntent !== "collectOnly" && (
                      <MenuItem
                        icon={<ArrowDownToLine size={14} />}
                        disabled={model.busyCollect}
                        onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: model.missingPages })}
                      >
                        {model.coverage === "partial" ? `补收其余 ${model.missingCount} 页` : "只收进图库"}
                      </MenuItem>
                    )}
                    {model.canBookmarkOnly && model.primaryIntent !== "bookmarkOnly" && (
                      <MenuItem
                        icon={<Heart size={14} />}
                        disabled={model.busyBookmark || model.busyUnbookmark}
                        onClick={() => void protoStore.bookmarkOnly(work.id)}
                      >
                        仅在 pixiv 收藏
                      </MenuItem>
                    )}
                    {model.canCollectElsewhere && (
                      <MenuItem
                        icon={<FolderInput size={14} />}
                        disabled={model.busyCollect}
                        onClick={() =>
                          void protoStore.collectWorksOrPages({ workId: work.id, pages: null, forceChoose: true })
                        }
                      >
                        收到别处…
                      </MenuItem>
                    )}
                    {model.canCollectAgain && (
                      <MenuItem
                        icon={<RotateCw size={14} />}
                        disabled={model.busyCollect}
                        onClick={() =>
                          void protoStore.collectWorksOrPages({ workId: work.id, pages: null, again: true })
                        }
                      >
                        再收一次
                      </MenuItem>
                    )}
                    {model.canUnbookmark && (
                      <MenuItem
                        icon={<HeartOff size={14} />}
                        disabled={model.busyBookmark || model.busyUnbookmark}
                        onClick={() => void protoStore.unbookmarkWork(work.id)}
                      >
                        取消 pixiv 收藏
                      </MenuItem>
                    )}
                    {model.canViewInLibrary && (
                      <MenuItem
                        icon={<FolderOpen size={14} />}
                        onClick={() =>
                          protoStore.viewWorkInLibrary(
                            model.collectedLibraries[0]!.id,
                            work.id,
                            model.collectedLibraries[0]!.pages[0] ?? 0,
                          )
                        }
                      >
                        在图库里查看
                      </MenuItem>
                    )}
                    <MenuSeparator />
                    <MenuItem icon={<ExternalLink size={14} />} onClick={() => openWorkOnPixiv(work.id)}>
                      在 pixiv 打开
                    </MenuItem>
                  </MenuPopup>
                </Menu.Root>
              </div>

              <section className="insp-sec" aria-label="作品标签">
                <h4>pixiv 标签</h4>
                <ul className="insp-chips">
                  {work.tags.map((tag) => (
                    <li key={tag} className="insp-chip">
                      {tag}
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          );
        })()}

        {selection.mode === "singleTrayPage" && (() => {
          const { work, pageIndex } = selection;
          const workModel = deriveWorkModel(work, snap.busyMap.get(work.id), snap.libraries);
          const pageModel = derivePageModel(work, pageIndex, snap.busyMap.get(work.id), snap.libraries);
          const page = work.pages[pageIndex] ?? work.pages[0]!;
          const thumbUrl = protoPximgUrl(`https://i.pximg.net/proto/work/${work.id}/${pageIndex}`) ?? "";
          const pageLibs = pageModel.pageLibraries.map((l) => `「${l.name}」`).join("、");

          return (
            <div className="p737-insp-stack">
              <button
                type="button"
                className="p737-insp-preview"
                onClick={() => onOpenViewer(work.id, pageIndex)}
                aria-label={`查看第 ${pageIndex + 1} 页大图`}
              >
                <img src={thumbUrl} alt={`${work.title} 第 ${pageIndex + 1} 页`} />
                <span className="p737-insp-kind">
                  第 {pageIndex + 1} / {workModel.totalPages} 页
                </span>
              </button>

              <div className="p737-insp-header">
                <h3 className="k-title p737-insp-work-title">
                  {work.title}  第 {pageIndex + 1} / {workModel.totalPages} 页
                </h3>
                <p className="insp-file-meta">
                  {page.width} × {page.height}
                </p>
              </div>

              <section className="p737-insp-card" aria-label="单页与整件作品状态">
                <div className="p737-insp-row">
                  <span className="k-description">这一页</span>
                  <span className="p737-insp-val">
                    {pageModel.isPageCollected ? (
                      <>
                        <Check size={13} aria-hidden="true" />
                        已收进{pageLibs}
                      </>
                    ) : (
                      "尚未收进图库"
                    )}
                  </span>
                </div>
                <div className="p737-insp-row">
                  <span className="k-description">整件作品</span>
                  <span className={`p737-insp-val${workModel.bookmarked ? " is-accent" : ""}`}>
                    <Heart size={13} fill={workModel.bookmarked ? "currentColor" : "none"} aria-hidden="true" />
                    {workModel.bookmarked ? "已在 pixiv 收藏" : "未在 pixiv 收藏"}  已收 {workModel.collectedCount} /{" "}
                    {workModel.totalPages} 页
                  </span>
                </div>
                <DestinationRow destLabel={destLabel} onChange={promptDestinationChange} />
              </section>

              <div className="p737-insp-actions">
                {pageModel.canCollectThisPage ? (
                  <button
                    type="button"
                    className="k-btn is-primary p737-insp-primary"
                    disabled={pageModel.busyCollect}
                    onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex] })}
                  >
                    只收这一页
                  </button>
                ) : (
                  <button
                    type="button"
                    className="k-btn is-primary p737-insp-primary"
                    onClick={() => onOpenViewer(work.id, pageIndex)}
                  >
                    查看大图
                  </button>
                )}
                <Menu.Root>
                  <Menu.Trigger className="k-icon-btn" aria-label="单页更多操作">
                    <MoreHorizontal size={16} aria-hidden="true" />
                  </Menu.Trigger>
                  <MenuPopup label="单页更多操作" align="end" width={224}>
                    {pageModel.canCollectThisPageAgain && (
                      <MenuItem
                        icon={<RotateCw size={14} />}
                        onClick={() =>
                          void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex], again: true })
                        }
                      >
                        再收一次这一页
                      </MenuItem>
                    )}
                    <MenuItem
                      icon={<FolderInput size={14} />}
                      onClick={() =>
                        void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex], forceChoose: true })
                      }
                    >
                      将这一页收到别处…
                    </MenuItem>
                    {pageModel.canViewInLibrary && (
                      <MenuItem
                        icon={<FolderOpen size={14} />}
                        onClick={() =>
                          protoStore.viewWorkInLibrary(pageModel.pageLibraries[0]!.id, work.id, pageIndex)
                        }
                      >
                        在图库里查看
                      </MenuItem>
                    )}
                    <MenuSeparator />
                    {!workModel.bookmarked ? (
                      <MenuItem icon={<Heart size={14} />} onClick={() => void protoStore.bookmarkOnly(work.id)}>
                        在 pixiv 收藏整件作品
                      </MenuItem>
                    ) : (
                      <MenuItem icon={<HeartOff size={14} />} onClick={() => void protoStore.unbookmarkWork(work.id)}>
                        取消 pixiv 收藏
                      </MenuItem>
                    )}
                    {workModel.missingCount > 0 && (
                      <MenuItem
                        icon={<ArrowDownToLine size={14} />}
                        onClick={() => void protoStore.runPrimaryAction(work.id)}
                      >
                        {workModel.bookmarked
                          ? `补收其余 ${workModel.missingCount} 页`
                          : `收藏并收进全部 ${workModel.totalPages} 页`}
                      </MenuItem>
                    )}
                  </MenuPopup>
                </Menu.Root>
              </div>
            </div>
          );
        })()}

        {selection.mode === "multiPages" && (() => {
          const { work, pageIndices } = selection;
          const workModel = deriveWorkModel(work, snap.busyMap.get(work.id), snap.libraries);
          return (
            <div className="p737-insp-stack">
              <div className="p737-insp-header">
                <h3 className="k-title p737-insp-work-title">已选 {pageIndices.length} 页</h3>
                <p className="insp-file-meta">来自「{work.title}」（共 {workModel.totalPages} 页）</p>
              </div>
              <section className="p737-insp-card">
                <DestinationRow destLabel={destLabel} onChange={promptDestinationChange} />
              </section>
              <div className="p737-insp-actions">
                <button
                  type="button"
                  className="k-btn is-primary p737-insp-primary"
                  onClick={() =>
                    void protoStore.startBatch([{ workId: work.id, pages: pageIndices }], "collectPages")
                  }
                >
                  收进选中的 {pageIndices.length} 页
                </button>
                <button
                  type="button"
                  className="k-btn"
                  onClick={() =>
                    void protoStore.startBatch([{ workId: work.id, pages: pageIndices }], "collectPages", true)
                  }
                >
                  收到别处…
                </button>
              </div>
            </div>
          );
        })()}

        {selection.mode === "multiWorks" && (() => {
          const items = selection.works.map((w) => ({ workId: w.id, pages: null }));
          const animCount = selection.works.filter((w) => w.kind === "animation").length;
          return (
            <div className="p737-insp-stack">
              <div className="p737-insp-header">
                <h3 className="k-title p737-insp-work-title">已选 {selection.works.length} 件作品</h3>
                <p className="insp-file-meta">
                  {animCount > 0 ? `含 ${animCount} 件动图（只加 pixiv 收藏，不收图）` : "全部可收进图库"}
                </p>
              </div>
              <section className="p737-insp-card">
                <DestinationRow destLabel={destLabel} onChange={promptDestinationChange} />
              </section>
              <div className="p737-insp-actions is-column">
                <button
                  type="button"
                  className="k-btn is-primary"
                  onClick={() => void protoStore.startBatch(items, "favorite")}
                >
                  收藏并收进图库（{selection.works.length} 件）
                </button>
                <button
                  type="button"
                  className="k-btn"
                  onClick={() => void protoStore.startBatch(items, "collect")}
                >
                  收进图库
                </button>
                <button
                  type="button"
                  className="k-btn"
                  onClick={() => void protoStore.startBatch(items, "collect", true)}
                >
                  收到别处…
                </button>
              </div>
            </div>
          );
        })()}
      </div>
    </aside>
  );
}
