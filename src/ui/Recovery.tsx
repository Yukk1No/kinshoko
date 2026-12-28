import { TriangleAlert } from "kubai-icons-react/line";
import { DialogShell } from "./DialogShell";
import { EmptyState } from "./EmptyState";
import { recoveryText } from "./recoveryText";

export type RecoveryAction = { label: string; onClick: () => void };

const button = ({ label, onClick }: RecoveryAction, primary: boolean, disabled = false) => (
  <button
    key={label}
    type="button"
    className={primary ? "k-btn is-primary" : "k-btn"}
    disabled={disabled}
    onClick={onClick}
  >
    <span className="k-label">{label}</span>
  </button>
);

/** 一块界面没能显示时，在那一块里居中写明，下面是操作，第一个是主按钮（design/ui-system/components.md「出错恢复」）。 */
export function RecoveryNotice({ title, actions }: { title: string; actions: RecoveryAction[] }) {
  return (
    <div className="k-recovery" role="alert" aria-label={title}>
      <EmptyState
        size="page"
        icon={<TriangleAlert size={24} strokeWidth={1.75} trigger="none" />}
        title={title}
        actions={actions.map((action, i) => button(action, i === 0))}
      />
    </div>
  );
}

/** 对话框没能显示：换成共用外壳的对话框。Esc、点遮罩与右上角 × 都离开。对话框本来没开着时不显示。 */
export function RecoveryDialog({
  open,
  onClose,
  retry,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  retry: () => void;
  /** 正在离开，还没有结果：这时不能重试。 */
  busy?: boolean;
}) {
  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      purpose="info"
      title={recoveryText("renderDialog")}
      closeLabel={recoveryText("renderClose")}
      footer={button({ label: recoveryText("renderRetry"), onClick: retry }, true, busy)}
    >
      {null}
    </DialogShell>
  );
}
