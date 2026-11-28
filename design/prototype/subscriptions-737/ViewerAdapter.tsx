import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
import { ArrowDownToLine, Check, ExternalLink, FlipHorizontal2, FolderInput, FolderOpen, Heart, PanelRight, RotateCw, Scan } from "lucide-react";
import type { DockItem } from "../../../src/ui/Dock";
import { MenuItem, MenuSeparator } from "../../../src/ui/Menu";
import { Viewer } from "../../../src/viewer/Viewer";
import { useViewerFlight } from "../../../src/viewer/ViewerFlight";
import { grounds, OneToOne, swatch, type Background } from "../../../src/viewer/ViewerParts";
import { noticeAnchor, rowTopOf } from "../../../src/wall/noticeAnchor";
import { NOTICE_VARS } from "../../../src/wall/WallFloats";
import type { BrowserCard } from "../../../src/wall/Wall";
import { parseWorkPageId } from "./artwork";
import { formatDestinationName, protoStore } from "./store";
import { ProtoViewerProvider, type ProtoViewerAdapterValue } from "./viewerBridge";
import { derivePageModel, deriveWorkModel } from "./workState";
import { ViewerContextMenuContent } from "./WorkMenus";

const GROUND_LABELS: Record<Background, string> = {
  dark: "深灰",
  mid: "中灰",
  light: "浅灰",
  checker: "棋盘格",
};

