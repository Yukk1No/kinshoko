import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useLayoutEffect,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { Toast } from "@base-ui/react/toast";
import { CircleAlert, CircleCheck, Info } from "kubai-icons-react/line";
import { escapeKey } from "../keymap/escape";
import {
  closeIcon,
  noticeActionClass,
  NoticeLane,
  NoticeLaneProvider,
  type NoticeProgress,
  type NoticeTone,
  undoIcon,
} from "./NoticeCard";
import { Progress } from "./Progress";
import { Tip } from "./Tip";

export type ToastTone = NoticeTone;
/**
 * Choosing an action closes the toast, unless `keepOpen` (the caller then updates it in place, e.g. 安装 → 正在下载).
 * 撤销 is `{ kind: "undo" }`: an icon button whose name (aria-label and hover tip) is the one shared `shell:toast.undo`.
 */
export type ToastAction =
  | { label: string; onClick: () => void; keepOpen?: boolean }
  | { kind: "undo"; onClick: () => void };
export type ToastOptions = {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  /** A progress bar under the text, for work the same toast reports on (e.g. a download). Pass it again with `update`. */
  progress?: NoticeProgress;
  /** ms; 0 keeps it until dismissed. Errors default to 0 so a real failure is never lost. */
  timeout?: number;
  action?: ToastAction;
  /** 撤销 next to a text `action` (e.g. 查看); without an `action` it is the same as `{ kind: "undo" }`. */
  undo?: () => void;
  /** Called once the toast closes, whether dismissed by the artist or closed by code. */
  onClose?: () => void;
  /**
   * 排队的常驻通知（#609）：同一时间只显示一条，关掉或处理完再出下一条；数字小的先出，同级按先来后到。
   * 次序见 `NOTICE_ORDER` 与 design/ui-system/interaction-flows.md。
   */
  queue?: number;
};

/** 排队通知的次序（#609）：先出影响眼下能不能用的，再出提醒，最后是整理类的。 */
export const NOTICE_ORDER = {
  loginExpired: 1,
  runtime: 2,
  libraryUpgrade: 3,
  backup: 4,
  update: 5,
  legacyNames: 6,
  eagleSmartFolders: 7,
} as const;
export type ToastApi = {
  show: (options: ToastOptions) => string;
  /** A real error: announced urgently, stays until 知道了 or its action is chosen. */
  error: (message: string, options?: Omit<ToastOptions, "title" | "tone">) => string;
  /** Replaces a shown toast's content in place (e.g. progress, or a failure after an action); keeps its onClose. */
  update: (id: string, options: Omit<ToastOptions, "onClose">) => void;
  close: (id: string) => void;
};

const Manager = createContext<ToastApi | null>(null);

/** 带操作（如“撤销”）的提示多留一会儿：看完再伸手去点要比读一句话久。悬停时照常暂停计时。 */
const ACTION_TIMEOUT = 8000;

/** 点“撤销”时，正在输入的那一处要留住焦点。 */
const keepFocusOnUndo = (event: MouseEvent) => {
  if (event.button !== 0 || !document.hasFocus()) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.hasAttribute("data-keep-focus-on-undo")) event.preventDefault();
};

function content({ title, description, tone = "info", timeout, action, undo, progress }: ToastOptions) {
  const error = tone === "error";
  return {
    title,
    description,
    type: tone,
    timeout: timeout ?? (error ? 0 : action || undo ? ACTION_TIMEOUT : 5000),
    priority: error ? ("high" as const) : ("low" as const),
    data: action && "kind" in action ? { undo: action.onClick, progress } : { action, undo, progress },
  };
}

