import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import type { CaptureAction } from "../bindings/CaptureAction";
import type { FrozenScreen } from "../bindings/FrozenScreen";
import type { OriginalPixels } from "../bindings/OriginalPixels";
import { cancelCapture, captureReadout, captureReady, captureUrl, finishCapture, frozenScreen } from "../ipc";
import {
  defaultSelection,
  dragSelection,
  editSelection,
  reachEdges,
  selectionPart,
  selectionRect,
  stepResizeSelection,
  toDevicePx,
  type Grip,
  type Point,
  type Rect,
  type SelectionPart,
} from "./pixels";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Copy,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Pin,
  Plus,
  Sliders,
  XSmall,
} from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Dock } from "../ui/Dock";
import { FollowDock } from "../ui/FollowDock";
import { OriginalStar } from "../ui/OriginalStar";
import { Tip } from "../ui/Tip";
import { useDebouncedStatus } from "../ui/useDebouncedStatus";
import { keymapRegistry } from "../keymap/registry";

/** 太小的选区多半是误点，不截。 */
const MIN_SIZE = 4;
/** 选区的边与角向内外各伸出这么多 CSS 像素都算按在上面。 */
const GRIP_REACH = 6;
/** 指针按下到松开位移不超过这个 CSS 像素数时视为单点（两点定角），避免与拖动框选冲突。 */
const CLICK_THRESHOLD = 4;
/** 键盘与步进按钮每次移动或缩放的默认步长（CSS 像素，按 dpr 换算到物理像素）。 */
const STEP_CSS = 16;
/** 截图窗口的按键动作对应的结束方式。 */
const CAPTURE_KEYS = {
  "capture.cancel": "cancel",
  "capture.pin": "pin",
  "capture.copy": "copy",
} as const satisfies Record<string, CaptureAction | "cancel">;
const isCaptureKey = (action: string): action is keyof typeof CAPTURE_KEYS => Object.hasOwn(CAPTURE_KEYS, action);
/** 手柄画在四角与四边中点。 */
const HANDLES: Grip[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/**
 * 框选窗口（F1）：盖住一台显示器（让出最下面一行，不被当成全屏程序，#230），显示冻结的屏幕。拖动框选，Enter／F3／双击钉住，
 * Ctrl+C 复制，Esc 取消。有选区时与常见截图工具一样：按住选区内部拖动是移动，按住边或角是调整大小，在选区外拖动重新框选；
 * 右键先清掉选区，没有选区时再右键取消。选区下方 14 px 跟着一个 dock：读数、复制、钉住、取消（#98）。
 * 读数（#103）：选区完全落在一张登记为来源的参考图上（结果是参考视图）时为原图对应区域的原始像素，
 * 带上 logo 的星；其余情况为屏幕像素。来源在冻结时已定，遮蔽中的图不登记，按截图处理。
 *
 * 按下复制／钉住后，窗口留到结果可用才由原生端隐藏（#127）：其间 dock 换成进度、不再接受操作，
 * 读大原图要等一会儿时画师立刻看得到反馈。
 *
 * 窗口预先建好、用完只隐藏（#129）：每次会话开始或结束，原生端发 `capture-session`，页面丢掉上一次的
 * 选区，重新取冻结屏幕（结束时取到 null）。
 *
 * 坐标一律用物理像素：冻结屏幕的 CSS 尺寸 = 物理像素 / dpr，正好原位；选区来自 pointer 事件的
 * 小数坐标乘 dpr（鼠标事件只有整 CSS 像素，110% 下会差 ±1 物理像素）。
 */
export function CaptureOverlay() {
  const [screen, setScreen] = useState<FrozenScreen | null>(null);
  useEffect(() => {
    let alive = true;
    let sequence = 0;
    const refresh = () => {
      if (!alive) return;
      const request = ++sequence;
      setScreen(null);
      void frozenScreen().then(
        (next) => {
          if (alive && request === sequence) {
            document.documentElement.dataset.captureListening = "true";
            setScreen(next);
          }
        },
        () => {
          if (alive && request === sequence) delete document.documentElement.dataset.captureListening;
        },
      );
    };
    const off = listen("capture-session", refresh);
    void off.then(() => {
      if (!alive) return;
      refresh();
    });
    return () => {
      alive = false;
      delete document.documentElement.dataset.captureListening;
      void off.then((f) => f());
    };
  }, []);
  return screen && <CaptureSelection key={screen.image} screen={screen} />;
}

function CaptureSelection({ screen }: { screen: FrozenScreen }) {
  const { t } = useTranslation("desktop", { keyPrefix: "capture" });
  const [rect, setRect] = useState<Rect | null>(null);
  const [dragging, setDragging] = useState(false);
  /** 两点定角模式下已点下的第一个角；Esc、右键或取消指针时清零。 */
  const [firstCorner, setFirstCorner] = useState<Point | null>(null);
  const { status: regionStatus, announce: announceStatus, clear: clearStatus } = useDebouncedStatus();
  /** 已确认、正在等结果的动作。 */
  const [busy, setBusy] = useState<CaptureAction | null>(null);
  /** 当前选区的读数（见下）；会话变了就丢掉。 */
  const [readout, setReadout] = useState<{ rect: Rect; original: OriginalPixels | null } | null>(null);
  /** 按下时的指针位置、按在选区的哪里、当时的选区、是否已超过拖动阈值；松开后为 null。 */
  const start = useRef<{ at: Point; part: SelectionPart; rect: Rect | null; moved: boolean } | null>(null);
  /** 指针在选区的哪里，决定光标；拖动中保持按下时的部分。 */
  const [hover, setHover] = useState<SelectionPart>("outside");
  const dpr = window.devicePixelRatio;

  const usable = rect !== null && rect.width >= MIN_SIZE && rect.height >= MIN_SIZE;

  // 选区每次变化都问一次读数（拖动中按帧合并，松手时立即问一次）；只认与当前选区相同的回复。
  useEffect(() => {
    if (!rect || !usable) return;
    let alive = true;
    const settle = (original: OriginalPixels | null) => {
      if (alive) setReadout({ rect, original });
    };
    const token = screen.image.slice("screen/".length);
    const ask = () => {
      captureReadout(rect, token).then(settle, () => settle(null));
    };
    if (!dragging) {
      ask();
      return () => {
        alive = false;
      };
    }
    const frame = requestAnimationFrame(ask);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
    };
  }, [screen, rect, usable, dragging]);
  const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  const original = readout && rect && same(readout.rect, rect) ? readout.original : null;

  const announceRegion = (next: Rect, immediate = false) => {
    announceStatus(t("regionStatus", { x: next.x, y: next.y, width: next.width, height: next.height }), immediate);
  };

  const createDefault = () => {
    if (busy) return;
    const next = defaultSelection(screen, MIN_SIZE);
    setFirstCorner(null);
    setRect(next);
    announceRegion(next, true);
  };

  const stepPx = (fine = false) => (fine ? 1 : Math.max(1, Math.round(STEP_CSS * dpr)));

  const adjustRegion = (member: string, immediate = false, fine = false) => {
    if (busy || !rect) return;
    const step = stepPx(fine);
    let next = rect;
    switch (member) {
      case "moveLeft":
        next = editSelection(rect, "inside", -step, 0, screen);
        break;
      case "moveRight":
        next = editSelection(rect, "inside", step, 0, screen);
        break;
      case "moveUp":
        next = editSelection(rect, "inside", 0, -step, screen);
        break;
      case "moveDown":
        next = editSelection(rect, "inside", 0, step, screen);
        break;
      case "widen":
        next = stepResizeSelection(rect, step, 0, screen, MIN_SIZE);
        break;
      case "narrow":
        next = stepResizeSelection(rect, -step, 0, screen, MIN_SIZE);
        break;
      case "taller":
        next = stepResizeSelection(rect, 0, step, screen, MIN_SIZE);
        break;
      case "shorter":
        next = stepResizeSelection(rect, 0, -step, screen, MIN_SIZE);
        break;
      default:
        return;
    }
    if (next !== rect) {
      setRect(next);
      announceRegion(next, immediate);
    }
  };

  const finish = (action: CaptureAction | "cancel") => {
    if (busy) return;
    if (action === "cancel") return void cancelCapture(screen.image.slice("screen/".length));
    if (!rect || !usable) return;
    setBusy(action);
    // 成功与失败都由原生端隐藏窗口并发 capture-session；这里只防止回复丢失时一直停在进度上。
    finishCapture(rect, action, screen.image.slice("screen/".length)).catch(() => setBusy(null));
  };

  // 截图窗口是独立页面，自己接一处窗口监听；键位登记在声明表的 capture 作用域（#839 D-K2）。
  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    const inTools = e.target instanceof Element && !!e.target.closest(".capture-tools");
    const onButton = e.target instanceof Element && !!e.target.closest(".capture-tools button, .capture-tip button");
    // 聚焦在 dock 或提示按钮上时，Enter 与 Space 只执行那个按钮。
    if ((e.key === "Enter" || e.key === " ") && onButton) return;
    const action = keymapRegistry.match(e, "capture")?.action;
    if (!action) return;
    if (action === "capture.cancel") {
      e.preventDefault();
      if (firstCorner) {
        setFirstCorner(null);
        clearStatus();
        return;
      }
      finish("cancel");
      return;
    }
    if (action === "capture.createRegion") {
      if (busy || rect) return;
      e.preventDefault();
      createDefault();
      return;
    }
    if (action === "capture.move" || action === "capture.resize") {
      if (busy || !rect || inTools) return;
      e.preventDefault();
      const map: Record<string, string> =
        action === "capture.move"
          ? { ArrowLeft: "moveLeft", ArrowRight: "moveRight", ArrowUp: "moveUp", ArrowDown: "moveDown" }
          : { ArrowLeft: "narrow", ArrowRight: "widen", ArrowUp: "shorter", ArrowDown: "taller" };
      const member = map[e.key];
      if (member) adjustRegion(member, false, e.altKey);
      return;
    }
    if (!isCaptureKey(action)) return;
    e.preventDefault();
    finish(CAPTURE_KEYS[action]);
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => handleKey(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const at = (e: PointerEvent): Point => ({
    x: toDevicePx(e.clientX, dpr),
    y: toDevicePx(e.clientY, dpr),
  });

  /** 拖动中的选区，拖到显示器边上时补到边缘（框选窗口让出了最下面一行，#230）。 */
  const drag = (previous: Rect | null, from: Point, to: Point) => {
    const next = dragSelection(previous, from, to);
    return next && next !== previous ? reachEdges(next, screen) : next;
  };

  const partAt = (point: Point) => (rect ? selectionPart(rect, point, Math.round(GRIP_REACH * dpr)) : "outside");

  /** 拖动到 `to` 时的选区：选区外重新框选，内部移动，边或角调整大小。 */
  const follow = (to: Point) => {
    const gesture = start.current;
    if (!gesture) return;
    const { at: from, part, rect: before } = gesture;
    if (part === "outside" || !before) setRect((previous) => drag(previous, from, to));
    else setRect(editSelection(before, part, to.x - from.x, to.y - from.y, screen));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (busy || (e.target as HTMLElement).closest(".capture-tools, .capture-tip")) return;
    if (e.button === 2) {
      if (firstCorner) {
        setFirstCorner(null);
        clearStatus();
        return;
      }
      if (!rect) return finish("cancel");
      setRect(null);
      setHover("outside");
      clearStatus();
      return;
    }
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const point = at(e);
    const part = partAt(point);
    start.current = { at: point, part, rect, moved: false };
    setHover(part);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent) => {
    const gesture = start.current;
    if (gesture) {
      const point = at(e);
      if (!gesture.moved) {
        const threshold = Math.round(CLICK_THRESHOLD * dpr);
        if (Math.hypot(point.x - gesture.at.x, point.y - gesture.at.y) > threshold) {
          gesture.moved = true;
          if (firstCorner) setFirstCorner(null);
        }
      }
      if (gesture.moved || gesture.rect !== null) follow(point);
    } else if (!busy && !(e.target as HTMLElement).closest(".capture-tools, .capture-tip")) {
      setHover(partAt(at(e)));
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    const gesture = start.current;
    if (!gesture) return;
    const point = at(e);
    start.current = null;
    setDragging(false);
    if (!gesture.moved && gesture.rect === null) {
      if (!firstCorner) {
        setFirstCorner(point);
        announceStatus(t("cornerPlaced", { x: point.x, y: point.y }), true);
      } else {
        const next = reachEdges(selectionRect(firstCorner, point), screen);
        if (next.width >= MIN_SIZE && next.height >= MIN_SIZE) {
          setFirstCorner(null);
          setRect(next);
          announceRegion(next, true);
        } else {
          setFirstCorner(point);
          announceStatus(t("cornerPlaced", { x: point.x, y: point.y }), true);
        }
      }
      return;
    }
    if (gesture.part === "outside" || !gesture.rect) setRect((previous) => drag(previous, gesture.at, point));
    else setRect(editSelection(gesture.rect, gesture.part, point.x - gesture.at.x, point.y - gesture.at.y, screen));
  };
  const onPointerCancel = () => {
    start.current = null;
    setDragging(false);
    setFirstCorner(null);
  };

  const css = (px: number) => `${px / dpr}px`;
  return (
    <div
      className={busy ? "capture is-busy" : "capture"}
      style={busy || hover === "outside" ? undefined : { cursor: hover === "inside" ? "move" : `${hover}-resize` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).closest(".capture-tools, .capture-tip")) finish("pin");
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="sr-only" role="status">
        {regionStatus}
      </span>
      <img
        className="capture-screen"
        alt=""
        draggable={false}
        src={captureUrl(screen.image)}
        style={{ width: css(screen.width), height: css(screen.height) }}
        onLoad={() => void captureReady(screen.image.slice("screen/".length))}
        onError={() => void cancelCapture(screen.image.slice("screen/".length))}
      />
      {!rect && <div className="capture-shade" />}
      {!rect && firstCorner && (
        <span
          className="capture-corner"
          aria-hidden="true"
          style={{ left: css(firstCorner.x), top: css(firstCorner.y) }}
        />
      )}
      {rect && (
        <div
          className="capture-selection"
          style={{
            left: css(rect.x),
            top: css(rect.y),
            width: css(rect.width),
            height: css(rect.height),
          }}
        >
          {HANDLES.map((grip) => (
            <span key={grip} className={`capture-handle is-${grip}`} aria-hidden="true" />
          ))}
        </div>
      )}
      {usable && !dragging && (
        <FollowDock
          className="capture-tools"
          bounds={{ width: innerWidth, height: innerHeight }}
          anchor={{ x: rect.x / dpr, y: rect.y / dpr, width: rect.width / dpr, height: rect.height / dpr }}
        >
          <Dock
            label={t("label")}
            onSelect={(id, member) => {
              if (id === "adjust" && member) adjustRegion(member, true);
              else finish(id as CaptureAction | "cancel");
            }}
            readout={
              busy ? (
                <span role="status">
                  {t(
                    busy === "copy"
                      ? original
                        ? "copyingOriginal"
                        : "copying"
                      : original
                        ? "pinningOriginal"
                        : "pinning",
                  )}
                </span>
              ) : original ? (
                <Tip label={t("originalPixels")} side="top">
                  <span className="k-original">
                    {original.width} × {original.height}
                    <span className="sr-only">{t("originalPixels")}</span>
                    <OriginalStar />
                  </span>
                </Tip>
              ) : (
                <Tip label={t("screenPixels")} side="top">
                  <span>
                    {rect.width} × {rect.height}
                    <span className="sr-only">{t("screenPixels")}</span>
                  </span>
                </Tip>
              )
            }
            items={[
              {
                id: "adjust",
                label: t("adjust"),
                icon: <Sliders size={18} strokeWidth={1.75} trigger="parent" />,
                disabled: !!busy,
                trayKeepOpen: true,
                tray: [
                  {
                    id: "moveLeft",
                    label: t("moveLeft"),
                    icon: <ArrowLeft size={16} strokeWidth={1.75} trigger="parent" />,
                  },
                  { id: "moveUp", label: t("moveUp"), icon: <ArrowUp size={16} strokeWidth={1.75} trigger="parent" /> },
                  {
                    id: "moveDown",
                    label: t("moveDown"),
                    icon: <ArrowDown size={16} strokeWidth={1.75} trigger="parent" />,
                  },
                  {
                    id: "moveRight",
                    label: t("moveRight"),
                    icon: <ArrowRight size={16} strokeWidth={1.75} trigger="parent" />,
                  },
                  {
                    id: "narrow",
                    label: t("narrow"),
                    icon: (
                      <span className="capture-step-icon" aria-hidden="true">
                        <MoveHorizontal size={14} strokeWidth={1.75} trigger="parent" />
                        <Minus size={11} strokeWidth={2} trigger="none" />
                      </span>
                    ),
                  },
                  {
                    id: "widen",
                    label: t("widen"),
                    icon: (
                      <span className="capture-step-icon" aria-hidden="true">
                        <MoveHorizontal size={14} strokeWidth={1.75} trigger="parent" />
                        <Plus size={11} strokeWidth={2} trigger="none" />
                      </span>
                    ),
                  },
                  {
                    id: "shorter",
                    label: t("shorter"),
                    icon: (
                      <span className="capture-step-icon" aria-hidden="true">
                        <MoveVertical size={14} strokeWidth={1.75} trigger="parent" />
                        <Minus size={11} strokeWidth={2} trigger="none" />
                      </span>
                    ),
                  },
                  {
                    id: "taller",
                    label: t("taller"),
                    icon: (
                      <span className="capture-step-icon" aria-hidden="true">
                        <MoveVertical size={14} strokeWidth={1.75} trigger="parent" />
                        <Plus size={11} strokeWidth={2} trigger="none" />
                      </span>
                    ),
                  },
                ],
              },
              {
                id: "copy",
                label: t("copy"),
                icon: <Copy size={18} strokeWidth={1.75} trigger="parent" />,
                shortcut: "Ctrl C",
                disabled: !!busy,
              },
              {
                id: "pin",
                label: t("pin"),
                icon: <Pin size={18} strokeWidth={1.75} trigger="parent" />,
                shortcut: "Enter",
                tone: "primary",
                disabled: !!busy,
              },
              "sep",
              {
                id: "cancel",
                label: t("cancel"),
                icon: <XSmall size={18} strokeWidth={1.75} trigger="parent" />,
                shortcut: "Esc",
                tone: "danger",
                disabled: !!busy,
              },
            ]}
          />
        </FollowDock>
      )}
      {!rect && (
        <div className="capture-tip">
          <span>{firstCorner ? t("cornerTip") : t("tip")}</span>
          {!firstCorner && (
            <button type="button" className="capture-tip-btn" onClick={createDefault}>
              {t("createDefault")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
