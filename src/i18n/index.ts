import { useTranslation } from "react-i18next";
import { interfaceLanguage, onInterfaceLanguage } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { loadLanguage } from "./bundles";
import { i18n, SOURCE_LANG, supported, type UiLang } from "./instance";

export { SOURCE_LANG, UI_LANGS, type UiLang } from "./instance";

const syncDocumentLang = (lang: string) => {
  document.documentElement.lang = lang;
};
// 首帧的语言也写进文档（index.html 写的是 zh-CN），读屏软件按它朗读。
syncDocumentLang(i18n.language);
i18n.on("languageChanged", syncDocumentLang);

/** 最近一次要求的界面语言：新语言的文案还在路上时又换了别的，晚到的文案不再把语言切回去。 */
let requested: UiLang | null = null;

/**
 * 改为 `lang`；不是有翻译的界面语言时不变。这个页面要的文案已经齐了就立即切换，
 * 否则先取齐（./bundles.ts）再切换，界面不会先出现原始的键。
 */
export function applyInterfaceLanguage(lang: string): void {
  if (!supported(lang)) return;
  requested = lang;
  const switchTo = () => {
    if (requested === lang && i18n.language !== lang) void i18n.changeLanguage(lang);
  };
  const loading = loadLanguage(lang);
  if (loading === null) switchTo();
  else void loading.then(switchTo);
}

const INTERFACE_LANGUAGE_KEY = "interface-language";

/** 核心界面语言的后端镜像（#846）：事件带着完整真相，直接接受；启动读取晚到不能盖掉它。 */
const interfaceLanguageMirror = createBackendMirror<typeof INTERFACE_LANGUAGE_KEY, string>({
  read: () => interfaceLanguage(),
  listen: (_invalidate, accept) => onInterfaceLanguage((lang) => accept(INTERFACE_LANGUAGE_KEY, lang)),
});

/**
 * 让这个页面跟着核心的界面语言（#354）：先取当前值，之后随 `interface-language` 事件切换，不需重启。
 * 每种窗口的页面启动时调用一次（src/entries/bootstrap.tsx）；这里不是 React 组件，直接订阅同一镜像。
 */
export function followInterfaceLanguage(): () => void {
  const applyMirrored = () => {
    const lang = interfaceLanguageMirror.snapshot(INTERFACE_LANGUAGE_KEY).value;
    if (lang !== null) applyInterfaceLanguage(lang);
  };
  const stop = interfaceLanguageMirror.subscribe(INTERFACE_LANGUAGE_KEY, applyMirrored);
  // 这个窗口启动前镜像可能已读到语言；新订阅不会补发当前快照，这里先取一次。
  applyMirrored();
  return stop;
}

/** 当前界面语言；切换时重新渲染。按语言取数据（标签显示名称等）的组件把它放进依赖。 */
export function useUiLang(): UiLang {
  const { i18n: instance } = useTranslation();
  return supported(instance.language) ? instance.language : SOURCE_LANG;
}

export { i18n };
