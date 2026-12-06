import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { LoaderCircle, Rss } from "kubai-icons-react/line";
import type { accountActions } from "./accountActions";
import { EmptyState } from "../ui/EmptyState";
import { WinCtrls } from "../ui/WinCtrls";

type Props = {
  signingIn: boolean;
  actions: ReturnType<typeof accountActions>;
  setFirstRun: (open: boolean) => void;
};

/** 订阅页还没登录 pixiv 时的整页空状态：登录，或先看风险说明；登录窗口开着时等它。 */
export function SubscriptionsEmpty({ signingIn, actions, setFirstRun }: Props) {
  const { t } = useTranslation("subscriptions");
  return (
    <>
      {/* 与登录后的订阅页同一套零顶栏：透明拖窗带，右上浮标里是窗口按钮。 */}
      <div className="pw-dragband" data-tauri-drag-region />
      <div className="pw-window-island">
        <WinCtrls />
      </div>
      <EmptyState
        size="page"
        headingAs="h1"
        title={t(signingIn ? "empty.waitingTitle" : "empty.signedOutTitle")}
        icon={
          signingIn ? (
            <LoaderCircle className="k-spinner is-accent" size={24} strokeWidth={1.75} trigger="none" />
          ) : (
            <Rss size={24} strokeWidth={1.75} trigger="none" />
          )
        }
        hint={signingIn ? undefined : t("empty.signedOutHint")}
        actions={
          signingIn ? (
            <Fragment key="signing-in">
              <button type="button" className="k-btn is-quiet" onClick={actions.cancel}>
                <span className="k-label">{t("empty.cancel")}</span>
              </button>
              <button type="button" className="k-btn" onClick={actions.signIn}>
                <span className="k-label">{t("empty.backToWindow")}</span>
              </button>
            </Fragment>
          ) : (
            <Fragment key="signed-out">
              <button type="button" className="k-btn" onClick={() => setFirstRun(true)}>
                <span className="k-label">{t("account.risks")}</span>
              </button>
              <button type="button" className="k-btn is-primary" onClick={actions.signIn}>
                <span className="k-label">{t("empty.signIn")}</span>
              </button>
            </Fragment>
          )
        }
      />
    </>
  );
}
