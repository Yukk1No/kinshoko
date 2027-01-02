// 教到关窗那一步时问的两项：关掉以后留不留在右下角，开机要不要自己启动。
// 只有画师在这里拨了开关才写设置；跳过、收起教程都不动它们。
import { useTranslation } from "react-i18next";
import { Switch } from "../ui/Switch";
import type { GuideSight } from "./flow";
import type { GuideSetting } from "./link";

export function StayChoices({
  sight,
  onSetting,
}: {
  sight: Pick<GuideSight, GuideSetting["kind"]>;
  onSetting: (change: GuideSetting) => void;
}) {
  const { t } = useTranslation("guide");
  const rows = [
    {
      kind: "closeToTray",
      on: sight.closeToTray,
      name: t("ask.stay"),
      note: sight.closeToTray ? t("ask.stayOn") : t("ask.stayOff"),
    },
    {
      kind: "autostart",
      on: sight.autostart,
      name: t("ask.autostart"),
      note: sight.autostart ? t("ask.autostartOn") : t("ask.autostartOff"),
    },
  ] as const;
  return rows.map(({ kind, on, name, note }) => (
    <label key={kind} className="guide-choice">
      <Switch checked={on} label={name} onCheckedChange={(next) => onSetting({ kind, on: next })} />
      <b>{name}</b>
      <small className="k-description">{note}</small>
    </label>
  ));
}
