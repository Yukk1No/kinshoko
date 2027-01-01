// 正式界面里要加的几处：设置里的两行、欢迎页的一行、右下角的提示，以及第一次关窗时的说明卡。原型把它们挂进真实界面。
import { ChevronRight, GraduationCap, PanelBottomClose, XSmall } from "kubai-icons-react/line";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { SettingsRow } from "../../../src/ui/SettingsList";
import { Switch } from "../../../src/ui/Switch";
import { AppIcon } from "./Desk";
import { instant } from "./motion";
import { type Guide, type Settings, SCENE } from "./state";
import { T } from "./text";

type Props = { guide: Guide; change: (next: Partial<Guide>) => void };

/** 正式界面里的某个元素，出现时给出，消失时收回。 */
function useSpot(find: () => Element | null | undefined) {
  const [spot, setSpot] = useState<Element | null>(null);
  // biome-ignore lint: 查找函数每次渲染都是新的，只需挂一次观察
  useEffect(() => {
    const look = () => setSpot(find() ?? null);
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true });
    look();
    return () => watch.disconnect();
  }, []);
  return spot;
}
const listWith = (word: string) => () =>
  [...document.querySelectorAll(".k-set-page .k-set-row")].find((row) => row.textContent?.includes(word))?.parentElement;

export function AppExtras({ guide, change }: Props) {
  const apply = (next: Partial<Settings>) => {
    const settings = { ...guide.settings, ...next };
    change({ settings, applied: settings });
  };
  const startup = useSpot(listWith("开机启动"));
  const help = useSpot(listWith("反馈"));
  const welcome = useSpot(() => document.querySelector(".welcome-choices"));
  const reopen = () => {
    // 教程盖住整个窗口，先把设置收起来。
    document.querySelector<HTMLElement>(".k-dialog .k-dialog-x")?.click();
    change({ step: "index", phase: "todo", single: false, again: true, notice: null });
  };
  // 轻提示自己会走；截图时（still）留着。
  useEffect(() => {
    if (!guide.notice || instant()) return;
    const timer = setTimeout(() => change({ notice: null }), 12_000);
    return () => clearTimeout(timer);
  }, [guide.notice, change]);
  // ?at=app-settings：打开设置停在“通用”。
  useEffect(() => {
    if (SCENE !== "app-settings") return;
    const timer = setInterval(() => {
      const button = document.querySelector<HTMLElement>(".rail-foot .rail-btn[aria-label='设置']");
      if (!button) return;
      clearInterval(timer);
      setTimeout(() => button.click(), 300);
    }, 100);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      {startup &&
        createPortal(
          <SettingsRow icon={<PanelBottomClose size={16} strokeWidth={1.75} trigger="none" />} title={T.app.closeRow} hint={T.app.closeRowHint}>
            <Switch
              checked={guide.settings.stay}
              label={T.app.closeRow}
              onCheckedChange={(stay) => apply({ stay })}
            />
          </SettingsRow>,
          startup,
        )}
      {help &&
        createPortal(
          <SettingsRow icon={<GraduationCap size={16} strokeWidth={1.75} trigger="none" />} title={T.app.rowTitle} hint={T.app.rowHint}>
            <button type="button" className="k-btn is-sm" onClick={reopen}>
              <span className="k-label">{T.app.rowOpen}</span>
            </button>
          </SettingsRow>,
          help,
        )}
      {welcome &&
        createPortal(
          <button type="button" className="welcome-choice" onClick={reopen}>
            <span className="welcome-choice-tile" aria-hidden="true">
              <GraduationCap size={20} strokeWidth={1.75} trigger="none" />
            </span>
            <b>{T.app.welcome}</b>
            <ChevronRight size={13} strokeWidth={2} trigger="none" className="welcome-choice-chev" aria-hidden="true" />
          </button>,
          welcome,
        )}
      {guide.notice && (
        <div className="g-notice" role="status">
          <GraduationCap size={18} strokeWidth={1.75} trigger="none" aria-hidden="true" />
          <span>{guide.notice === "upgraded" ? T.app.upgraded : T.app.skipped}</span>
          {guide.notice === "upgraded" && (
            <button type="button" className="k-btn is-sm" onClick={reopen}>
              <span className="k-label">{T.app.upgradedOpen}</span>
            </button>
          )}
          <button type="button" className="k-icon-btn is-sm" aria-label={T.app.gotIt} onClick={() => change({ notice: null })}>
            <XSmall size={15} strokeWidth={1.75} trigger="none" />
          </button>
        </div>
      )}
    </>
  );
}

export function FirstClose({ guide, change, onOpen }: Props & { onOpen: () => void }) {
  const [shown, setShown] = useState(true);
  return (
    <>
      {shown && (
        <div className="g-firstclose" role="status">
          <AppIcon size={36} />
          <div>
            <b>{T.firstClose.title}</b>
            <p>{T.firstClose.body.replace("F1", guide.settings.key)}</p>
            <span>
              <button type="button" className="k-btn is-sm is-primary" onClick={() => setShown(false)}>
                <span className="k-label">{T.firstClose.ok}</span>
              </button>
              <button
                type="button"
                className="k-btn is-sm is-quiet"
                onClick={() => {
                  const settings = { ...guide.settings, stay: false };
                  change({ settings, applied: settings });
                  setShown(false);
                }}
              >
                <span className="k-label">{T.firstClose.quit}</span>
              </button>
            </span>
          </div>
        </div>
      )}
      <button type="button" className="g-reopen" aria-label="打开 Kinshoko" onClick={onOpen} />
    </>
  );
}
