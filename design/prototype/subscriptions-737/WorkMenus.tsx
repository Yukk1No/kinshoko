import { useSyncExternalStore } from "react";
import {
  ArrowDownToLine,
  ExternalLink,
  FolderInput,
  FolderOpen,
  Heart,
  HeartOff,
  Maximize2,
  Palette,
  RotateCw,
  Scan,
  User,
  UserMinus,
  UserPlus,
} from "lucide-react";
import { Menu, MenuCheckboxItem, MenuItem, MenuLabel, MenuPopup, MenuRadioItem, MenuSeparator, MenuSubmenu } from "../../../src/ui/Menu";
import { grounds, OneToOne, swatch, type Background } from "../../../src/viewer/ViewerParts";
import type { BrowserCard } from "../../../src/wall/Wall";
import type { WallMenuTarget } from "../../../src/wall/WallMenu";
import { protoStore } from "./store";
import type { ProtoWork } from "./types";
import { derivePageModel, deriveSelectionModel, deriveWorkModel, resolveSelectionTargets } from "./workState";

const GROUND_LABELS: Record<Background, string> = {
  dark: "深灰",
  mid: "中灰",
  light: "浅灰",
  checker: "棋盘格",
};

function openWorkOnPixiv(work: ProtoWork) {
  window.open(`https://www.pixiv.net/artworks/${work.id}`, "_blank", "noopener,noreferrer");
}

function WorkLevelActions({
  work,
  onAfterCollect,
}: {
  work: ProtoWork;
  onAfterCollect?: () => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const model = deriveWorkModel(work, snap.busyMap.get(work.id), snap.libraries);

  return (
    <>
      {model.primaryIntent && (
        <MenuItem
          icon={model.primaryIntent === "collectOnly" ? <ArrowDownToLine size={14} /> : <Heart size={14} />}
          disabled={model.busyAny}
          onClick={() => {
            void protoStore.runPrimaryAction(work.id);
            onAfterCollect?.();
          }}
        >
          {model.primaryLabel}
        </MenuItem>
      )}
      {model.canCollectOnly && model.primaryIntent !== "collectOnly" && (
        <MenuItem
          icon={<ArrowDownToLine size={14} />}
          disabled={model.busyCollect}
          onClick={() => {
            void protoStore.collectWorksOrPages({ workId: work.id, pages: model.missingPages });
            onAfterCollect?.();
          }}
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
          onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: null, forceChoose: true })}
        >
          收到别处…
        </MenuItem>
      )}
      {model.canCollectAgain && (
        <MenuItem
          icon={<RotateCw size={14} />}
          disabled={model.busyCollect}
          onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: null, again: true })}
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
            protoStore.viewWorkInLibrary(model.collectedLibraries[0]!.id, work.id, model.collectedLibraries[0]!.pages[0] ?? 0)
          }
        >
          在图库里查看
        </MenuItem>
      )}
    </>
  );
}

