import { Dialog } from "@base-ui/react/dialog";
import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import { XSmall } from "kubai-icons-react/line";
import { useCallback, useRef, type ComponentProps, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { isImeComposing } from "../keymap/KeymapRegistry";
import { DialogHeight } from "./DialogHeight";
import { registerDialog } from "./dialogOrigin";
import { ScrollArea } from "./ScrollArea";

type InitialFocus = ComponentProps<typeof Dialog.Popup>["initialFocus"];

const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

/** 对话框底部操作区：右对齐前由调用方放 `.k-grow` 或左侧补充操作。 */
export function DialogFooter({ children }: { children: ReactNode }) {
  return <div className="k-dialog-foot">{children}</div>;
}

/**
 * 标题与底栏之间的正文：唯一会滚的一段，标题和底栏留在原处（design/ui-system/layout-rules.md）。
 * `autoHeight` 时这一段同时是 DialogHeight，高度随内容过渡。
 */
function DialogBody({ autoHeight = false, children }: { autoHeight?: boolean; children: ReactNode }) {
  const Body = autoHeight ? DialogHeight : "div";
  // 正文是滚动区的视口；细滑块落在对话框右边的内边距里（lane="inset"），正文不让出宽度。
  return (
    <ScrollArea lane="inset" className="k-dialog-body-area">
      <Body className="k-dialog-body">{children}</Body>
    </ScrollArea>
  );
}

function guardClose(onChange: (open: boolean) => void, busy: boolean, required = false) {
  return (next: boolean, details: { reason: string; event: Event; cancel: () => void }) => {
    const blockEscape =
      details.reason === "escape-key" &&
      (required || (details.event instanceof KeyboardEvent && isImeComposing(details.event)));
    if (!next && (busy || blockEscape)) details.cancel();
    else onChange(next);
  };
}

export type DialogPurpose = "info" | "form" | "required";

type DialogLabelProps = { title: ReactNode; "aria-label"?: string } | { title?: undefined; "aria-label": string };

type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description?: ReactNode;
  footer?: ReactNode;
  className?: string;
  busy?: boolean;
};

type DialogShellProps = DialogProps &
  DialogLabelProps & {
    purpose: DialogPurpose;
    titleClassName?: string;
    children: ReactNode;
    closeLabel?: string;
    showClose?: boolean;
    autoHeight?: boolean;
    initialFocus?: InitialFocus;
  };

/**
 * 通用模态框外壳（#739/#743/#763）：`purpose` 决定关闭语义。
 * info 允许 Esc 与点遮罩、默认带右上角关闭；form 不让自己点遮罩丢输入、默认不带关闭叉；required 必须明确响应。
 * `busy` 为真时表示异步提交中，不改 `purpose` 语义，但统一拦截 Esc、点遮罩与关闭叉。
 * 可见标题通过 `title` 渲染；无可见标题的步骤弹窗必须显式提供 `aria-label`。
 * 初始焦点落在对话框容器本身（不画焦点环），按 Tab 再进入内部焦点顺序；特定表单可显式覆盖。
 * 竖排节奏、正文滚动与固定底栏都由外壳给，调用方只定宽度和正文里的内容排版。
 * 叠在另一个对话框上时也画自己的遮罩（`forceRender`；Base UI 默认不给嵌套的画），底下那层压暗并轻微模糊
 * （ui-dock.css「叠在对话框上的遮罩」）。
 */
export function DialogShell({
  open,
  onOpenChange,
  purpose,
  title,
  "aria-label": ariaLabel,
  titleClassName = "k-title",
  description,
  children,
  footer,
  className,
  closeLabel,
  showClose = purpose === "info",
  autoHeight = false,
  busy = false,
  initialFocus,
}: DialogShellProps) {
  const popup = useRef<HTMLDivElement>(null);
  const attach = useCallback((node: HTMLDivElement | null) => {
    popup.current = node;
    const detach = registerDialog(node);
    return () => {
      popup.current = null;
      detach?.();
    };
  }, []);
  const { t } = useTranslation("shell");
  return (
    <Dialog.Root
      open={open}
      disablePointerDismissal={purpose !== "info" || busy}
      onOpenChange={guardClose(onOpenChange, busy, purpose === "required")}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="k-backdrop" forceRender />
        <Dialog.Popup
          ref={attach}
          initialFocus={initialFocus ?? popup}
          aria-label={ariaLabel}
          className={classes("k-dialog", className)}
        >
          {showClose && (
            <Dialog.Close
              className="k-icon-btn k-dialog-x"
              disabled={busy}
              aria-label={closeLabel ?? t("dialogClose")}
              data-kubai-trigger
            >
              <XSmall size={14} strokeWidth={1.75} trigger="parent" />
            </Dialog.Close>
          )}
          {(title || description) && (
            <div className="k-dialog-head">
              {title && <Dialog.Title className={titleClassName}>{title}</Dialog.Title>}
              {description && <Dialog.Description className="k-dialog-desc">{description}</Dialog.Description>}
            </div>
          )}
          <DialogBody autoHeight={autoHeight}>{children}</DialogBody>
          {footer && <DialogFooter>{footer}</DialogFooter>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * 危险/不可撤销确认外壳（#739/#743/#763）：没有右上角关闭，Base UI 的 AlertDialog 禁止点遮罩；
 * Esc 仍可取消，`busy` 时拦截关闭。初始焦点必须由 `cancelRef` 落在“取消”按钮，不能落到危险主按钮。
 */
export function AlertDialog(
  props: DialogProps & {
    title: ReactNode;
    children?: ReactNode;
    cancelRef: RefObject<HTMLButtonElement | null>;
  },
) {
  const { open, onOpenChange, title, description, children, footer, className, busy = false, cancelRef } = props;
  return (
    <BaseAlertDialog.Root open={open} onOpenChange={guardClose(onOpenChange, busy)}>
      <BaseAlertDialog.Portal>
        <BaseAlertDialog.Backdrop className="k-backdrop" forceRender />
        <BaseAlertDialog.Popup
          ref={registerDialog}
          initialFocus={cancelRef}
          className={classes("k-dialog", "is-alert", className)}
        >
          <div className={classes("k-dialog-head", !!description && "has-description")}>
            <BaseAlertDialog.Title className="k-title">{title}</BaseAlertDialog.Title>
          </div>
          {(description || children) && (
            <DialogBody>
              {description && (
                <BaseAlertDialog.Description className="k-dialog-desc">{description}</BaseAlertDialog.Description>
              )}
              {children}
            </DialogBody>
          )}
          {footer && <DialogFooter>{footer}</DialogFooter>}
        </BaseAlertDialog.Popup>
      </BaseAlertDialog.Portal>
    </BaseAlertDialog.Root>
  );
}
