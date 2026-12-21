import { Popover } from "@base-ui/react/popover";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DeskLayoutPreview } from "../bindings/DeskLayoutPreview";
import type { LayoutAction } from "../bindings/LayoutAction";
import { placeDeskLayout } from "../ipc";
import { errorText } from "../ipc/commandError";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { deskLayoutMirror } from "../state/desk";
import { ScrollArea } from "../ui/ScrollArea";
import { useToast } from "../ui/Toast";

function unchanged(preview: DeskLayoutPreview, action: LayoutAction) {
  return preview[action]?.every(({ x, y, width, height }, i) => {
    const r = preview.current[i];
    return r && x === r.x && y === r.y && width === r.width && height === r.height;
  });
}

/** 只画屏幕内的相对位置，不读取桌面图像、画图软件或参考图。 */
function Diagram({ preview, action }: { preview: DeskLayoutPreview; action: LayoutAction | null }) {
  const { t } = useTranslation("desktop");
  const { width, height } = preview;
  const target = action && preview[action] ? action : "current";
  return (
    <div className="desk-diagram">
      <div className="desk-screen" aria-hidden="true" style={{ aspectRatio: width / height, maxWidth: (152 * width) / height }}>
        {(preview[target] ?? preview.current).map((r, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: 编号就是窗口回执中的位置，没有组件状态
            key={i}
            style={{
              left: `${(100 * r.x) / width}%`,
              top: `${(100 * r.y) / height}%`,
              width: `${(100 * r.width) / width}%`,
              height: `${(100 * r.height) / height}%`,
            }}
          >
            {i + 1}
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
  const { value, error, refreshing } = useBackendMirror(deskLayoutMirror, groupId, open);
  useMirrorErrorReport(error, (e) => toast.error(errorText(e)));
  const preview = !error && !refreshing ? value : null;
  const refresh = () => deskLayoutMirror.invalidate(groupId);

  const place = async (action: LayoutAction) => {
    if (busy.current || !preview || !preview[action] || unchanged(preview, action)) return;
    busy.current = true;
    setPlacing(true);
    try {
      const result = await placeDeskLayout(groupId, preview.token, action);
      if (result.kind === "applied") {
        toast.show({ title: t(action === "restore" ? "layout.restored" : "layout.applied"), tone: "success" });
      } else if (result.kind === "unconfirmed") {
        const positions = new Intl.ListFormat(i18n.language).format(result.positions.map(String));
        toast.error(t("layout.unconfirmed", { positions }));
      } else {
        toast.error(t(`layout.${result.kind}`));
      }
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      // IPC 返回的是结果，位置真相只从窗口确认后的预览重读。
      refresh();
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
        disabled={placing || unchanged(preview, action)}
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
        setOpen(next);
      }}
    >
      <Popover.Trigger className="k-btn is-sm">
        <span className="k-label">{t("layout.title")}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="k-positioner" side="right" align="start" sideOffset={12} collisionPadding={12}>
          <Popover.Popup className="k-popup desk-layout">
            <ScrollArea lane="menu">
              <div className="desk-layout-content">
                <Popover.Title className="k-section-label">{t("layout.title")}</Popover.Title>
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
                    <p className="k-description" role="status">
                      {placing ? t("layout.placing") : refreshing ? t("layout.pending") : error ? errorText(error) : t("layout.unavailable")}
                    </p>
                    {!refreshing && !placing && (
                      <button type="button" className="k-btn is-sm" onClick={refresh}>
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
