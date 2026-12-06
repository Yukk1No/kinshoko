// 测试里一次装进全部语言、全部模块的文案（#147）。页面只取当前语言、这种窗口要的模块（src/i18n/bundles.ts），
// 测试单独渲染任意组件、随时切换语言，所以用静态的全表。
import { i18n } from "../i18n/instance";
import { resources } from "../i18n/resources";

for (const [lang, bundles] of Object.entries(resources)) {
  for (const [ns, bundle] of Object.entries(bundles)) i18n.addResourceBundle(lang, ns, bundle, true, true);
}
