import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PixivWork } from "../bindings/PixivWork";
import type { MasonryWallHandle, WallTrayConfig } from "../wall/core";
import { TRAY_PAD } from "../wall/imageSets";
import { knownPageSizes, measurePageSizes, type PageSize, pageSizeKey } from "./pageSizes";
import { stackable } from "./PixivStack";
import {
  type OpenTray,
  pageItemId,
  type PixivWallItem,
  type WallSection,
  wallItems,
  withoutPages,
} from "./pixivWallItems";

/** 选页时底栏操作的是托盘里的页，不能在 pointerdown 时先关托盘、丢掉选择。 */
const TRAY_OUTSIDE = ".pw-dock:not([data-mode='selection'])";

/**
 * 订阅墙的托盘（#734，从 PixivWall.tsx 移出）：同一时刻只开一摞。各页尺寸没量过时先读，读好了才开，托盘一次排好；
 * 等着开的时候点到别处或按别的键就不再开。
 */
export function usePixivTray({
  shown,
  safe,
  wallRef,
  setSelected,
}: {
  shown: WallSection[];
  safe: boolean;
  wallRef: RefObject<MasonryWallHandle | null>;
  setSelected: Dispatch<SetStateAction<ReadonlySet<string>>>;
}) {
  /** 开着的托盘：哪一摞（格子 id），与打开时量好的各页尺寸。托盘开着时尺寸不再变，托盘外的格子不跳。 */
  const [tray, setTray] = useState<OpenTray | null>(null);
  /** 正在读各页尺寸、读好就开托盘的那一摞。 */
  const [waiting, setWaiting] = useState<{ id: string; key: string; controller: AbortController } | null>(null);
  const measuring = waiting?.id ?? null;

  const { wallSections, trayAt } = useMemo(() => wallItems(shown, tray), [shown, tray]);
  // 封印起飞前只为排版留下封面。托盘、测量和选区共用的索引当帧就排除成人作品。
  const itemById = useMemo(() => {
    const index = new Map<string, PixivWallItem>();
    for (const section of wallSections) {
      for (const item of section.items) {
        if (!safe || !item.work.explicit) index.set(item.id, item);
      }
    }
    return index;
  }, [wallSections, safe]);

  // 那一摞已不在结果里（换了安全模式、重读）：在渲染中就关上托盘、放下等着开的托盘，不留一帧打开着的状态。
  if (tray && (trayAt < 0 || !itemById.has(tray.id))) setTray(null);
  if (waiting) {
    const work = itemById.get(waiting.id)?.work;
    if (!work || !stackable(work) || pageSizeKey(work) !== waiting.key) setWaiting(null);
  }

  const live = useRef({ tray, itemById });
  useLayoutEffect(() => {
    live.current = { tray, itemById };
  }, [tray, itemById]);

  const request = useRef<AbortController | null>(null);

  // 换作品、卸载或移开焦点时，取消这一回测量并同时撤掉监听。
  useLayoutEffect(() => {
    if (!waiting) return;
    const { controller, id } = waiting;
    const cancel = (e: PointerEvent | KeyboardEvent) => {
      const hit =
        e.target instanceof Element ? e.target.closest<HTMLElement>("[data-wall-item], [data-wall-control]") : null;
      const same = (hit?.dataset.wallItem ?? hit?.dataset.wallControl) === id;
      if (same && (!("key" in e) || e.key === "Enter")) return;
      controller.abort();
      setWaiting(null);
    };
    const options = { capture: true, signal: controller.signal };
    document.addEventListener("pointerdown", cancel, options);
    document.addEventListener("keydown", cancel, options);
    return () => controller.abort();
  }, [waiting]);

  const openTray = useCallback(
    (hostId: string, work: PixivWork) => {
      if (!live.current.itemById.has(hostId) || live.current.tray?.id === hostId) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      const open = (sizes: PageSize[]) => {
        if (controller.signal.aborted) return;
        setWaiting(null);
        if (!live.current.itemById.has(hostId)) return;
        // 换一摞时，旧托盘里选中的页放下，只留它的封面（同图片墙）。
        const old = live.current.tray;
        if (old) setSelected((prev) => withoutPages(prev, old.id));
        wallRef.current?.prepareTrayOpen(
          hostId,
          sizes.map((_, page) => pageItemId(hostId, page)),
        );
        setTray({ id: hostId, sizes });
      };
      const sizes = knownPageSizes(work);
      if (sizes) return open(sizes);
      setWaiting({ id: hostId, key: pageSizeKey(work), controller });
      void measurePageSizes(work, controller.signal).then(open);
    },
    [setSelected, wallRef],
  );

  const closeTray = useCallback(() => setTray(null), []);
  const trayConfig = useMemo<WallTrayConfig | null>(
    () =>
      tray && trayAt >= 0
        ? {
            hostId: tray.id,
            at: trayAt,
            count: tray.sizes.length,
            pad: TRAY_PAD,
            className: "wall-tray",
            onClose: closeTray,
            closeOutsideSelector: TRAY_OUTSIDE,
          }
        : null,
    [tray, trayAt, closeTray],
  );

  return { tray, measuring, wallSections, itemById, openTray, trayConfig };
}
