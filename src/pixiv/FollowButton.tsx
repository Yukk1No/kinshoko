import { useTranslation } from "react-i18next";
import { useSubscriptionsContext } from "./useSubscriptions";

/**
 * 关注按钮与画师页菜单里的关注项共用的状态：写的是哪个名称，眼下能不能点。
 * 订阅名单还没读到时不能点：取消关注时找不到订阅，就会关注取消了却还在自动收。
 * 这位画师的订阅正在退订（例如在“管理”里）时也不能点：关注会看到还没删掉的订阅而不再订阅。
 */
export function useFollowState(userId: string, followed: boolean, busy: boolean) {
  const { t } = useTranslation("subscriptions");
  const subs = useSubscriptionsContext();
  const subscription = subs?.artist(userId);
  const subscribed = followed && !!subscription;
  const writing =
    busy ||
    !!subs?.pending(`artist:${userId}`) ||
    (!!subscription && !!subs?.pending(subscription.id)) ||
    (!!subs && !subs.ready);
  const label = subscribed ? t("browse.followedSubscribed") : followed ? t("browse.followed") : t("browse.follow");
  return { label, writing };
}

/**
 * 在 pixiv 上关注这位画师。关注即订阅（#461 第 6 步）：在订阅页里关注同时订阅，已订阅时写“已关注，自动收”。
 * 订阅名单还没读到或不在订阅页里时只看 pixiv 的关注。
 */
export function FollowButton({
  userId,
  followed,
  busy = false,
  quiet = false,
  onToggle,
}: {
  userId: string;
  followed: boolean;
  /** 正在写：写完之前不再接受点击。 */
  busy?: boolean;
  /** 详情面板与画师页顶栏里：无底的小按钮，不抢作品的注意力。 */
  quiet?: boolean;
  onToggle: () => void;
}) {
  const { label, writing } = useFollowState(userId, followed, busy);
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
