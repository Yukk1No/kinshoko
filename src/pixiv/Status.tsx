import { LoaderCircle } from "kubai-icons-react/line";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { commandErrorOf, errorText } from "../ipc";
import { formatDateTime } from "../i18n/format";
import { useSubscriptionStatus } from "../subscriptions/useSubscriptionStatus";
import { EmptyState } from "../ui/EmptyState";
import { RetryNotice } from "../ui/RetryNotice";

/** 限流和失败通知可能先后到达。跟随订阅状态里的截止时间，到期只解锁，不自动请求。 */
function RateLimitedNotice(props: ComponentProps<typeof RetryNotice>) {
  const { t } = useTranslation("subscriptions");
  const [status] = useSubscriptionStatus();
  const until = status?.backoffUntil;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (until == null || until <= now) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now()));
    return () => window.clearTimeout(timer);
  }, [until, now]);

  if (until == null || until <= Date.now()) return <RetryNotice {...props} />;
  // 最长会跨到第二天。显示到秒，向上取整，避免提示的时刻还不能重试。
  const time = formatDateTime(Math.ceil(until / 1000) * 1000, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  return <RetryNotice {...props} busy reason={t("browse.retryAt", { reason: props.reason, time })} />;
}

/**
 * 应用内浏览里一处列表的读取状态（#461 第 7 步）：读取中是转圈加一句话，读失败是原因加“重试”（`RetryNotice`）。
 * 已经读到一些、只是下一页没成时，失败写在列表末尾的一行里；`page` 是一样也没读到，失败占满这一处。
 * 读完了一个也没有时不在这里说，见 `PixivEmpty`。
 */
export function PixivStatus({
  loading = false,
  failed,
  retry,
  page = false,
}: {
  loading?: boolean;
  failed?: unknown;
  retry?: () => void;
  page?: boolean;
}) {
  const { t } = useTranslation("subscriptions");
  if (failed != null && failed !== false) {
    const notice = {
      reason: t("browse.failed", { error: errorText(failed) }),
      label: t("browse.retry"),
      onRetry: retry,
    };
    const Notice =
      commandErrorOf(failed, "subscriptionSource")?.reason.code === "rateLimited" ? RateLimitedNotice : RetryNotice;
    if (page) return <Notice variant="block" {...notice} />;
    return (
      <div className="pw-status">
        <Notice variant="inline" {...notice} />
      </div>
    );
  }
  if (loading)
    return (
      <div className="pw-status" role="status">
        <LoaderCircle className="k-spinner" size={14} strokeWidth={1.75} trigger="none" />
        <span>{t("browse.loading")}</span>
      </div>
    );
  return null;
}

/**
 * 订阅页一处读完了一件也没有：占满墙的整页空状态，图标与 Dock 上这一处的图标相同，标题按这一处说，
 * 有下一步时给一个按钮（搜索没有结果时是“清除搜索”）。放在墙的 `empty` 插槽里，卷首名片还在它上面。
 */
export function PixivEmpty({ icon, title, action }: { icon: ReactNode; title: string; action?: ReactNode }) {
  return <EmptyState size="page" role="status" className="pw-empty-page" icon={icon} title={title} actions={action} />;
}