export function ViewerAdapter({
  wallHost,
  viewing,
  setViewing,
  sequence,
  safe,
  inspectorOpen,
  onToggleInspector,
  onExitWork,
}: {
  wallHost: RefObject<HTMLDivElement | null>;
  viewing: BrowserCard | null;
  setViewing: (card: BrowserCard | null) => void;
  sequence: readonly BrowserCard[];
  safe: boolean;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onExitWork: (workId: string) => void;
}) {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const flight = useViewerFlight({ viewing, safe, host: wallHost, instant: false });
  const activeCard = flight.card;
  const lastViewedIdRef = useRef<string | null>(null);
  if (viewing) lastViewedIdRef.current = viewing.id;

  // 查看器打开期间接管通知锚点，放在 Dock 上方 12 px（AccountFloat 已隐藏）
  useLayoutEffect(() => {
    const host = wallHost.current;
    if (!activeCard || !host) return;
    const root = document.documentElement;
    root.dataset.noticeHost = "subscriptions-viewer";
    const measure = () => {
      const box = host.getBoundingClientRect();
      if (box.width === 0) return;
      const dock = host.querySelector<HTMLElement>(".viewer-dock");
      const rowTop = dock ? rowTopOf(dock) : 76;
      const anchor = noticeAnchor({
        host: box,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        inset: 24,
        rowTop,
      });
      root.style.setProperty("--k-notice-right", `${anchor.right}px`);
      root.style.setProperty("--k-notice-bottom", `${anchor.bottom}px`);
      root.style.setProperty("--k-notice-max", `${anchor.maxWidth}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    const dockEl = host.querySelector(".viewer-dock");
    if (dockEl) observer.observe(dockEl);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      if (root.dataset.noticeHost === "subscriptions-viewer") {
        delete root.dataset.noticeHost;
        for (const name of NOTICE_VARS) root.style.removeProperty(name);
      }
    };
  }, [activeCard, wallHost]);

  const parsed = activeCard ? parseWorkPageId(activeCard.id) : null;
  const work = parsed ? snap.works.get(parsed.workId) : undefined;
  const pageIndex = parsed?.pageIndex ?? 0;

  const viewingIndex = viewing ? sequence.findIndex((c) => c.id === viewing.id) : -1;
  const position =
    viewingIndex >= 0 ? { index: viewingIndex, total: sequence.length } : undefined;

  const step = (delta: -1 | 1) => {
    if (viewingIndex < 0) return;
    const next = sequence[viewingIndex + delta];
    if (next) setViewing(next);
  };

  const exitViewer = () => {
    const id = lastViewedIdRef.current;
    flight.back();
    setViewing(null);
    if (id) {
      const p = parseWorkPageId(id);
      onExitWork(p?.workId ?? id);
    }
  };

  // 安全模式开启隐藏了正在看的 R-18 作品时自动退出
  useEffect(() => {
    if (viewing && work && safe && work.explicit) {
      flight.cut();
      setViewing(null);
    }
  }, [viewing, work, safe, flight, setViewing]);

  const adapter = useMemo<ProtoViewerAdapterValue | null>(() => {
    if (!work) return null;
    const workModel = deriveWorkModel(work, snap.busyMap.get(work.id), snap.libraries);
    const pageModel = derivePageModel(work, pageIndex, snap.busyMap.get(work.id), snap.libraries);
    const destText = formatDestinationName(snap.pixivDestination, snap.libraries);
    const title = workModel.isMultiPage
      ? `${work.title}  ${pageIndex + 1} / ${workModel.totalPages}`
      : work.title;

    const buildCollectedMenu = (libId: string, libName: string, isPageScoped: boolean) => (
      <>
        <MenuItem
          icon={<FolderOpen size={14} />}
          onClick={() => {
            setViewing(null);
            protoStore.viewWorkInLibrary(libId, work.id, pageIndex);
          }}
        >
          在图库「{libName}」里查看
        </MenuItem>
        <MenuItem
          icon={<FolderInput size={14} />}
          onClick={() =>
            void protoStore.collectWorksOrPages({
              workId: work.id,
              pages: isPageScoped ? [pageIndex] : null,
              forceChoose: true,
            })
          }
        >
          {isPageScoped ? "将这一页收到别处…" : "收到别处…"}
        </MenuItem>
        <MenuItem
          icon={<RotateCw size={14} />}
          onClick={() =>
            void protoStore.collectWorksOrPages({
              workId: work.id,
              pages: isPageScoped ? [pageIndex] : null,
              again: true,
            })
          }
        >
          {isPageScoped ? "再收一次这一页" : "再收一次"}
        </MenuItem>
        {isPageScoped && workModel.missingCount > 0 && (
          <>
            <MenuSeparator />
            <MenuItem
              icon={<ArrowDownToLine size={14} />}
              onClick={() => void protoStore.collectWorksOrPages({ workId: work.id, pages: workModel.missingPages })}
            >
              补收其余 {workModel.missingCount} 页
            </MenuItem>
          </>
        )}
      </>
    );

    const subscriptionSlots = (): DockItem[] => {
      if (workModel.isAnimation) {
        return [
          {
            id: "sub-heart",
            label: workModel.bookmarked ? "取消 pixiv 收藏" : "在 pixiv 收藏",
            tone: workModel.bookmarked ? undefined : "primary",
            pressed: workModel.bookmarked,
            disabled: workModel.busyAny,
            note: workModel.bookmarked ? "不影响图库" : "动图不收进图库",
            icon: <Heart size={19} fill={workModel.bookmarked ? "currentColor" : "none"} strokeWidth={1.75} />,
          },
        ];
      }

      if (workModel.isMultiPage) {
        const workSlot: DockItem = !workModel.bookmarked
          ? {
              id: "sub-work-primary",
              label: workModel.coverage === "full" ? "在 pixiv 收藏" : "收藏",
              tone: "primary",
              disabled: workModel.busyAny,
              note:
                workModel.coverage === "full"
                  ? "作品已全部收进图库"
                  : `在 pixiv 收藏并收进全部 ${workModel.totalPages} 页`,
              icon: <Heart size={19} strokeWidth={1.75} />,
            }
          : {
              id: "sub-work-heart",
              label: "取消 pixiv 收藏",
              pressed: true,
              disabled: workModel.busyBookmark || workModel.busyUnbookmark,
              note: "图库里的图仍保留",
              icon: <Heart size={19} fill="currentColor" strokeWidth={1.75} />,
            };

        const primaryLib = pageModel.pageLibraries[0];
        const pageSlot: DockItem = pageModel.isPageCollected && primaryLib
          ? {
              id: "sub-page-collected",
              label: `第 ${pageIndex + 1} / ${workModel.totalPages} 页已收`,
              pressed: true,
              icon: <Check size={19} strokeWidth={2} />,
              menuWidth: 224,
              menu: buildCollectedMenu(primaryLib.id, primaryLib.name, true),
            }
          : {
              id: "sub-page-collect",
              label: "只收这一页",
              tone: workModel.bookmarked ? "primary" : undefined,
              disabled: pageModel.busyCollect,
              note: `第 ${pageIndex + 1} / ${workModel.totalPages} 页，不写 pixiv 收藏`,
              icon: <ArrowDownToLine size={19} strokeWidth={1.75} />,
            };

        return [workSlot, pageSlot];
      }

      // 单页可收作品（Q5：已收勾弹出向上小菜单，不意外跳走）
      if (!workModel.bookmarked && workModel.coverage === "none") {
        return [
          {
            id: "sub-work-primary",
            label: "收藏",
            tone: "primary",
            disabled: workModel.busyAny,
            note: `同时收进 ${destText}`,
            icon: <Heart size={19} strokeWidth={1.75} />,
          },
        ];
      }
      if (!workModel.bookmarked && workModel.coverage === "full") {
        return [
          {
            id: "sub-work-primary",
            label: "在 pixiv 收藏",
            tone: "primary",
            disabled: workModel.busyAny,
            note: "已收进图库",
            icon: <Heart size={19} strokeWidth={1.75} />,
          },
        ];
      }
      if (workModel.bookmarked && workModel.coverage === "none") {
        return [
          {
            id: "sub-work-collect",
            label: "收进图库",
            tone: "primary",
            disabled: workModel.busyCollect,
            note: destText,
            icon: <ArrowDownToLine size={19} strokeWidth={1.75} />,
          },
          {
            id: "sub-work-heart",
            label: "取消 pixiv 收藏",
            pressed: true,
            disabled: workModel.busyBookmark || workModel.busyUnbookmark,
            icon: <Heart size={19} fill="currentColor" strokeWidth={1.75} />,
          },
        ];
      }
      // (full, bookmarked)
      const primaryLib = workModel.collectedLibraries[0]!;
      return [
        {
          id: "sub-work-heart",
          label: "取消 pixiv 收藏",
          pressed: true,
          disabled: workModel.busyBookmark || workModel.busyUnbookmark,
          icon: <Heart size={19} fill="currentColor" strokeWidth={1.75} />,
        },
        {
          id: "sub-work-collected",
          label: "已收进图库",
          pressed: true,
          icon: <Check size={19} strokeWidth={2} />,
          menuWidth: 220,
          menu: buildCollectedMenu(primaryLib.id, primaryLib.name, false),
        },
      ];
    };

    return {
      title,
      dockItems: ({ background, inspectorOpen: open, flipped }) => [
        { id: "fit", label: "适应窗口", icon: <Scan size={19} strokeWidth={1.75} />, shortcut: "0" },
        { id: "pixels", label: "原始像素", icon: <OneToOne />, shortcut: "1" },
        {
          id: "flip",
          label: "水平翻转",
          icon: <FlipHorizontal2 size={19} strokeWidth={1.75} />,
          shortcut: "H",
          pressed: flipped,
        },
        "sep",
        ...subscriptionSlots(),
        "sep",
        { id: "open-pixiv", label: "在 pixiv 打开", icon: <ExternalLink size={19} strokeWidth={1.75} /> },
        {
          id: "ground",
          label: "背景",
          icon: swatch(background),
          trayValue: background,
          tray: grounds.map((g) => ({ id: g, label: GROUND_LABELS[g], icon: swatch(g) })),
        },
        {
          id: "inspector",
          label: open ? "隐藏详情" : "显示详情",
          icon: <PanelRight size={19} strokeWidth={1.75} />,
          shortcut: "I",
        },
      ],
      handleDock: (id, member, handlers) => {
        if (id === "fit" || id === "pixels") {
          handlers.reset(id);
          return true;
        }
        if (id === "flip") {
          handlers.toggleFlip();
          return true;
        }
        if (id === "ground" && member) {
          handlers.setBackground(member as Background);
          return true;
        }
        if (id === "inspector") {
          handlers.onToggleInspector?.();
          return true;
        }
        if (id === "open-pixiv") {
          window.open(`https://www.pixiv.net/artworks/${work.id}`, "_blank", "noopener,noreferrer");
          return true;
        }
        if (id === "sub-work-primary") {
          void protoStore.runPrimaryAction(work.id);
          return true;
        }
        if (id === "sub-work-collect") {
          void protoStore.collectWorksOrPages({ workId: work.id, pages: workModel.missingPages });
          return true;
        }
        if (id === "sub-work-heart" || id === "sub-heart") {
          if (workModel.bookmarked) void protoStore.unbookmarkWork(work.id);
          else void protoStore.bookmarkOnly(work.id);
          return true;
        }
        if (id === "sub-page-collect") {
          void protoStore.collectWorksOrPages({ workId: work.id, pages: [pageIndex] });
          return true;
        }
        return false;
      },
      renderMenu: ({ reset, flipped, toggleFlip, background, setBackground, inspectorOpen: open, onToggleInspector: toggle }) => (
        <ViewerContextMenuContent
          work={work}
          pageIndex={pageIndex}
          reset={reset}
          flipped={flipped}
          toggleFlip={toggleFlip}
          background={background}
          setBackground={setBackground}
          inspectorOpen={open}
          onToggleInspector={toggle}
          onCloseViewer={() => setViewing(null)}
        />
      ),
    };
  }, [work, pageIndex, snap.busyMap, snap.libraries, snap.pixivDestination, setViewing]);

  return (
    <ProtoViewerProvider value={adapter}>
      {activeCard && (
        <Viewer
          key={flight.session}
          flight={flight.attr}
          hideImage={flight.hideImage}
          onPlaced={flight.onPlaced}
          libraryId={activeCard.libraryId}
          card={{ ...activeCard, id: activeCard.imageId ?? activeCard.id }}
          onClose={() => setViewing(null)}
          onBack={exitViewer}
          position={position}
          onStep={step}
          inspectorOpen={inspectorOpen}
          onToggleInspector={onToggleInspector}
        />
      )}
      {flight.flier}
    </ProtoViewerProvider>
  );
}
