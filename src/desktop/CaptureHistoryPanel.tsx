import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { ContextMenu } from "@base-ui/react/context-menu";
import type { CaptureEntry } from "../bindings/CaptureEntry";
import { startCapture } from "../ipc";
import { errorText } from "../ipc/commandError";
import { useMirrorErrorReport } from "../ipc/useBackendMirror";
import { keymapRegistry } from "../keymap/registry";
import { useSaveDestination } from "../library/SaveDestination";
import { useWidth } from "../shell/paneFit";
import { useDevicePixelRatio } from "../ui/devicePixelRatio";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import {
  clearSelection,
  clickSelection,
  emptySelectionModel,
  moveSelection,
  selectAllSelection,
} from "../ui/selectionModel";
import { RetryNotice } from "../ui/RetryNotice";
import { ScrollArea } from "../ui/ScrollArea";
import { useToast } from "../ui/Toast";
import { CaptureEmpty } from "./CaptureEmpty";
import { captureDays, dayAt, dayLabel } from "./captureGallery";
import { CaptureDock, CaptureMenu, type CaptureMenuActions, type CaptureMenuTarget } from "./CaptureMenus";
import { CapturePreview } from "./CapturePreview";
import type { CaptureRequest, CaptureRequestHandled, OpenReference } from "./captureRequest";
import { CaptureTile, type CaptureTileHandlers, type ThumbnailIssue } from "./CaptureTile";
import { type FocusPick, useFocusAfter } from "./deskFocus";
import { retryCaptureHistory, useCaptureHistory } from "./desktopMirrors";
import { tileOpen, useCaptureActions } from "./useCaptureActions";
import { useCaptureCollect } from "./useCaptureCollect";

/** 侧栏纸宽到这以下（窄窗）Dock 收成紧凑档，与样式表的容器查询同一条线。 */
const COMPACT_BELOW = 196;
/** 卡片左边 10 px、右边 16 px（让出滑块的命中区）；还没量到宽度时按 248 px 纸宽算。 */
const GALLERY_PADDING = 26;
const FALLBACK_CARD = 222;

/** 卡片与 Dock 跟着侧栏实时排版，只有缩略图请求等设备像素宽稳定下来。 */
function useThumbnailWidth(width: number) {
  const dpr = useDevicePixelRatio();
  const target = Math.ceil((width > GALLERY_PADDING ? width - GALLERY_PADDING : FALLBACK_CARD) * dpr);
  const [px, setPx] = useState(target);
  useEffect(() => {
    if (target === px) return;
    const timer = window.setTimeout(() => setPx(target), 120);
    return () => window.clearTimeout(timer);
  }, [target, px]);
  return px;
}

/**
 * 截图（#62 / #149）：最近的截图从新到旧排成一列，画幅保比例并封顶。点卡片钉住（桌面上已有就提到最前），
 * 右键“再钉一张”；底条复制、收藏、查看大图；删除不先确认，8 秒内可撤销。多选时纸底升起小 Dock。
 * “收藏”直存到截图收藏记住的位置，提示上可以“换位置”；已收藏的卡片“再收藏到…”或“在图库里查看”。
 * 键盘：焦点在卡片上时 Enter 钉住、Space 查看大图、Ctrl C 复制、Delete 删除、Ctrl A 全选、Esc 退出选择、↑↓ 换卡片。
 */
