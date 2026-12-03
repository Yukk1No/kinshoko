import { useTranslation } from "react-i18next";

/**
 * 关注按钮与画师页菜单里的关注项共用的状态：写的是哪个名称，眼下能不能点。关注只看 pixiv，与订阅无关（D3），
 * 所以只在这一次关注还没写完时不能点。
 */
export function useFollowState(followed: boolean, busy: boolean) {
  const { t } = useTranslation("subscriptions");
  return { label: followed ? t("browse.followed") : t("browse.follow"), writing: busy };
}

/** 在 pixiv 上关注这位画师。只写 pixiv 的关注，不顺带订阅（订阅页补充件 D3）。 */
export function FollowButton({
  followed,
  busy = false,
  quiet = false,
  onToggle,
}: {
  followed: boolean;
  /** 正在写：写完之前不再接受点击。 */
  busy?: boolean;
  /** 详情面板与画师页顶栏里：无底的小按钮，不抢作品的注意力。 */
  quiet?: boolean;
  onToggle: () => void;
}) {
  const { label, writing } = useFollowState(followed, busy);
  return (
    <button
      type="button"
      className={quiet ? "k-btn is-sm is-quiet" : "k-btn"}
      aria-pressed={followed}
      disabled={writing}
      onClick={onToggle}
    >
      {label}
    </button>
  );
}
