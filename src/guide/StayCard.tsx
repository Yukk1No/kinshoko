// 教到关窗那一步时问的两项：关掉以后留不留在右下角，开机要不要自己启动。
// 只有画师在这里拨了开关才写设置；跳过、收起教程都不动它们。
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { ShellSettingsView } from "../bindings/ShellSettingsView";
import type { ShellSettings } from "../shell/useShellSettings";
import { confirmGuideSetting } from "../state/onboarding";
import { Switch } from "../ui/Switch";

export function StayCard({
  settings,
  view,
  onDone,
}: {
  settings: ShellSettings;
  view: ShellSettingsView;
  onDone: () => void;
}) {
  const { t } = useTranslation("guide");
  const title = useId();
  const rows = [
    {
      kind: "closeToTray",
      on: view.closeToTray,
      name: t("ask.stay"),
      note: view.closeToTray ? t("ask.stayOn") : t("ask.stayOff"),
    },
    {
      kind: "autostart",
      on: view.autostart,
      name: t("ask.autostart"),
      note: view.autostart ? t("ask.autostartOn") : t("ask.autostartOff"),
    },
  ] as const;
  return (
    <section className="guide-ask" aria-labelledby={title}>
      <h2 id={title}>{t("ask.title")}</h2>
      {rows.map(({ kind, on, name, note }) => (
        <label key={kind} className="guide-ask-row">
          <span>
            <b>{name}</b>
            <small>{note}</small>
          </span>
          <Switch
            checked={on}
            label={name}
            onCheckedChange={(next) => void confirmGuideSetting(settings, { kind, on: next }, "stay")}
          />
        </label>
      ))}
      <footer>
        <small>{t("ask.later")}</small>
        <button type="button" className="k-btn is-primary" onClick={onDone}>
          {t("ask.done")}
        </button>
      </footer>
    </section>
  );
}