export function CaptureHistoryPanel({
  request,
  onRequestHandled,
  onOpenReference,
  preview,
}: {
  request?: CaptureRequest | null;
  onRequestHandled?: CaptureRequestHandled;
  onOpenReference?: OpenReference;
  preview?: { host: HTMLElement | null; id: string | null; onChange: (id: string | null) => void };
}) {
  const { t, i18n } = useTranslation("desktop", { keyPrefix: "history" });
  const toast = useToast();
  const { value: entries, error } = useCaptureHistory();
  const reportError = useCallback((e: unknown) => toast.error(errorText(e)), [toast]);
  // 第一次就没读出来写在面板里（带“重试”）；读出来以后再读失败才用提示。
  useMirrorErrorReport(entries ? error : null, reportError);

  const [root, setRoot] = useState<HTMLElement | null>(null);
  const gallery = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  rootRef.current = root;
  const width = useWidth(root);
  const compact = width > 0 && width <= COMPACT_BELOW;
  const thumbPx = useThumbnailWidth(width);

  const restoreFocus = useFocusAfter(rootRef);
  // 返回、删除和撤销共用落点。收起侧栏后，卡片和空态都不能接收焦点。
  const focusAfter = (pick: FocusPick) =>
    restoreFocus(
      (pane) =>
        pane.ownerDocument.querySelector<HTMLElement>('.rail [data-section="captures"][aria-expanded="false"]') ??
        pick(pane),
    );
  const actions = useCaptureActions(entries, focusAfter);
  const collecting = useCaptureCollect(entries);

  const ids = useMemo(() => entries?.map((entry) => entry.id) ?? [], [entries]);
  const entry = (id: string) => entries?.find((e) => e.id === id) ?? null;
  const groups = useMemo(() => captureDays(entries ?? []), [entries]);
  const [today, setToday] = useState(() => new Date().setHours(0, 0, 0, 0));
  useEffect(() => {
    const midnight = new Date(today).setHours(24, 0, 0, 0);
    const timer = window.setTimeout(() => setToday(new Date().setHours(0, 0, 0, 0)), midnight - Date.now());
    return () => window.clearTimeout(timer);
  }, [today]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: dayLabel reads the current locale
  const days = useMemo(
    () =>
      groups.map(({ key, entries }) => ({
        key,
        entries,
        label: groups.length > 1 ? dayLabel(key, today) : null,
        // Invalidate memoized times without remounting focused cards.
        clock: { isToday: key === today, currentYear: new Date(key).getFullYear() === new Date(today).getFullYear() },
      })),
    [groups, today, i18n.language],
  );
  const [selection, setSelection] = useState(() => clearSelection(emptySelectionModel));
  // 已删掉的不算选中。
  const selected = useMemo(() => new Set(ids.filter((id) => selection.selected.has(id))), [ids, selection.selected]);
  const multi = selected.size > 0;
  const selectAll = () => setSelection((s) => selectAllSelection(s.model, ids));
  const clear = () => setSelection((s) => clearSelection(s.model));
  /** 回执只移除发起时这批里收成的截图，保留等待期间的勾选和取消。 */
  const afterCollect = (list: readonly string[]) => {
    if (!multi) return;
    const batch = new Set(list);
    return (failed: string[]) => {
      const failures = new Set(failed);
      setSelection((s) => {
        const next = new Set(s.selected);
        for (const id of batch) if (!failures.has(id)) next.delete(id);
        return { model: s.model, selected: next };
      });
    };
  };

  const [missing, setMissing] = useState<ReadonlyMap<string, ThumbnailIssue>>(new Map());
  const removedIds = useRef(new Set<string>());
  // 列表刷新时清掉已删除的记录，包含批量清理和别处删除。快速撤销可能跳过中间的空档，
  // 所以也记下本次删掉的 ID，等列表回来再重载，避免向已经删除的截图请求缩略图。
  useLayoutEffect(() => {
    const removed = removedIds.current;
    removedIds.current = new Set();
    setMissing((current) => {
      if (!current.size) return current;
      const present = new Set(ids);
      const next = new Map(current);
      for (const id of current.keys()) if (!present.has(id) || removed.has(id)) next.delete(id);
      return next.size === current.size ? current : next;
    });
  }, [ids]);
  const updateThumbnail = (id: string, issue: ThumbnailIssue | undefined) =>
    setMissing((current) => {
      const next = new Map(current);
      if (issue) next.set(id, issue);
      else next.delete(id);
      return next;
    });
  const { id: previewId, onChange: changePreview } = preview ?? {};
  /** Space 打开 / 收起大图之后那一下按钮的键盘点击不算钉住（焦点回到卡片时 Space 松开会点到它）。 */
  const swallowKeyClick = useRef(false);
  const [flash, setFlash] = useState<string | null>(null);

  const saving = useSaveDestination();
  const libraryReady = saving.providers.some((p) => !p.registration.unavailable && p.sidebar);
  const blockedFor = (entry: CaptureEntry | null) =>
    !libraryReady ? t("noLibraryToCollect") : entry?.collectionState === "unavailable" ? t("collectionUnknown") : null;
  const libraryName = useCallback(
    (libraryId: string) =>
      saving.providers.find((p) => p.registration.library.id === libraryId)?.registration.library.name ?? null,
    [saving.providers],
  );

  const openReference = (shown: CaptureEntry) => {
    const first = shown.collected[0];
    if (first) onOpenReference?.(first.libraryId, first.imageId);
  };
  const removeMany = (list: readonly string[]) =>
    void actions.remove(list).then((removed) => {
      if (!removed?.length) return;
      const gone = new Set(removed);
      for (const id of gone) removedIds.current.add(id);
      // 等回执时可能又勾了别的：只放下真正删掉的那几张。
      setSelection((s) => {
        const next = new Set(s.selected);
        for (const id of gone) next.delete(id);
        const model = s.model.anchor && gone.has(s.model.anchor) ? emptySelectionModel : s.model;
        return { model, selected: next };
      });
    });
  const collectDirect = (list: string[]) => void collecting.collect(list, afterCollect(list));
  const collectTo = (list: string[]) => collecting.collectTo(list, afterCollect(list));

  const activate = (id: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) => {
    const additive = modifiers.ctrlKey || modifiers.metaKey || modifiers.shiftKey;
    if (multi || additive) {
      setSelection((s) =>
        clickSelection(s.model, ids, selected, id, multi && !additive ? { ctrlKey: true } : modifiers),
      );
      return;
    }
    if (!missing.has(id)) actions.pin(id, "recallOrPin");
  };
  const togglePreview = (id: string | null) => {
    swallowKeyClick.current = true;
    if (id === null && previewId) focusAfter(tileOpen(previewId));
    changePreview?.(id);
  };

  const handlers: CaptureTileHandlers = {
    onOpen: (id: string, e: MouseEvent) => {
      if (e.detail === 0 && swallowKeyClick.current) {
        swallowKeyClick.current = false;
        return;
      }
      swallowKeyClick.current = false;
      activate(id, e);
    },
    onToggle: (id) => {
      activate(id, { ctrlKey: true });
      // 勾不占 Tab 位：点完把焦点交还卡片（同图片墙），Space、Enter 仍是看大图与打开，不是再点一次勾。
      if (root) tileOpen(id)(root)?.focus({ preventScroll: true });
    },
    onCopy: actions.copy,
    onCollect: (shown) =>
      shown.collectionState === "collected" && shown.collected.length > 0
        ? collectTo([shown.id])
        : collectDirect([shown.id]),
    onPreview: (id) => togglePreview(id),
    onDelete: (id) => removeMany([id]),
    onThumbnail: updateThumbnail,
  };
  // 卡片只在事件触发时读取最新选择与动作，避免每次拖宽、切换选择都让整列 memo 失效。
  const handlersRef = useRef(handlers);
  useLayoutEffect(() => {
    handlersRef.current = handlers;
  });

  // 别的窗口送来的请求：collect 打开收藏对话框；reveal 等列表读到后找出那一张，滚到看得见、聚焦并闪一下。
  // 每个序号只处理一次；列表第一次就读不出来时交给面板里的错误，不报“找不到”。
  const handledSeq = useRef<number | null>(null);
  const handleRequest = useEffectEvent((next: CaptureRequest) => {
    if (handledSeq.current === next.seq) return;
    if (next.kind === "collect") collecting.collectTo([next.id]);
    else if (!entries) {
      if (!error) return;
    } else if (!entry(next.id)) toast.show({ title: t("revealGone"), tone: "info" });
    else {
      const target = root && tileOpen(next.id)(root);
      if (!target) return;
      target.scrollIntoView({ block: "nearest" });
      target.focus({ preventScroll: true });
      setFlash(next.id);
    }
    handledSeq.current = next.seq;
    onRequestHandled?.(next.seq);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: 列表读到、读不出来或面板挂上时，等着的请求再试一次
  useEffect(() => {
    if (request) handleRequest(request);
  }, [request, entries, error, root]);
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1200);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // 只认真落在侧栏里的按键：React 事件会顺着组件树从别处挂出去的浮层冒上来。
    if (!(e.target instanceof Element) || !e.currentTarget.contains(e.target) || e.target.closest("[role='menu']"))
      return;
    const tile = e.target.closest<HTMLElement>(".capture-tile");
    const id = tile?.dataset.id ?? null;
    if (tile && isMenuKey(e)) {
      e.preventDefault();
      openMenuAt(tile);
      return;
    }
    // 按键只在焦点落在侧栏里时到这里：对话框与菜单会把焦点带走，所以不用 noOverlayOpen——
    // 那边把提示（Base UI 的非模态 role="dialog"）也算作浮层，复制或删除后的几秒里快捷键会失灵。
    const action = keymapRegistry.match(e.nativeEvent, "captures")?.action;
    if (!action) return;
    if (
      (action === "captures.open" || action === "captures.preview") &&
      e.target.closest("button:not(.capture-tile-open)")
    )
      return;
    const usable = id !== null && !missing.has(id);
    const step = (delta: -1 | 1) => {
      const at = id ? ids.indexOf(id) : -1;
      const next = ids[at + delta];
      if (!next || !root) return;
      e.preventDefault();
      if (e.shiftKey && id) setSelection((s) => moveSelection(s.model, ids, selected, id, next, { shiftKey: true }));
      const target = tileOpen(next)(root);
      target?.focus();
      target?.scrollIntoView({ block: "nearest" });
    };
    if (action === "captures.previous" || action === "captures.next")
      return step(action === "captures.previous" ? -1 : 1);
    if (action === "captures.open" && id) activate(id);
    else if (action === "captures.preview" && usable) togglePreview(id);
    else if (action === "captures.copy" && usable) actions.copy(id);
    else if (action === "captures.delete" && (multi || id)) removeMany(multi ? [...selected] : [id!]);
    else if (action === "captures.selectAll") selectAll();
    else if (action === "captures.stopSelecting" && multi) {
      e.stopPropagation();
      clear();
    } else return;
    e.preventDefault();
  };

  // 右键：按点到哪里决定菜单（卡片、选中的几张或空白处）。
  const canClean = useMemo(() => entries?.some((e) => e.collectionState === "uncollected") ?? false, [entries]);
  const [menuAt, setMenuAt] = useState<string | null>(null);
  const menuTarget: CaptureMenuTarget | null = (() => {
    if (!entries || entries.length === 0) return null;
    const shown = menuAt ? entry(menuAt) : null;
    if (!shown) return { kind: "blank", canSelectAll: true, canClean };
    if (multi && selected.has(shown.id))
      return { kind: "selection", ids: [...selected], collectBlocked: blockedFor(null) };
    return { kind: "card", entry: shown, issue: missing.get(shown.id), collectBlocked: blockedFor(shown) };
  })();
  const menuActions: CaptureMenuActions = {
    retry: (id) => updateThumbnail(id, "retrying"),
    pin: (id) => actions.pin(id, "recallOrPin"),
    pinAgain: (id) => actions.pin(id, "duplicate"),
    preview: (id) => togglePreview(id),
    copy: actions.copy,
    collect: collectDirect,
    collectTo,
    openInLibrary: openReference,
    remove: removeMany,
    pinMany: (list) => void actions.pinMany(list),
    selectAll,
    clean: () => void actions.clearUncollected(),
  };

  const previewed = previewId ? entry(previewId) : null;
  // 大图里的那张删掉了（这里删的或别处删的）：收起大图。
  useLayoutEffect(() => {
    if (previewId && entries && !previewed) changePreview?.(null);
  }, [previewId, entries, previewed, changePreview]);

  return (
    <ContextMenu.Root>
      {/* 按天分组：拖滑块时气泡写出滑块中点旁那一天（design/ui-system/scroll-area.md）。 */}
      <ScrollArea className="capture-history-area" bubble={(y) => dayAt(gallery.current, y)}>
        <ContextMenu.Trigger
          render={
            <section
              ref={setRoot}
              className="capture-history"
              aria-label={t("label")}
              aria-busy={entries === null && !error ? true : undefined}
              onKeyDown={onKeyDown}
              onContextMenu={(e) => {
                const tile = (e.target as Element).closest<HTMLElement>(".capture-tile");
                setMenuAt(tile?.dataset.id ?? null);
              }}
            />
          }
        >
          {entries === null ? (
            error ? (
              // 贴在纸顶、边距同画廊：和读取时的占位在同一块位置。
              <div className="capture-gallery">
                <RetryNotice
                  variant="inline"
                  reason={errorText(error)}
                  label={t("retry")}
                  onRetry={retryCaptureHistory}
                />
              </div>
            ) : (
              <div className="capture-gallery" aria-hidden="true">
                <section className="capture-day">
                  {["16 / 9", "4 / 3", "1 / 1"].map((ratio) => (
                    <div key={ratio} className="capture-skeleton" style={{ aspectRatio: ratio }} />
                  ))}
                </section>
              </div>
            )
          ) : entries.length === 0 ? (
            <CaptureEmpty onStart={() => void startCapture().catch(reportError)} onError={reportError} />
          ) : (
            <div ref={gallery} className="capture-gallery" data-multi={multi || undefined}>
              {days.map((day) => (
                <section key={day.key} className="capture-day" aria-label={day.label ?? undefined}>
                  {day.label && <h3 className="capture-day-head k-description">{day.label}</h3>}
                  {day.entries.map((shown) => (
                    <CaptureTile
                      key={shown.id}
                      {...day.clock}
                      entry={shown}
                      selected={selected.has(shown.id)}
                      multi={multi}
                      thumbPx={thumbPx}
                      issue={missing.get(shown.id)}
                      flash={flash === shown.id}
                      collectBlocked={blockedFor(shown)}
                      libraryName={libraryName}
                      handlers={handlersRef}
                    />
                  ))}
                </section>
              ))}
            </div>
          )}
          {multi && (
            <CaptureDock
              count={selected.size}
              compact={compact}
              collectBlocked={blockedFor(null)}
              onSelect={(id) => {
                const list = [...selected];
                if (id === "pin") void actions.pinMany(list);
                else if (id === "collect") collectDirect(list);
                else if (id === "delete") removeMany(list);
                else clear();
              }}
            />
          )}
        </ContextMenu.Trigger>
      </ScrollArea>
      <CaptureMenu target={menuTarget} actions={menuActions} />
      {collecting.dialogs}
      {preview?.host && (
        <CapturePreview
          host={preview.host}
          entry={previewed}
          onBack={() => togglePreview(null)}
          onPin={(shown) => actions.pin(shown.id, "recallOrPin")}
          onCopy={(shown) => actions.copy(shown.id)}
          onDelete={(shown) => removeMany([shown.id])}
        />
      )}
    </ContextMenu.Root>
  );
}
