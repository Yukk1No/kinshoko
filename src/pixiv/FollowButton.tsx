import { useTranslation } from "react-i18next";

/** 在 pixiv 上关注这位画师。只写 pixiv 的关注，与订阅无关（订阅页补充件 D3）。 */
export function FollowButton({
  followed,
  busy,
  quiet = false,
  onToggle,
}: {
  followed: boolean;
  /** 正在写：写完之前不再接受点击。 */
  busy: boolean;
  /** 详情面板与画师页顶栏里：无底的小按钮，不抢作品的注意力。 */
  quiet?: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  return (
    <button
      type="button"
      className={quiet ? "k-btn is-sm is-quiet" : "k-btn"}
      aria-pressed={followed}
      disabled={busy}
      onClick={onToggle}
    >
      {followed ? t("browse.followed") : t("browse.follow")}
    </button>
  );
}
