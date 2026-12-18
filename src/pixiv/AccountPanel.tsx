import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderInput, Image, RotateCw, Settings, TriangleAlert } from "kubai-icons-react/line";
import type { SubscriptionStatus } from "../bindings/SubscriptionStatus";
import { errorText } from "../ipc/commandError";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { subscriptionCheckNow } from "../ipc/subscriptions";
import { DensitySlider } from "../wall/DensitySlider";
import { ScrollArea } from "../ui/ScrollArea";
import { Select } from "../ui/Select";
import { useToast } from "../ui/Toast";
import { accountActions } from "../subscriptions/accountActions";
import { checkedText, checkView, retryText, useNow } from "../subscriptions/checkStatus";
import { useNewSubscriptionLibrary } from "../subscriptions/SubscriptionSettings";
import type { CompassAccount } from "./compass/types";
import type { DensityControl } from "./density";
import type { Subscriptions } from "./useSubscriptions";

/** 账号格面板要用的东西，由 `SubscriptionsMain` 交给订阅页。 */
export type AccountHost = {
  status: SubscriptionStatus;
  onStatus: (status: SubscriptionStatus) => void;
  /** “订阅设置”：打开设置 › 订阅。 */
  onOpenSettings: () => void;
  subscriptions: Subscriptions;
};

/**
 * 罗盘 Dock 最右的 pixiv 账号格（订阅页补充件 §5.3）：头像、登录失效角标与它的面板。登录了才有；没登录时订阅页是登录空状态。
 * 面板依次是重新登录（失效时）、检查新作、新订阅收进、订阅设置；右下角放不下图片大小圆钮时多一组图片大小；最后是账号名。
 */
export function compassAccount(host: AccountHost, density: DensityControl | null): CompassAccount | null {
  const login = host.status.login;
  if (login.state === "loggedOut") return null;
  return {
    name: login.account.name,
    avatar: pixivImageSrc(login.account.avatar),
    expired: login.state === "expired",
    panel: ({ density: withDensity, close, hold }) => (
      <AccountPanel host={host} density={withDensity ? density : null} close={close} hold={hold} />
    ),
  };
}

function AccountPanel({
  host,
  density,
  close,
  hold,
}: {
  host: AccountHost;
  density: DensityControl | null;
  close: () => void;
  /** 面板里的下拉开着：那一下点在列表上，不算点到面板外面。 */
  hold: (holding: boolean) => void;
}) {
  const { t } = useTranslation("subscriptions");
  const toast = useToast();
  const { status, onStatus, onOpenSettings, subscriptions } = host;
  const actions = accountActions((message) => toast.error(message), onStatus);
  const now = useNow();
  const library = useNewSubscriptionLibrary();
  const [preview, setPreview] = useState<number | null>(null);
  if (status.login.state === "loggedOut") return null;
  const account = status.login.account;
  const expired = status.login.state === "expired";
  const view = checkView(status, subscriptions.list ?? [], now);
  const checkMeta =
    view.kind === "idle"
      ? checkedText(view.lastCheckedAt, now)
      : view.kind === "checking"
        ? t("check.checking")
        : view.kind === "backoff"
          ? retryText(view.until)
          : null;
  const run = (action: () => void) => () => {
    close();
    action();
  };
  return (
    <>
      <ScrollArea lane="menu" className="pw-account-items-area">
        <div className="pw-account-items">
          {expired && (
            <button type="button" className="pw-account-item is-strong" onClick={run(actions.signIn)}>
              <TriangleAlert size={16} strokeWidth={1.75} className="is-warn" trigger="none" />
              {t("account.signInAgain")}
            </button>
          )}
          {checkMeta !== null && (
            <button
              type="button"
              className="pw-account-item"
              disabled={view.kind !== "idle"}
              // 面板不收：这一行就地变成“正在检查”，检查完写新的同步时间。
              onClick={() =>
                subscriptionCheckNow().catch((e) => toast.error(t("check.failed", { error: errorText(e) })))
              }
            >
              <RotateCw size={16} strokeWidth={1.75} trigger="parent" />
              {t("settings.check")}
              <span className="k-list-desc pw-account-meta" role="status">
                {checkMeta}
              </span>
            </button>
          )}
          {library && (
            <div className="pw-account-item is-control">
              <FolderInput size={16} strokeWidth={1.75} trigger="none" />
              <span>{t("settings.newSubscriptions")}</span>
              <Select label={t("settings.newSubscriptions")} className="is-sm" {...library} onOpenChange={hold} />
            </div>
          )}
          <button type="button" className="pw-account-item" onClick={run(onOpenSettings)}>
            <Settings size={16} strokeWidth={1.75} trigger="parent" />
            {t("browse.subscriptionSettings")}
          </button>
          {density && (
            <>
              <div className="pw-account-sep" aria-hidden="true" />
              <div className="pw-account-item is-control">
                <Image size={16} strokeWidth={1.75} trigger="none" />
                <span>{t("float.density")}</span>
                <DensitySlider
                  value={density.value}
                  preview={preview}
                  onPreview={setPreview}
                  onCommit={(v) => {
                    setPreview(null);
                    density.onCommit(v);
                  }}
                  label={t("float.density")}
                />
              </div>
            </>
          )}
        </div>
      </ScrollArea>
      <div className="pw-account-who">
        <span className="pw-account-name">{account.name}</span>
        <span className={`k-list-desc${expired ? " is-warn" : ""}`}>
          {expired ? t("float.expired") : t("float.site")}
        </span>
      </div>
    </>
  );
}
