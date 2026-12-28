import { useTranslation } from "react-i18next";
import { usePersistentToast } from "../ui/Toast";
import type { WallReadFailure } from "./useWallPages";

/**
 * 墙上已有图时重读或翻页失败：右下角一条常驻通知，原因加“重试”。失败还在时才挂着；重试、读成功、换了浏览就卸下，
 * 通知随之收起。没处理时又失败只更新这一条；亲手关掉的，下一次失败再出现。
 */
export function WallReadNotice({
  failure,
  hidden,
  onRetry,
}: {
  failure: WallReadFailure;
  hidden: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation("wall");
  usePersistentToast(
    {
      title: t(failure.action === "loadMore" ? "readMoreFailed" : "rereadFailed", { error: failure.reason }),
      tone: "error",
      action: { label: t("retry"), onClick: onRetry },
    },
    { hidden, level: failure.count },
  );
  return null;
}
