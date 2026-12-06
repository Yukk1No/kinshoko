import { useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { SelectionActionGate } from "../wall/SelectionActionGate";

/** A preview belongs to the view in which its targets and affected groups were read. */
export function DeletePreviewBoundary({
  targetView,
  onDismiss,
  children,
}: {
  targetView: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const { view } = useContext(SelectionActionGate);
  const [opened] = useState(() => ({ view, targetView }));
  const expired = opened.view !== view || opened.targetView !== targetView;
  useLayoutEffect(() => {
    if (expired) onDismiss();
  }, [expired, onDismiss]);
  return expired ? null : children;
}
