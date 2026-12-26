import { describe, expect, it } from "vitest";
import {
  allDecls,
  type Exemption,
  hardFocus,
  hasFocusFeedback,
  repoFiles,
  settle,
  silentFocus,
} from "../ui/popupWizard.scan";

// 焦点环只有一种写法（#489）：outline: var(--focus-ring)，偏移只用 var(--focus-offset) / var(--focus-inset)。
// 令牌在 tokens.css；什么时候用负偏移见 design/ui-system/tokens.md「焦点环」。
// 令牌分两份：基础令牌与复合材质（tokens-materials.css）。
const TOKEN_FILES = new Set(["./tokens.css", "./tokens-materials.css"]);
const sheets = import.meta.glob<string>("../**/*.css", { query: "?raw", import: "default", eager: true });

const business = allDecls(
  repoFiles(Object.fromEntries(Object.entries(sheets).filter(([path]) => !TOKEN_FILES.has(path))), "src/styles"),
);
const CLEAN = { fresh: [], stale: [] };

const RINGS: Exemption[] = [
  {
    file: "src/ui/dialogs-tasks.css",
    scope: ".k-group-member:hover, .k-group-member:has(:focus-visible)",
    prop: "box-shadow",
    reason: "同组图片露出操作按钮时的细边，和悬停同一条；焦点环画在里面的按钮上",
  },
  {
    file: "src/ui/fields.css",
    scope: '.k-input[data-invalid]:focus-within, .k-input[aria-invalid="true"]:focus',
    prop: "box-shadow",
    reason: "填错的输入框聚焦时仍保留红圈，光标说明在哪里输入",
  },
];

/** 清掉了描边、又不能从选择器看出反馈画在哪的地方；`feedback` 给出反馈所在的规则，规则没了这里就失败。 */
interface Quiet extends Exemption {
  feedback?: string;
}
const CONTAINER = "只是容器或程序移入焦点的落点，不在 Tab 顺序里；里面的控件照常画焦点环";
const QUIET: Quiet[] = [
  {
    file: "src/wall/wall.css",
    scope: '.card[aria-selected="true"]',
    prop: "outline",
    reason: "选中的图片改用强调色双圈，和焦点一样看得出在哪张",
  },
  { file: "src/viewer/viewer.css", scope: ".viewer:focus-visible", prop: "outline", reason: CONTAINER },
  {
    file: "src/ui/media-card.css",
    scope: ".k-media-card-open:focus-visible",
    prop: "outline",
    reason: "焦点环画在整张卡上",
    feedback: ".k-media-card:has(.k-media-card-open:focus-visible)",
  },
  {
    file: "src/ui/paper-controls.css",
    scope: ".k-picker-search > input",
    prop: "outline",
    reason: "打开浮层就在查找框里，有光标；方向键走到的行有底色或内焦点环",
  },
  {
    file: "src/ui/paper-controls.css",
    scope: ".k-picker-list",
    prop: "outline",
    reason: "名单整体拿焦点，走到的那一行有底色或内焦点环",
  },
  {
    file: "src/ui/row.css",
    scope: ".k-row[data-drop]",
    prop: "outline",
    reason: "拖动图片经过这一行时的落点样式，不是键盘焦点",
  },
  { file: "src/ui/toast.css", scope: ".k-toasts", prop: "outline", reason: CONTAINER },
  {
    file: "src/ui/token.css",
    scope: ".k-token.is-inspector .tag-find:focus-visible",
    prop: "outline",
    reason: "焦点环画在整个标签上",
    feedback: ".k-token.is-inspector.is-findable:has(.tag-find:focus-visible)",
  },
  { file: "src/ui/ui-dock.css", scope: ".k-dialog:focus-visible", prop: "outline", reason: CONTAINER },
  { file: "src/ui/ui.css", scope: ".k-positioner", prop: "outline", reason: CONTAINER },
  { file: "src/ui/ui.css", scope: ".k-popup", prop: "outline", reason: CONTAINER },
  { file: "src/ui/ui.css", scope: ".k-item", prop: "outline", reason: "菜单行走到时整行换底色（data-highlighted）" },
  { file: "src/settings/settings.css", scope: ".k-set-page", prop: "outline", reason: CONTAINER },
  {
    file: "src/settings/settings.css",
    scope: ".k-key-recorder",
    prop: "outline",
    reason: "录制快捷键时整行换成强调色浅底（.k-set-row.is-recording）",
  },
  {
    file: "src/pixiv/pixiv.css",
    scope: ":is(.pw-artist-hero-name, .pw-result-capsule):focus",
    prop: "outline",
    reason: CONTAINER,
  },
  {
    file: "src/pixiv/artist-directory.css",
    scope: ".pw-dir-search",
    prop: "outline",
    reason: "焦点环画在外面的查找框上",
    feedback: ".pw-dir-searchbox:focus-within",
  },
  {
    file: "src/pixiv/pixiv-dock.css",
    scope: ".pw-dock-search-well > input",
    prop: "outline",
    reason: "外面是 .k-input，输入时槽口的线变实",
    feedback: ".k-input:focus-within",
  },
  {
    file: "src/pixiv/pixiv-dock.css",
    scope: ".pw-dock-tray-filter > input",
    prop: "outline",
    reason: "外面是 .k-input，输入时槽口的线变实",
    feedback: ".k-input:focus-within",
  },
  {
    file: "src/library/smart-folders.css",
    scope: ".smart-folder-row[data-quiet-focus]:focus-visible",
    prop: "outline",
    reason: "鼠标拖完放下时把焦点还给这一行，不闪出焦点环；按任意键就恢复",
  },
  {
    file: "src/desktop/desk-groups.css",
    scope: ".desk-layout-head .k-section-label",
    prop: "outline",
    reason: CONTAINER,
  },
];

describe("焦点环", () => {
  it("除令牌文件外，焦点样式只写 var(--focus-ring) 与偏移令牌，不自己画描边、圈或光晕", () => {
    expect(settle(hardFocus(business), RINGS), "控件用 outline: var(--focus-ring)，输入槽用 var(--well-focus)").toEqual(
      CLEAN,
    );
  });

  it("清掉描边的地方都有看得见的焦点反馈，或登记了反馈画在哪", () => {
    expect(settle(silentFocus(business), QUIET), "同一控件、里面一层或父级要画 var(--focus-ring)").toEqual(CLEAN);
  });

  it("登记的反馈规则都还在", () => {
    const gone = QUIET.filter((entry) => entry.feedback && !hasFocusFeedback(business, entry.feedback));
    expect(gone.map((entry) => entry.scope)).toEqual([]);
  });
});
