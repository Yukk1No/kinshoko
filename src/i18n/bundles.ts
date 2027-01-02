// 文案按语言、按窗口加载（#147）：页面只取当前界面语言、这种窗口用到的模块（命名空间）。
// 模块按用到它的窗口分组，每种语言每组一个分块：截图框选与钉图菜单窗口取一块，主窗口取两块。
// 页面渲染前先等它们到齐（src/entries/bootstrap.tsx），首帧不出现原始的键，也不先闪一下另一种语言；
// 切换语言时先取新语言的同一组模块，到齐后再切换。
// 全部文案的静态表在 ./resources.ts，只给类型检查与测试用，生产代码只能 `import type` 它
// （src/i18n/namespaces.guard.test.ts 核对每种窗口的模块够用、分组与分块一致）。
import type { WindowView } from "../entries/windows";
import type { zhCN } from "./resources";
import { i18n, SOURCE_LANG, supported, type UiLang } from "./instance";

export type Namespace = keyof typeof zhCN;

export type TextGroup = "desk" | "main" | "fidelity";

/** 每个模块所在的组：`desk` 是辅助窗口也要的，`main` 只有主窗口要，`fidelity` 只有还原度门槛实验要。 */
export const GROUP_OF: { readonly [N in Namespace]: TextGroup } = {
  update: "desk",
  errors: "desk",
  shell: "desk",
  desktop: "desk",
  guide: "desk",
  pins: "desk",
  common: "main",
  wall: "main",
  viewer: "main",
  library: "main",
  search: "main",
  colors: "main",
  workspace: "main",
  tags: "main",
  inspector: "main",
  tagging: "main",
  tagGroups: "main",
  legacyNames: "main",
  subscriptions: "main",
  importing: "main",
  settings: "main",
  tagSettings: "main",
  backup: "main",
  fidelity: "fidelity",
};

type GroupModule = { default: { readonly [N in Namespace]?: object } };

/** 每种语言每组一个分块（./text/）。 */
export const LOADERS: { readonly [L in UiLang]: { readonly [G in TextGroup]: () => Promise<GroupModule> } } = {
  "zh-CN": {
    desk: () => import("./text/zh-CN.desk"),
    main: () => import("./text/zh-CN.main"),
    fidelity: () => import("./locales/zh-CN/fidelity").then((m) => ({ default: { fidelity: m.default } })),
  },
  en: {
    desk: () => import("./text/en.desk"),
    main: () => import("./text/en.main"),
    fidelity: () => import("./locales/en/fidelity").then((m) => ({ default: { fidelity: m.default } })),
  },
};

/** 全部模块。 */
export const NAMESPACES = Object.keys(GROUP_OF) as Namespace[];

/**
 * 每种窗口首帧就要的模块；不在表里的模块不进这种窗口。主窗口不带还原度实验（`fidelity`）与钉图提示（`pins`，
 * 和辅助窗口的模块同在一块，顺带取到），还原度门槛实验是开发工具，全部取。
 */
export const WINDOW_NAMESPACES: { readonly [V in WindowView]: readonly Namespace[] } = {
  main: NAMESPACES.filter((ns) => ns !== "fidelity" && ns !== "pins"),
  guide: ["update", "errors", "guide"],
  capture: ["update", "errors", "shell", "desktop"],
  "desktop-menu": ["update", "errors", "desktop", "pins"],
  "fidelity-gate": NAMESPACES,
};

/** 这个页面要的模块。页面入口启动时设定；单独渲染组件的测试里是全部模块。 */
let pageNamespaces: readonly Namespace[] = NAMESPACES;
const loading = new Map<string, Promise<void>>();

function load(lang: UiLang, group: TextGroup): Promise<void> {
  const key = `${lang}|${group}`;
  let pending = loading.get(key);
  if (pending === undefined) {
    pending = LOADERS[lang][group]().then(
      (bundle) => {
        for (const [ns, resources] of Object.entries(bundle.default))
          i18n.addResourceBundle(lang, ns, resources, true, true);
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
  const groups = new Set(missing.map((ns) => GROUP_OF[ns]));
  return Promise.all([...groups].map((group) => load(lang, group))).then(() => undefined);
}

/** 页面入口启动时调用：记下这种窗口要的模块，开始取当前界面语言的那几块。 */
export function loadWindowText(view: WindowView): Promise<void> {
  pageNamespaces = WINDOW_NAMESPACES[view];
  const lang = supported(i18n.language) ? i18n.language : SOURCE_LANG;
  return loadLanguage(lang) ?? Promise.resolve();
}
