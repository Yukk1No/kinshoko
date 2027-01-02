import { createContext, type ReactNode, useCallback, useContext, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Undo, XSmall } from "kubai-icons-react/line";
import { Progress } from "./Progress";
import { ScrollArea } from "./ScrollArea";
import { Tip } from "./Tip";

/** 语气只落在图标的颜色上：`error`、`alert` 染红，其余不变。 */
export type NoticeTone = "success" | "info" | "alert" | "error";

/** 通知里的进度条：`label` 是读屏名称。 */
export type NoticeProgress = { label: string; value: number; max: number };

/**
 * 通知卡上的一个操作。`main` 是做完之后顺手的下一步（浅樱粉底），`quiet` 是先放下不管（没有底），不写就是白底细边。
 * 撤销写 `{ kind: "undo" }`：只放图标，名称是共用的 `shell:toast.undo`。
 */
export type NoticeAction =
  | {
      kind?: "main" | "quiet";
      label: string;
      /** 文字单独念出来不够清楚时的读屏名称。 */
      name?: string;
      /** 悬停说明。 */
      hint?: string;
      disabled?: boolean;
      onClick: () => void;
    }
  | { kind: "undo"; onClick: () => void };

/** 操作按钮的类名，轻提示的 Toast.Action 也用它。 */
export const noticeActionClass = (kind?: "main" | "quiet") => `k-notice-action${kind ? ` is-${kind}` : ""}`;

/** 撤销图标：轻提示与通知卡同一颗。 */
export const undoIcon = <Undo size={16} strokeWidth={1.75} trigger="parent" aria-hidden="true" />;

/** 关闭键里的 ×。 */
export const closeIcon = <XSmall size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />;

function Action({ action }: { action: NoticeAction }) {
  const { t } = useTranslation("shell");
  if (action.kind === "undo")
    return (
      <Tip label={t("toast.undo")} side="top">
        <button
          type="button"
          className={`${noticeActionClass("main")} is-icon`}
          aria-label={t("toast.undo")}
          data-kubai-trigger
          onClick={action.onClick}
        >
          {undoIcon}
        </button>
      </Tip>
    );
  const button = (
    <button
      type="button"
      className={noticeActionClass(action.kind)}
      aria-label={action.name}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      {action.label}
    </button>
  );
  return action.hint ? (
    <Tip label={action.hint} side="top">
      {button}
    </Tip>
  ) : (
    button
  );
}

/** 正文里的一行。`role` 给会变的状态（status）或报错（alert）。 */
export function NoticeLine({
  tone,
  role,
  children,
}: {
  tone?: "warn" | "danger";
  role?: "status" | "alert";
  children: ReactNode;
}) {
  return (
    <span className={`k-notice-line${tone ? ` is-${tone}` : ""}`} role={role}>
      {children}
    </span>
  );
}

/** 一排张数：每项一个元素，数字放在 `<b>` 里；没做成的一项加 `is-danger`。 */
export function NoticeStats({ children }: { children: ReactNode }) {
  return <span className="k-notice-stats">{children}</span>;
}

/** 卡片里的一个选择（如切换任务）：`label` 在左，控件占满余下的宽。 */
export function NoticeField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="k-notice-field">
      {label}
      {children}
    </div>
  );
}

/** `join` 登记一张卡，返回的函数撤掉登记；有卡登记着，窗口角上才有这一列。 */
type LaneHandle = { list: HTMLElement | null; join: () => () => void };
const Lane = createContext<LaneHandle | null>(null);

/** 每个窗口一次，由 `ToastProvider` 用：`provide` 包住内容，`lane` 放在轻提示后面。 */
export function useNoticeLane(): { provide: (children: ReactNode) => ReactNode; lane: ReactNode } {
  const [list, setList] = useState<HTMLElement | null>(null);
  const [cards, setCards] = useState(0);
  const join = useCallback(() => {
    setCards((n) => n + 1);
    return () => setCards((n) => n - 1);
  }, []);
  // 多到要滚动时停在最下面：新出现的那张总在眼前。
  // biome-ignore lint/correctness/useExhaustiveDependencies(cards): 每多或少一张都重新停到最下面
  useLayoutEffect(() => {
    if (list) list.scrollTop = list.scrollHeight;
  }, [list, cards]);
  const handle = useMemo(() => ({ list, join }), [list, join]);
  return {
    provide: (children) => <Lane value={handle}>{children}</Lane>,
    lane: cards > 0 && (
      <ScrollArea lane="menu" className="k-notice-lane">
        <div ref={setList} className="k-notice-list" />
      </ScrollArea>
    ),
  };
}

/**
 * 右下角的通知卡：正在进行的任务、等画师回答的问题、要留着看的结果（design/ui-system/notifications.md）。
 * 写在哪个组件里都行，自己停到右下角那一列；渲染着就在，不渲染就收起。做完一件事的一句话用 `useToast`，不用它。
 *
 * 新出现的在最下面。没有正文时操作与标题同一行，有正文或进度时操作在最下面一行，都靠右。
 */
export function NoticeCard({
  label,
  role,
  icon,
  tone = "info",
  title,
  meta,
  children,
  progress,
  actions = [],
  onClose,
  closeLabel,
}: {
  /** 整张卡的读屏名称。 */
  label: string;
  /** 要画师回答的问题写 `alert`，出现时念出来。 */
  role?: "alert";
  /** 16 px 的图标。 */
  icon: ReactNode;
  tone?: NoticeTone;
  title: ReactNode;
  /** 标题右边的读数，如 6 / 6。 */
  meta?: ReactNode;
  /** 正文：`NoticeLine`、`NoticeStats`、`NoticeField`。 */
  children?: ReactNode;
  progress?: NoticeProgress;
  /** 靠右排，最要紧的放最后。 */
  actions?: readonly NoticeAction[];
  /** 给了就在左上角放关闭键。 */
  onClose?: () => void;
  closeLabel?: string;
}) {
  const { t } = useTranslation("shell");
  const lane = useContext(Lane);
  const join = lane?.join;
  useLayoutEffect(() => join?.(), [join]);
  if (!lane?.list) return null;
  // 两份备份的时间可能写成同一行，所以不拿文字当 key。
  const buttons = actions.map((action, index) => <Action key={index} action={action} />);
  const inline = !children && !progress;
  return createPortal(
    // 外面这层让卡片不是相邻的 section：设置页 section + section 的间距不会加到卡片之间。
    <div className="k-notice-slot">
      <section className="k-notice k-task" role={role} aria-label={label} data-tone={tone}>
        <div className="k-notice-row">
          <span className="k-notice-icon" aria-hidden="true">
            {icon}
          </span>
          <div className="k-notice-text">
            <div className="k-notice-head">
              <b className="k-notice-title">{title}</b>
              {meta && <span className="k-notice-meta">{meta}</span>}
            </div>
            {children}
            {progress && <Progress {...progress} />}
            {!inline && buttons.length > 0 && <div className="k-notice-actions">{buttons}</div>}
          </div>
          {inline && buttons}
        </div>
        {onClose && (
          <Tip label={closeLabel ?? t("toast.dismiss")} side="top">
            <button
              type="button"
              className="k-notice-close"
              aria-label={closeLabel ?? t("toast.dismissLabel")}
              onClick={onClose}
              data-kubai-trigger
            >
              {closeIcon}
            </button>
          </Tip>
        )}
      </section>
    </div>,
    lane.list,
  );
}
