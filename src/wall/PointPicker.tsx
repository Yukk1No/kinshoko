import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * 右键菜单关掉后在原来的指针处打开的名单。菜单先把焦点还给图片墙，浮层再拿走；关掉浮层时交回同一处。
 */
export function PointPicker({
  point,
  onClose,
  children,
}: {
  point: { x: number; y: number };
  onClose: () => void;
  /** `ready` 为假时先不打开；`close(restore)` 收起，`restore` 为真时把焦点交回去。 */
  children: (picker: { ready: boolean; anchor: HTMLElement | null; close: (restore: boolean) => void }) => ReactNode;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [origin, setOrigin] = useState<{ el: HTMLElement | null } | null>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      setOrigin({ el: document.activeElement instanceof HTMLElement ? document.activeElement : null }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  const close = (restore: boolean) => {
    onClose();
    if (restore) origin?.el?.focus({ preventScroll: true });
  };
  return createPortal(
    <>
      <span
        ref={anchor}
        aria-hidden="true"
        style={{ position: "fixed", left: point.x, top: point.y, width: 0, height: 0 }}
      />
      {children({ ready: origin !== null, anchor: anchor.current, close })}
    </>,
    document.body,
  );
}