function Bridge({ children }: { children: ReactNode }) {
  // The manager changes on every stack update. Its store methods stay stable.
  const { add, close, update } = Toast.useToastManager();
  const api = useMemo<ToastApi>(() => {
    /** 排队通知：正在显示的那一条，与等着的（按次序、先来后到）。 */
    let active: string | null = null;
    const waiting: { id: string; queue: number; options: ToastOptions }[] = [];
    let serial = 0;
    const present = (id: string, options: ToastOptions) => {
      active = id;
      add({
        ...content(options),
        id,
        onClose: () => {
          if (active === id) {
            active = null;
            const next = waiting.shift();
            if (next) present(next.id, next.options);
          }
          options.onClose?.();
        },
      });
    };
    const show = (options: ToastOptions): string => {
      const { queue, onClose } = options;
      if (queue === undefined) return add({ ...content(options), onClose });
      const id = `notice-${++serial}`;
      if (active === null) present(id, options);
      else {
        const at = waiting.findIndex((w) => w.queue > queue);
        waiting.splice(at === -1 ? waiting.length : at, 0, { id, queue, options });
      }
      return id;
    };
    return {
      show,
      error: (message, options = {}) => show({ ...options, title: message, tone: "error" }),
      update: (id, options) => {
        const queued = waiting.find((w) => w.id === id);
        if (queued) queued.options = { ...options, onClose: queued.options.onClose, queue: queued.queue };
        else update(id, content(options));
      },
      close: (id) => {
        const at = waiting.findIndex((w) => w.id === id);
        if (at === -1) return close(id);
        const [queued] = waiting.splice(at, 1);
        queued.options.onClose?.();
      },
    };
  }, [add, close, update]);
  return <Manager value={api}>{children}</Manager>;
}

const icons = { success: CircleCheck, info: Info, alert: CircleAlert, error: CircleAlert } as const;

function Stack() {
  const { t } = useTranslation("shell");
  const { toasts, close } = Toast.useToastManager<ReturnType<typeof content>["data"]>();
  // Base UI already measured the card. Each visible card contributes one 8px peek or gap.
  const shown = toasts.filter((toast) => toast.transitionStatus !== "ending" && !toast.limited);
  const [front] = shown;
  const stack = (front?.height ?? 0) + shown.length * 8;
  /** Fanned out (hovered or focused): every card at its own height. The notice cards above make way for it (notice.css). */
  const open = shown.reduce((sum, toast) => sum + (toast.height ?? 0) + 8, 0);
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--k-toast-stack", `${stack}px`);
    document.documentElement.style.setProperty("--k-toast-stack-open", `${open}px`);
  }, [stack, open]);
  useLayoutEffect(
    () => () => {
      for (const name of ["--k-toast-stack", "--k-toast-stack-open"])
        document.documentElement.style.removeProperty(name);
    },
    [],
  );
  return toasts.map((toast) => {
    const Icon = icons[(toast.type as ToastTone | undefined) ?? "info"] ?? Info;
    const error = toast.type === "error";
    const { action, undo, progress } = toast.data ?? {};
    // 出错与要留意的提示里，操作是白底细边；浅樱粉底留给做完之后的下一步。
    const kind = error || toast.type === "alert" ? undefined : "main";
    const runAction =
      (run: () => void, keepOpen = false) =>
      () => {
        run();
        if (!keepOpen) close(toast.id);
      };
    // Our own close: Base UI's Toast.Close hides itself from assistive tech while the stack is collapsed.
    const dismiss = (
      <Tip label={error ? t("toast.gotIt") : t("toast.dismiss")} side="top">
        <button
          type="button"
          className="k-notice-close k-toast-close"
          aria-label={error ? t("toast.gotIt") : t("toast.dismissLabel")}
          onClick={() => close(toast.id)}
          data-kubai-trigger
        >
          {closeIcon}
        </button>
      </Tip>
    );
    return (
      <Toast.Root
        key={toast.id}
        toast={toast}
        className="k-notice k-toast"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !escapeKey(event)) event.preventBaseUIHandler();
        }}
        data-tone={toast.type}
        data-front={toast === front || undefined}
      >
        {/* Content clips a taller toast to the frontmost one's height while the stack is collapsed. */}
        <Toast.Content className="k-notice-row k-toast-content">
          <span className="k-notice-icon k-toast-icon">
            <Icon size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          </span>
          <div className="k-notice-text k-toast-text">
            <Toast.Title className="k-notice-title k-toast-title" />
            <Toast.Description className="k-notice-desc k-toast-desc" />
            {progress && <Progress {...progress} />}
          </div>
          {action && (
            <Toast.Action
              className={`${noticeActionClass(kind)} k-toast-action`}
              onClick={runAction(action.onClick, action.keepOpen)}
            >
              {action.label}
            </Toast.Action>
          )}
          {undo && (
            <Tip label={t("toast.undo")} side="top">
              <Toast.Action
                className={`${noticeActionClass(kind)} k-toast-action is-icon`}
                aria-label={t("toast.undo")}
                data-kubai-trigger
                onMouseDown={keepFocusOnUndo}
                onClick={runAction(undo)}
              >
                {undoIcon}
              </Toast.Action>
            </Tip>
          )}
        </Toast.Content>
        {dismiss}
      </Toast.Root>
    );
  });
}

