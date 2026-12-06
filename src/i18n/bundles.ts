// 文案按语言、按窗口加载（#147）：每个模块（命名空间）一份分块，页面只取当前界面语言、这种窗口用到的那几份。
// 页面渲染前先等它们到齐（src/entries/bootstrap.tsx），首帧不出现原始的键，也不先闪一下另一种语言；
// 切换语言时先取新语言的同一组模块，到齐后再切换。
// 全部文案的静态表在 ./resources.ts，只给类型检查与测试用，生产代码只能 `import type` 它
// （src/i18n/namespaces.guard.test.ts 核对每种窗口的模块够用）。
import type { WindowView } from "../entries/windows";
import type { zhCN } from "./resources";
import { i18n, SOURCE_LANG, supported, type UiLang } from "./instance";

export type Namespace = keyof typeof zhCN;

type Loaders = { readonly [N in Namespace]: () => Promise<{ default: object }> };

const LOADERS: { readonly [L in UiLang]: Loaders } = {
  "zh-CN": {
    update: () => import("./locales/zh-CN/update"),
    errors: () => import("./locales/zh-CN/errors"),
    pins: () => import("./locales/zh-CN/pins"),
    common: () => import("./locales/zh-CN/common"),
    shell: () => import("./locales/zh-CN/shell"),
    wall: () => import("./locales/zh-CN/wall"),
    viewer: () => import("./locales/zh-CN/viewer"),
    library: () => import("./locales/zh-CN/library"),
    search: () => import("./locales/zh-CN/search"),
    workspace: () => import("./locales/zh-CN/workspace"),
    tags: () => import("./locales/zh-CN/tags"),
    inspector: () => import("./locales/zh-CN/inspector"),
    tagging: () => import("./locales/zh-CN/tagging"),
    tagGroups: () => import("./locales/zh-CN/tagGroups"),
    legacyNames: () => import("./locales/zh-CN/legacyNames"),
    subscriptions: () => import("./locales/zh-CN/subscriptions"),
    desktop: () => import("./locales/zh-CN/desktop"),
    importing: () => import("./locales/zh-CN/importing"),
    settings: () => import("./locales/zh-CN/settings"),
    tagSettings: () => import("./locales/zh-CN/tagSettings"),
    backup: () => import("./locales/zh-CN/backup"),
    fidelity: () => import("./locales/zh-CN/fidelity"),
  },
  en: {
    update: () => import("./locales/en/update"),
    errors: () => import("./locales/en/errors"),
    pins: () => import("./locales/en/pins"),
    common: () => import("./locales/en/common"),
    shell: () => import("./locales/en/shell"),
    wall: () => import("./locales/en/wall"),
    viewer: () => import("./locales/en/viewer"),
    library: () => import("./locales/en/library"),
    search: () => import("./locales/en/search"),
    workspace: () => import("./locales/en/workspace"),
    tags: () => import("./locales/en/tags"),
    inspector: () => import("./locales/en/inspector"),
    tagging: () => import("./locales/en/tagging"),
    tagGroups: () => import("./locales/en/tagGroups"),
    legacyNames: () => import("./locales/en/legacyNames"),
    subscriptions: () => import("./locales/en/subscriptions"),
    desktop: () => import("./locales/en/desktop"),
    importing: () => import("./locales/en/importing"),
    settings: () => import("./locales/en/settings"),
    tagSettings: () => import("./locales/en/tagSettings"),
    backup: () => import("./locales/en/backup"),
    fidelity: () => import("./locales/en/fidelity"),
  },
};

/** 全部模块。 */
export const NAMESPACES = Object.keys(LOADERS["zh-CN"]) as Namespace[];

/**
 * 每种窗口首帧就要的模块；不在表里的模块不进这种窗口。主窗口不带还原度实验（`fidelity`）与钉图提示（`pins`），
 * 还原度门槛实验是开发工具，全部取。
 */
export const WINDOW_NAMESPACES: { readonly [V in WindowView]: readonly Namespace[] } = {
  main: NAMESPACES.filter((ns) => ns !== "fidelity" && ns !== "pins"),
  capture: ["update", "errors", "shell", "desktop"],
  "desktop-menu": ["update", "errors", "desktop", "pins"],
  "fidelity-gate": NAMESPACES,
};

/** 这个页面要的模块。页面入口启动时设定；单独渲染组件的测试里是全部模块。 */
let pageNamespaces: readonly Namespace[] = NAMESPACES;
const loading = new Map<string, Promise<void>>();

function load(lang: UiLang, ns: Namespace): Promise<void> {
  const key = `${lang}|${ns}`;
  let pending = loading.get(key);
  if (pending === undefined) {
    pending = LOADERS[lang][ns]().then(
      (bundle) => {
        i18n.addResourceBundle(lang, ns, bundle.default, true, true);
      },
      (error: unknown) => {
        // 分块没取到时下次切换再试。
        loading.delete(key);
        throw error;
      },
    );
    loading.set(key, pending);
  }
  return pending;
}

/** 取齐 `lang` 下这个页面要的模块；已经齐了时返回 `null`，调用方可以同步切换。 */
export function loadLanguage(lang: UiLang): Promise<void> | null {
  const missing = pageNamespaces.filter((ns) => !i18n.hasResourceBundle(lang, ns));
  if (missing.length === 0) return null;
  return Promise.all(missing.map((ns) => load(lang, ns))).then(() => undefined);
}

/** 页面入口启动时调用：记下这种窗口要的模块，开始取当前界面语言的那几份。 */
export function loadWindowText(view: WindowView): Promise<void> {
  pageNamespaces = WINDOW_NAMESPACES[view];
  const lang = supported(i18n.language) ? i18n.language : SOURCE_LANG;
  return loadLanguage(lang) ?? Promise.resolve();
}
