import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { useTranslation } from "react-i18next";
import { NOTICE_ORDER, usePersistentToast, useToast } from "../ui/Toast";
import { accountActions } from "./accountActions";
import type { Section } from "../shell/Rail";
import type { PageSwapPhase } from "../shell/usePageSwap";
import { SheetDesk } from "../shell/WindowSheets";
import type { DensityControl } from "../pixiv/density";
import type { InspectorControl } from "../pixiv/PixivInspector";
import type { SubscriptionsMain } from "../pixiv/SubscriptionsMain";
import { useSubscriptionStatus } from "./useSubscriptionStatus";

type PageProps = ComponentProps<typeof SubscriptionsMain>;
let loaded: ComponentType<PageProps> | null = null;
const loadPage = () =>
  import("../pixiv/SubscriptionsMain").then((m) => {
    loaded = m.SubscriptionsMain;
    return { default: loaded };
  });
const LazyPage = lazy(loadPage);

/** 已经读好的页面直接画：`lazy` 即使读好了也要先挂起一次，会闪一下“正在读取”。挂上之后不再换，免得重新挂载。 */
function SubscriptionsPage(props: PageProps) {
  const { t } = useTranslation("subscriptions");
  const [Page] = useState(() => loaded ?? LazyPage);
  return (
    <Suspense
      fallback={
        <p className="k-description is-spaced" role="status">
          {t("browse.loading")}
        </p>
      }
    >
      <Page {...props} />
    </Suspense>
  );
}

/**
 * 主窗口的订阅分区（#368）：图标轨第四项，设置里的订阅功能开着时才出现。
 * 订阅功能关掉时入口消失，正开着的订阅页回到图片与文件夹。
 */
export function useSubscriptionSection(
  section: Section,
  setSection: Dispatch<SetStateAction<Section>>,
  /** 启动已经结束：空闲时把订阅页的代码先读好，第一次打开就不用等。 */
  started = false,
) {
  const [status, setStatus, loading] = useSubscriptionStatus();
  const on = status?.enabled === true;
  /** 键盘快捷键（Ctrl+4）读它：监听只装一次。 */
  const onRef = useRef(on);
  onRef.current = on;
  useEffect(() => {
    if (!on) setSection((current) => (current === "subscriptions" ? "browse" : current));
  }, [on, setSection]);
  useEffect(() => {
    if (!on || !started) return;
    // 忽略失败：真正打开时会再读，读不到由那时报告。
    const idle = requestIdleCallback(() => void loadPage().catch(() => {}));
    return () => cancelIdleCallback(idle);
  }, [on, started]);
  return {
    status,
    setStatus,
    onRef,
    loading,
    /** 订阅页正显示时它的状态，否则为 null。 */
    page: section === "subscriptions" && on ? status : null,
    rail: on ? { newCount: status.newCount } : null,
    settings: status && { status, onStatus: setStatus },
  };
}

/** pixiv 登录失效的通知（#433）：检查已经暂停，所以不管画师在哪一页都提示；登录窗口开着时先收起。 */
export function LoginExpiredNotice({
  subscriptions,
  hidden,
}: {
  subscriptions: ReturnType<typeof useSubscriptionSection>;
  hidden: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  const toast = useToast();
  const { status, setStatus } = subscriptions;
  usePersistentToast(
    status?.enabled && status.login.state === "expired"
      ? {
          title: t("expired.notice"),
          action: {
            label: t("account.signInAgain"),
            onClick: () => accountActions((message) => toast.error(message), setStatus).signIn(),
          },
        }
      : null,
    { hidden: hidden || status?.signingIn === true, queue: NOTICE_ORDER.loginExpired },
  );
  return null;
}

/**
 * 订阅页（#461）：没有侧栏，应用内 pixiv 浏览占满工作区，与图片与文件夹的工作区并排切换。
 * `swap` 是切换的过渡（`usePageSwap`）：过渡中订阅页盖在图片页上翻上来或往下退；关掉后往下退时用最后一次的状态。
 */
export function SubscriptionSection({
  subscriptions,
  swap = null,
  safe,
  onOpenSettings,
  density = null,
  inspector,
}: {
  subscriptions: ReturnType<typeof useSubscriptionSection>;
  swap?: PageSwapPhase | null;
  safe: boolean;
  /** 头像卡里的“订阅设置”：打开设置 › 订阅。 */
  onOpenSettings: () => void;
  /** 图片大小（与图片页共用）。 */
  density?: DensityControl | null;
  /** 详情面板的开合与宽度，与图片页共用一份设置。 */
  inspector?: InspectorControl;
}) {
  const last = useRef<SubscriptionStatus | null>(null);
  if (subscriptions.page) last.current = subscriptions.page;
  const leaving = !subscriptions.page && swap === "out";
  const page = subscriptions.page ?? (leaving ? last.current : null);
  if (!page) return null;
  return (
    <SheetDesk
      frame={{
        "data-swap": swap === "in" ? "in" : leaving ? "out" : undefined,
        inert: leaving || undefined,
        "aria-hidden": leaving || undefined,
      }}
    >
      <SubscriptionsPage
        status={page}
        onStatus={subscriptions.setStatus}
        safe={safe}
        onOpenSettings={onOpenSettings}
        density={density}
        leaving={leaving}
        inspector={inspector}
      />
    </SheetDesk>
  );
}
