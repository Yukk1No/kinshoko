import { useLayoutEffect, useRef } from "react";
import { escapeKey } from "../keymap/escape";
import { RecoveryNotice } from "../ui/Recovery";
import { recoveryText } from "../ui/recoveryText";

/** 查看器没能显示：占住查看器的位置，打开时同样接过焦点，Esc 与“关闭”都回到图片墙。 */
export function ViewerRecovery({ retry, onClose }: { retry: () => void; onClose: () => void }) {
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => root.current?.focus(), []);
  return (
    <section
      ref={root}
      className="viewer"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (escapeKey(e)) onClose();
      }}
    >
      <RecoveryNotice
        title={recoveryText("renderViewer")}
        actions={[
          { label: recoveryText("renderRetry"), onClick: retry },
          { label: recoveryText("renderClose"), onClick: onClose },
        ]}
      />
    </section>
  );
}
