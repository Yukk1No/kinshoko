import { i18n, SOURCE_LANG } from "../i18n/instance";
import en from "../i18n/locales/en/errors/render";
import zh from "../i18n/locales/zh-CN/errors/render";

/** 恢复界面的文字。文案分块没取到时也要能读，所以两种语言随界面一起打包，取不到就用它。 */
export function recoveryText(key: keyof typeof zh): string {
  if (i18n.exists(`errors:${key}`)) return i18n.t(`errors:${key}`);
  return ((i18n.language || SOURCE_LANG).startsWith("en") ? en : zh)[key];
}
