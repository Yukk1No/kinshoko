import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Languages } from "kubai-icons-react/line";
import { errorText, setInterfaceLanguage, type InterfaceLanguageChoice } from "../ipc";
import { applyInterfaceLanguage } from "../i18n";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { INTERFACE_LANGUAGE_CHOICE_KEY, interfaceLanguageChoiceMirror } from "../state/settings";
import { createSettingsSubmitter } from "../shell/settingsSubmitter";
import { SettingsRow } from "../ui/SettingsList";
import { Select } from "../ui/Select";

const CHOICES: InterfaceLanguageChoice[] = ["system", "zh-CN", "en"];

const languageWrites = createSettingsSubmitter<{ choice: InterfaceLanguageChoice; lang: string }>({
  onAccepted({ choice, lang }) {
    interfaceLanguageChoiceMirror.accept(INTERFACE_LANGUAGE_CHOICE_KEY, choice);
    applyInterfaceLanguage(lang);
  },
});

function useInterfaceLanguageChoice() {
  return useBackendMirror(interfaceLanguageChoiceMirror, INTERFACE_LANGUAGE_CHOICE_KEY);
}

/**
 * 设置 › 通用 的「界面语言」（#358）：跟随系统（默认）、简体中文、English。改了立即换，不需重启；
 * 选择由核心保存，下次启动照旧。读不到选择时不显示这一行。
 */
export function InterfaceLanguageSetting({ onError }: { onError: (message: string) => void }) {
  const { t } = useTranslation("settings");
  const saved = useInterfaceLanguageChoice().value;
  const [draft, setDraft] = useState<InterfaceLanguageChoice | null>(null);

  const latest = useRef<Promise<unknown> | null>(null);
  if (saved === null) return null;
  const choice = draft ?? saved;
  const change = (next: InterfaceLanguageChoice) => {
    setDraft(next);
    const write = languageWrites.submit({
      key: INTERFACE_LANGUAGE_CHOICE_KEY,
      merge: "latest",
      quiet: true,
      run: async () => ({ choice: next, lang: await setInterfaceLanguage(next) }),
    });
    latest.current = write;
    void write.then((result) => {
      if (latest.current !== write) return;
      setDraft(null);
      if (!result.ok) onError(errorText(result.reason));
    });
  };
  return (
    <SettingsRow
      icon={<Languages size={16} strokeWidth={1.75} trigger="none" />}
      title={t("general.language")}
      hint={t("general.languageHint")}
    >
      <Select
        label={t("general.language")}
        value={choice}
        onChange={change}
        options={CHOICES.map((value) => ({ value, label: t(`general.languages.${value}`) }))}
        fit
      />
    </SettingsRow>
  );
}
