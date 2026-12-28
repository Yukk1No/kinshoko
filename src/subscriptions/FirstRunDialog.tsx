import { DialogShell } from "../ui/DialogShell";
import { Clock, ImageOff, Info, TriangleAlert } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { UnofficialMark } from "./UnofficialMark";

const SEEN_KEY = "kinshoko.subscriptions.firstRunSeen";

/** 首次使用说明看过没有（本机记一下；读不到时当作没看过，再说明一次也无妨）。 */
export function firstRunSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markFirstRunSeen() {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* 忽略失败：记不下就下次再说明。 */
  }
}

/**
 * 首次使用说明（#366 账号风险）：第一次打开订阅页、还没登录时弹出；之后从“风险说明”再看。
 * 没登录时两个按钮“以后再说 / 知道了，去登录”，已登录时只有“知道了”。
 */
export function FirstRunDialog({
  open,
  signedIn,
  onClose,
  onSignIn,
}: {
  open: boolean;
  signedIn: boolean;
  onClose: () => void;
  onSignIn: () => void;
}) {
  const { t } = useTranslation("subscriptions");
  const points = [
    {
      icon: <TriangleAlert size={16} strokeWidth={1.75} trigger="none" />,
      title: t("firstRun.accountTitle"),
      body: t("firstRun.accountBody"),
      warn: true,
    },
    {
      icon: <Info size={16} strokeWidth={1.75} trigger="none" />,
      title: t("firstRun.unofficialTitle"),
      body: t("firstRun.unofficialBody"),
    },
    {
      icon: <Clock size={16} strokeWidth={1.75} trigger="none" />,
      title: t("firstRun.gentleTitle"),
      body: t("firstRun.gentleBody"),
    },
    { icon: <ImageOff size={16} strokeWidth={1.75} trigger="none" />, title: t("firstRun.animationTitle") },
  ];
  return (
    <DialogShell
      open={open}
      purpose="info"
      showClose={false}
      title={
        <>
          {t("firstRun.title")}
          <span aria-hidden="true">
            <UnofficialMark />
          </span>
        </>
      }
      titleClassName="k-title subs-first-run-head"
      description={t("firstRun.lead")}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      className="subs-first-run"
      footer={
        <>
          <span className="k-grow" />
          {signedIn ? (
            <button type="button" className="k-btn is-quiet" onClick={onClose}>
              <span className="k-label">{t("firstRun.close")}</span>
            </button>
          ) : (
            <>
              <button type="button" className="k-btn is-quiet" onClick={onClose}>
                <span className="k-label">{t("firstRun.later")}</span>
              </button>
              <button type="button" className="k-btn is-primary" onClick={onSignIn}>
                <span className="k-label">{t("firstRun.signIn")}</span>
              </button>
            </>
          )}
        </>
      }
    >
      <span className="sr-only">{t("unofficial")}</span>
      {/* 底色与圆角来自共用托盘；行间线从文字列开始，由 k-text-dividers 画，托盘里只有这一个子元素，不会再叠一道。 */}
      <div className="k-tray">
        <ul className="subs-first-run-points k-text-dividers">
          {points.map((p) => (
            <li key={p.title} className={p.warn ? "is-warn" : undefined}>
              <span className="subs-first-run-icon" aria-hidden="true">
                {p.icon}
              </span>
              <div>
                <p className="subs-first-run-title">{p.title}</p>
                {p.body && <p className="subs-first-run-body">{p.body}</p>}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </DialogShell>
  );
}