/**
 * The window's one notification corner (design/ui-system/notifications.md): toasts, and above them the lane that
 * `NoticeCard`s dock in. Toast stack (Base UI Toast) replacing the sticky red banners: bottom-right, collapsed behind the newest toast until
 * hovered or focused, auto-dismissing for confirmations, persistent for real errors. While a dialog is open toast.css moves it
 * to the top centre, clear of the dialog's footer. Mount once around the window's content.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation("shell");
  const [lane, setLane] = useState<HTMLElement | null>(null);
  return (
    <Toast.Provider limit={4}>
      <NoticeLaneProvider value={lane}>
        <Bridge>{children}</Bridge>
      </NoticeLaneProvider>
      <Toast.Portal>
        <Toast.Viewport className="k-toasts" aria-label={t("toast.label")}>
          <Stack />
        </Toast.Viewport>
        <NoticeLane ref={setLane} />
      </Toast.Portal>
    </Toast.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(Manager);
  if (!api) throw new Error("useToast outside a ToastProvider");
  return api;
}

/** 有 ToastProvider 时同 `useToast`，没有时为空（例如只挂一块界面的单测）。 */
export function useOptionalToast(): ToastApi | null {
  return useContext(Manager);
}

export type PersistentToast = Pick<ToastOptions, "title" | "description" | "tone"> & {
  action?: { label: string; onClick: () => void };
};

/**
 * A notice about something still waiting on the artist: stays until dismissed or until `notice` becomes null, updates in
 * place (including on a language change, since the caller's strings change), and stays away once dismissed.
 * `hidden` only steps aside while the artist is already dealing with it (a dialog above it) and forgets nothing.
 * Without `level`, a dismissal lasts until `notice` next becomes null, so a new occurrence shows again;
 * with `level`, it lasts until the level exceeds the one dismissed.
 */
export function usePersistentToast(
  notice: PersistentToast | null,
  { hidden = false, level, queue }: { hidden?: boolean; level?: number; queue?: number } = {},
) {
  const toast = useToast();
  const latest = useRef({ notice, level });
  latest.current = { notice, level };
  const shown = useRef<string | null>(null);
  const dismissedAt = useRef<number | null>(null);
  const close = () => {
    const id = shown.current;
    shown.current = null;
    if (id !== null) toast.close(id);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: notice 每次渲染都是新对象，按它显示出来的各项比较，内容没变就不重放
  useEffect(() => {
    if (!notice && level === undefined) dismissedAt.current = null;
    if (!notice || hidden || (dismissedAt.current !== null && (level ?? 0) <= dismissedAt.current)) {
      close();
      return;
    }
    dismissedAt.current = null;
    const { title, description, tone, action } = notice;
    const content = {
      title,
      description,
      tone,
      timeout: 0,
      // Its own lifetime rules decide when it goes, so choosing the action does not count as dismissing it.
      action: action && {
        label: action.label,
        onClick: () => latest.current.notice?.action?.onClick(),
        keepOpen: true,
      },
    };
    if (shown.current !== null) {
      toast.update(shown.current, content);
      return;
    }
    const id: string = toast.show({
      ...content,
      queue,
      onClose: () => {
        if (shown.current !== id) return;
        shown.current = null;
        dismissedAt.current = latest.current.level ?? 0;
      },
    });
    shown.current = id;
  }, [notice === null, notice?.title, notice?.description, notice?.tone, notice?.action?.label, hidden, level]);
  // biome-ignore lint/correctness/useExhaustiveDependencies(close): 只在卸载时收起；close 每次渲染都是新函数，只读 ref
  useEffect(() => close, []);
}
