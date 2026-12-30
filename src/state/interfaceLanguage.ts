import { commands } from "../bindings/commands";
import { onInterfaceLanguage } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";

export const INTERFACE_LANGUAGE_KEY = "interface-language";

/** 核心界面语言的后端镜像（#846）：事件带着完整真相，直接接受；启动读取晚到不能盖掉它。 */
export const interfaceLanguageMirror = createBackendMirror<typeof INTERFACE_LANGUAGE_KEY, string>({
  read: () => commands.app.interfaceLanguage(),
  listen: (_invalidate, accept) => onInterfaceLanguage((lang) => accept(INTERFACE_LANGUAGE_KEY, lang)),
});
