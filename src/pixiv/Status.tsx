import { LoaderCircle } from "kubai-icons-react/line";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../ipc";
import { EmptyState } from "../ui/EmptyState";
import { RetryNotice } from "../ui/RetryNotice";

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
    if (page) return <RetryNotice variant="block" {...notice} />;
    return (
      <div className="pw-status">
        <RetryNotice variant="inline" {...notice} />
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