export function WallContextMenuContent({
  target,
  onOpenCard,
  onSelectAll,
  onRefresh,
  inspectorOpen,
  onToggleInspector,
}: {
  target: WallMenuTarget;
  onOpenCard: (card: BrowserCard) => void;
  onSelectAll: () => void;
  onRefresh: () => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);

  if (target.kind === "blank") {
    return (
      <>
        <MenuItem kbd="Ctrl A" onClick={onSelectAll}>
          全选
        </MenuItem>
        <MenuItem onClick={onRefresh}>刷新</MenuItem>
        <MenuSeparator />
        <MenuCheckboxItem checked={inspectorOpen} onCheckedChange={onToggleInspector} kbd="I">
          详情
        </MenuCheckboxItem>
      </>
    );
  }

  const ids = new Set(target.cards.map((c) => c.id));
  const resolved = resolveSelectionTargets(ids, snap.works, snap.openTrayWorkId, target.cards);
  const sel = deriveSelectionModel(resolved, snap.works, snap.libraries);

  if (sel.mode === "singleWork") {
    const work = sel.work;
    const artist = snap.artists.get(work.artistId);
    const firstCard = target.cards[0]!;
    return (
      <>
        <MenuItem icon={<Maximize2 size={14} />} onClick={() => onOpenCard(firstCard)}>
          打开
        </MenuItem>
        <MenuSeparator />
        <WorkLevelActions work={work} />
        <MenuSeparator />
        <MenuItem icon={<ExternalLink size={14} />} onClick={() => openWorkOnPixiv(work)}>
          在 pixiv 打开
        </MenuItem>
        {artist && (
          <>
            <MenuItem
              icon={<User size={14} />}
              onClick={() => protoStore.openArtist({ userId: artist.userId, name: artist.name })}
            >
              查看这位画师
            </MenuItem>
            <MenuItem
              icon={artist.followed ? <UserMinus size={14} /> : <UserPlus size={14} />}
              onClick={() => void protoStore.toggleFollowArtist(artist.userId, !artist.followed)}
            >
              {artist.followed ? "取消关注" : "关注"}
            </MenuItem>
          </>
        )}
        <MenuSeparator />
        <MenuCheckboxItem checked={inspectorOpen} onCheckedChange={onToggleInspector} kbd="I">
          详情
        </MenuCheckboxItem>
      </>
    );
  }

  if (sel.mode === "singleTrayPage") {
    const { work, pageIndex } = sel;
    const pageModel = derivePageModel(work, pageIndex, snap.busyMap.get(work.id), snap.libraries);
    const workModel = deriveWorkModel(work, snap.busyMap.get(work.id), snap.libraries);
    const artist = snap.artists.get(work.artistId);
    const firstCard = target.cards[0]!;

    return (
      <>
        <MenuItem icon={<Maximize2 size={14} />} onClick={() => onOpenCard(firstCard)}>
          打开
        </MenuItem>
        <MenuSeparator />
        {pageModel.canCollectThisPage && (
          <MenuItem
            icon={<ArrowDownToLine size={14} />}
            disabled={pageModel.busyCollect}
            onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex] })}
          >
            只收这一页
          </MenuItem>
        )}
        {pageModel.canCollectThisPageAgain && (
          <MenuItem
            icon={<RotateCw size={14} />}
            disabled={pageModel.busyCollect}
            onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex], again: true })}
          >
            再收一次这一页
          </MenuItem>
        )}
        {!workModel.isAnimation && (
          <MenuItem
            icon={<FolderInput size={14} />}
            disabled={pageModel.busyCollect}
            onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex], forceChoose: true })}
          >
            将这一页收到别处…
          </MenuItem>
        )}
        {pageModel.canViewInLibrary && (
          <MenuItem
            icon={<FolderOpen size={14} />}
            onClick={() => protoStore.viewWorkInLibrary(pageModel.pageLibraries[0]!.id, work.id, pageIndex)}
          >
            在图库里查看
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuLabel>整件作品</MenuLabel>
        {!workModel.bookmarked ? (
          <MenuItem
            icon={<Heart size={14} />}
            disabled={workModel.busyAny}
            onClick={() => void protoStore.bookmarkOnly(work.id)}
          >
            在 pixiv 收藏整件作品
          </MenuItem>
        ) : (
          <MenuItem
            icon={<HeartOff size={14} />}
            disabled={workModel.busyAny}
            onClick={() => void protoStore.unbookmarkWork(work.id)}
          >
            取消 pixiv 收藏
          </MenuItem>
        )}
        {!workModel.isAnimation && workModel.missingCount > 0 && (
          <MenuItem
            icon={<Heart size={14} />}
            disabled={workModel.busyAny}
            onClick={() => void protoStore.runPrimaryAction(work.id)}
          >
            {workModel.bookmarked ? `补收其余 ${workModel.missingCount} 页` : `收藏并收进全部 ${workModel.totalPages} 页`}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem icon={<ExternalLink size={14} />} onClick={() => openWorkOnPixiv(work)}>
          在 pixiv 打开
        </MenuItem>
        {artist && (
          <MenuItem
            icon={<User size={14} />}
            onClick={() => protoStore.openArtist({ userId: artist.userId, name: artist.name })}
          >
            查看这位画师
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuCheckboxItem checked={inspectorOpen} onCheckedChange={onToggleInspector} kbd="I">
          详情
        </MenuCheckboxItem>
      </>
    );
  }

  if (sel.mode === "multiPages") {
    const { work, pageIndices } = sel;
    const workModel = deriveWorkModel(work, snap.busyMap.get(work.id), snap.libraries);
    return (
      <>
        <MenuItem
          icon={<ArrowDownToLine size={14} />}
          onClick={() =>
            void protoStore.startBatch([{ workId: work.id, pages: pageIndices }], "collectPages")
          }
        >
          收进选中的 {pageIndices.length} 页
        </MenuItem>
        <MenuItem
          icon={<FolderInput size={14} />}
          onClick={() =>
            void protoStore.startBatch([{ workId: work.id, pages: pageIndices }], "collectPages", true)
          }
        >
          收到别处…
        </MenuItem>
        <MenuSeparator />
        <MenuLabel>整件作品</MenuLabel>
        {!workModel.bookmarked ? (
          <MenuItem icon={<Heart size={14} />} onClick={() => void protoStore.bookmarkOnly(work.id)}>
            在 pixiv 收藏整件作品
          </MenuItem>
        ) : (
          <MenuItem icon={<HeartOff size={14} />} onClick={() => void protoStore.unbookmarkWork(work.id)}>
            取消 pixiv 收藏
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuCheckboxItem checked={inspectorOpen} onCheckedChange={onToggleInspector} kbd="I">
          详情
        </MenuCheckboxItem>
      </>
    );
  }

  if (sel.mode === "multiWorks") {
    const items = sel.works.map((w) => ({ workId: w.id, pages: null }));
    return (
      <>
        <MenuItem icon={<Heart size={14} />} onClick={() => void protoStore.startBatch(items, "favorite")}>
          收藏（{sel.works.length} 件）
        </MenuItem>
        <MenuItem icon={<ArrowDownToLine size={14} />} onClick={() => void protoStore.startBatch(items, "collect")}>
          收进图库（{sel.works.length} 件）
        </MenuItem>
        <MenuItem icon={<FolderInput size={14} />} onClick={() => void protoStore.startBatch(items, "collect", true)}>
          收到别处…
        </MenuItem>
        <MenuSeparator />
        <MenuCheckboxItem checked={inspectorOpen} onCheckedChange={onToggleInspector} kbd="I">
          详情
        </MenuCheckboxItem>
      </>
    );
  }

  return null;
}

export function ViewerContextMenuContent({
  work,
  pageIndex,
  reset,
  flipped,
  toggleFlip,
  background,
  setBackground,
  inspectorOpen,
  onToggleInspector,
  onCloseViewer,
}: {
  work: ProtoWork;
  pageIndex: number;
  reset: (next: "fit" | "pixels") => void;
  flipped: boolean;
  toggleFlip: () => void;
  background: Background;
  setBackground: (ground: Background) => void;
  inspectorOpen: boolean;
  onToggleInspector?: () => void;
  onCloseViewer: () => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const workModel = deriveWorkModel(work, snap.busyMap.get(work.id), snap.libraries);
  const pageModel = derivePageModel(work, pageIndex, snap.busyMap.get(work.id), snap.libraries);
  const artist = snap.artists.get(work.artistId);

  return (
    <MenuPopup label="查看器菜单" width={236}>
      {workModel.isMultiPage ? (
        <>
          {pageModel.canCollectThisPage ? (
            <MenuItem
              icon={<ArrowDownToLine size={14} />}
              disabled={pageModel.busyCollect}
              onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex] })}
            >
              只收这一页
            </MenuItem>
          ) : (
            <MenuItem
              icon={<RotateCw size={14} />}
              disabled={pageModel.busyCollect}
              onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex], again: true })}
            >
              再收一次这一页
            </MenuItem>
          )}
          <MenuItem
            icon={<FolderInput size={14} />}
            disabled={pageModel.busyCollect}
            onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex], forceChoose: true })}
          >
            将这一页收到别处…
          </MenuItem>
          <MenuSeparator />
          <MenuLabel>整件作品</MenuLabel>
        </>
      ) : null}

      <WorkLevelActions work={work} />

      <MenuSeparator />
      <MenuItem icon={<ExternalLink size={14} />} onClick={() => openWorkOnPixiv(work)}>
        在 pixiv 打开
      </MenuItem>
      {artist && (
        <>
          <MenuItem
            icon={<User size={14} />}
            onClick={() => {
              onCloseViewer();
              protoStore.openArtist({ userId: artist.userId, name: artist.name });
            }}
          >
            查看这位画师
          </MenuItem>
          <MenuItem
            icon={artist.followed ? <UserMinus size={14} /> : <UserPlus size={14} />}
            onClick={() => void protoStore.toggleFollowArtist(artist.userId, !artist.followed)}
          >
            {artist.followed ? "取消关注" : "关注"}
          </MenuItem>
        </>
      )}
      <MenuSeparator />
      <MenuItem icon={<Scan size={14} />} kbd="0" onClick={() => reset("fit")}>
        适合窗口
      </MenuItem>
      <MenuItem icon={<OneToOne size={14} />} kbd="1" onClick={() => reset("pixels")}>
        原始像素
      </MenuItem>
      <MenuCheckboxItem checked={flipped} onCheckedChange={toggleFlip} kbd="H">
        水平翻转
      </MenuCheckboxItem>
      <MenuSubmenu icon={<Palette size={14} />} label="背景" popupLabel="背景">
        <Menu.RadioGroup value={background} onValueChange={(v) => setBackground(v as Background)}>
          {grounds.map((g) => (
            <MenuRadioItem key={g} value={g} meta={swatch(g)}>
              {GROUND_LABELS[g]}
            </MenuRadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuSubmenu>
      <MenuCheckboxItem checked={inspectorOpen} onCheckedChange={() => onToggleInspector?.()} kbd="I">
        详情
      </MenuCheckboxItem>
    </MenuPopup>
  );
}
