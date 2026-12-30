import { Popover } from "@base-ui/react/popover";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DeskLayoutPreview } from "../bindings/DeskLayoutPreview";
import type { LayoutAction } from "../bindings/LayoutAction";
import { placeDeskLayout } from "../ipc";
import { errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { deskLayoutMirror } from "../state/desk";
import { ScrollArea } from "../ui/ScrollArea";
import { useToast } from "../ui/Toast";

type Confirmation = { previous: DeskLayoutPreview; action: LayoutAction; target: Positions; groupId: string };

type Positions = DeskLayoutPreview["current"];

function samePositions(current: Positions, target: Positions) {
  if (current.length !== target.length) return false;
  return target.every(({ x, y, width, height }, i) => {
    const r = current[i];
    return r && x === r.x && y === r.y && width === r.width && height === r.height;
  });
}

function confirmedToken(next: DeskLayoutPreview | null, { previous, action, target }: Confirmation) {
  if (
    !next ||
    next.token === previous.token ||
    next.width !== previous.width ||
    next.height !== previous.height ||
    !samePositions(next.current, target)
  )
    return null;
  // 连续靠边保留第一次排布前的位置，还原则消耗它。
  const restored =
    action === "restore"
      ? next.restore === null
      : next.restore && samePositions(next.restore, previous.restore ?? previous.current);
  return restored ? next.token : null;
}

/** 只画屏幕内的相对位置，不读取桌面图像、画图软件或参考图。 */
function Diagram({ preview, action }: { preview: DeskLayoutPreview; action: LayoutAction | null }) {
  const { t } = useTranslation("desktop");
  const { width, height } = preview;
  const target = action && preview[action] ? action : "current";
  const rects = preview[target] ?? preview.current;
  // 叠在一起时只画叠放轮廓。靠边的预览里各自占一行，编号始终按同一个顺序。
  const numbered = !rects.some((a, i) =>
    rects
      .slice(0, i)
      .some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height),
  );
  return (
    <div className="desk-diagram">
      <div
        className="desk-screen"
        aria-hidden="true"
        style={{ aspectRatio: width / height, maxWidth: (152 * width) / height }}
      >
        {rects.map((r, i) => (
          <span
            key={i}
            style={{
              left: `${(100 * r.x) / width}%`,
              top: `${(100 * r.y) / height}%`,
              width: `${(100 * r.width) / width}%`,
              height: `${(100 * r.height) / height}%`,
            }}
          >
            {numbered && <span>{i + 1}</span>}
          </span>
        ))}
      </div>
      <span className="k-description">{t(`layout.${target}`)}</span>
    </div>
  );
}

export function DeskLayout({ groupId }: { groupId: string }) {
  const { t, i18n } = useTranslation("desktop");
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [sample, setSample] = useState<LayoutAction | null>(null);
  const [placing, setPlacing] = useState(false);
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const [notice, setNotice] = useState<{ message: string; confirmation?: Confirmation | string } | null>(null);
  const report = (message: string, confirmation?: Confirmation | string) => {
    if (heading.current?.closest(".desk-layout:not([data-ending-style])")) {
      setNotice({ message, confirmation });
    } else if (!confirmation) toast.error(message);
  };
  const { value, error, refreshing } = useBackendMirror(deskLayoutMirror, groupId, open);
  useMirrorErrorReport(error, (e) => report(errorText(e)));
  const preview = !error && !refreshing ? value : null;
  useEffect(() => {
    const pending = notice?.confirmation;
    if (!notice || typeof pending !== "object" || refreshing || error) return;
    const token = groupId === pending.groupId && confirmedToken(preview, pending);
    setNotice(token ? { message: notice.message, confirmation: token } : null);
  }, [notice, preview, refreshing, error, groupId]);
  const success = preview && notice?.confirmation === preview.token ? notice.message : "";
  const refresh = () => deskLayoutMirror.invalidate(groupId);

  const place = async (action: LayoutAction) => {
    const target = preview?.[action];
    if (busy.current || !preview || !target || samePositions(preview.current, target)) return;
    busy.current = true;
    setPlacing(true);
    setNotice(null);
    heading.current?.focus({ preventScroll: true });
    let reread = true;
    try {
      const result = await placeDeskLayout(groupId, preview.token, action);
      if (result.kind === "applied") {
        // 预览和提交共用后端排布锁。事件先读完且旧凭据已被消费时，复用这次确认。
        const latest = deskLayoutMirror.snapshot(groupId);
        const confirmation = { previous: preview, action, target, groupId };
        const token = latest.error || latest.refreshing ? null : confirmedToken(latest.value, confirmation);
        reread = !token;
        report(t(action === "restore" ? "layout.restored" : "layout.applied"), token ?? confirmation);
      } else if (result.kind === "unconfirmed") {
        const positions = new Intl.ListFormat(i18n.language).format(result.positions.map(String));
        report(t("layout.unconfirmed", { positions }));
      } else {
        report(t(`layout.${result.kind}`));
      }
    } catch (e) {
      report(errorText(e));
    } finally {
      // IPC 返回的是结果，位置真相只从窗口确认后的预览重读。
      if (reread) refresh();
      setSample(null);
      setPlacing(false);
      busy.current = false;
    }
  };

  function choice(action: LayoutAction) {
    if (!preview?.[action]) return null;
    return (
      <button
        type="button"
        className={`k-btn is-sm${action === "restore" ? " is-quiet" : ""}`}
        disabled={placing || samePositions(preview.current, preview[action])}
        onPointerEnter={() => setSample(action)}
        onPointerLeave={() => setSample(null)}
        onFocus={() => setSample(action)}
        onBlur={() => setSample(null)}
        onClick={() => void place(action)}
      >
        <span className="k-label">{t(`layout.${action}`)}</span>
      </button>
    );
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setSample(null);
        setNotice(null);
        setOpen(next);
      }}
    >
      <Popover.Trigger className="k-btn is-xs is-quiet desk-shelf-act" aria-label={t("layout.title")}>
        <span className="k-label">{t("layout.open")}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="k-positioner" side="right" align="start" sideOffset={12} collisionPadding={12}>
          <Popover.Popup className="k-popup desk-layout" initialFocus={heading}>
            <ScrollArea lane="menu">
              <div className="desk-layout-content">
                <div className="desk-layout-head">
                  <Popover.Title ref={heading} tabIndex={-1} className="k-section-label">
                    {t("layout.title")}
                  </Popover.Title>
                  <span className="k-description" role="status">
                    {placing ? t("layout.placing") : success}
                  </span>
                </div>
                {notice && !notice.confirmation && (
                  <p className="k-error-text" role="alert">
                    {notice.message}
                  </p>
                )}
                {preview ? (
                  <>
                    <Diagram preview={preview} action={sample} />
                    <Popover.Description className="k-description">
                      {t(preview.restore ? "layout.undoHint" : "layout.hint")}
                    </Popover.Description>
                    <div className="desk-layout-sides">
                      {choice("left")}
                      {choice("right")}
                    </div>
                    {choice("restore")}
                  </>
                ) : (
                  <>
                    {!placing && !error && (
                      <p className="k-description" role="status">
                        {refreshing ? t("layout.pending") : t("layout.unavailable")}
                      </p>
                    )}
                    {!refreshing && !placing && (
                      <button
                        type="button"
                        className="k-btn is-sm"
                        onClick={() => {
                          setNotice(null);
                          refresh();
                        }}
                      >
                        <span className="k-label">{t("deskPanel.retry")}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </ScrollArea>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
