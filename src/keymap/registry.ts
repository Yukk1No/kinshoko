import { type GestureBinding, type KeyBinding, type KeymapEntry, KeymapRegistry } from "./KeymapRegistry";

export { escapeKey } from "./escape";
export { isImeComposing } from "./KeymapRegistry";

const key = (key: string, options: Partial<Omit<KeyBinding, "kind" | "key">> = {}): KeyBinding => ({
  kind: "key",
  key,
  ...options,
});
const gesture = (textKey: string): GestureBinding => ({ kind: "gesture", textKey });

/**
 * 页面内快捷键的声明表。`settings` 标出的条目由设置页直接渲染；
 * 未标出的条目是已经接入注册表、但设置页原来就没有列出的动作。
 */
export const KEYMAP_ENTRIES = [
  {
    scope: "main",
    action: "main.back",
    labelKey: "settings:keys.back",
    editable: "allow",
    bindings: [key("ArrowLeft", { alt: true, shift: false })],
  },
  {
    scope: "main",
    action: "main.forward",
    labelKey: "settings:keys.forward",
    editable: "allow",
    bindings: [key("ArrowRight", { alt: true, shift: false })],
  },
  // 主窗口的固定按键（设置页第一组）。
  {
    scope: "main",
    action: "main.safeMode",
    labelKey: "settings:keys.safeMode",
    bindings: [key("s", { mod: true, shift: true })],
    editable: "allow",
    ignoreRepeat: true,
    settings: { group: "main", hintKey: "settings:keys.fixedHint" },
  },
  {
    scope: "main",
    action: "main.zoomIn",
    labelKey: "settings:keys.zoomIn",
    bindings: [key("=", { mod: true }), key("+", { mod: true })],
    editable: "allow",
    settings: { group: "main", hintKey: "settings:keys.fixedHint" },
  },
  {
    scope: "main",
    action: "main.zoomOut",
    labelKey: "settings:keys.zoomOut",
    bindings: [key("-", { mod: true })],
    editable: "allow",
    settings: { group: "main", hintKey: "settings:keys.fixedHint" },
  },
  {
    scope: "main",
    action: "main.zoomReset",
    labelKey: "settings:keys.zoomReset",
    bindings: [key("0", { mod: true })],
    editable: "allow",
    settings: { group: "main", hintKey: "settings:keys.fixedHint" },
  },
  {
    scope: "main",
    action: "main.toggleInspector",
    labelKey: "settings:keys.details",
    bindings: [key("i")],
    ignoreRepeat: true,
    settings: { group: "main", hintKey: "settings:keys.fixedHint" },
  },
  // 图片页的查找框；订阅页是另一个查找（subscriptionSearch.open），键位相同。
  {
    scope: "main",
    action: "main.search",
    labelKey: "settings:keys.search",
    bindings: [key("f", { mod: true, shift: false, editable: "allow" }), key("/")],
    settings: { group: "main", hintKey: "settings:keys.fixedHint" },
  },
  {
    scope: "main",
    action: "main.importImages",
    ignoreRepeat: true,
    labelKey: "importing:plan.title",
    bindings: [key("o", { mod: true, shift: false })],
    editable: "allow",
  },
  {
    scope: "main",
    action: "main.togglePane",
    ignoreRepeat: true,
    labelKey: "shell:emptyPane.collapse",
    bindings: [key("b", { mod: true, shift: false })],
    editable: "allow",
  },
  {
    scope: "main",
    action: "main.sectionBrowse",
    labelKey: "shell:nav.browse",
    bindings: [key("1", { mod: true, shift: false })],
    editable: "allow",
  },
  {
    scope: "main",
    action: "main.sectionGroups",
    labelKey: "shell:nav.groups",
    bindings: [key("2", { mod: true, shift: false })],
    editable: "allow",
  },
  {
    scope: "main",
    action: "main.sectionCaptures",
    labelKey: "shell:nav.captures",
    bindings: [key("3", { mod: true, shift: false })],
    editable: "allow",
  },
  {
    scope: "main",
    action: "main.sectionSubscriptions",
    labelKey: "shell:nav.subscriptions",
    bindings: [key("4", { mod: true, shift: false })],
    editable: "allow",
  },

  // 图片墙动作。
  {
    scope: "wall",
    action: "wall.pin",
    ignoreRepeat: true,
    labelKey: "common:image.pinWhole",
    bindings: [key("p")],
  },
  {
    scope: "wall",
    action: "wall.crop",
    ignoreRepeat: true,
    labelKey: "common:image.pinPart",
    bindings: [key("F1")],
  },
  {
    scope: "wall",
    action: "wall.trash",
    labelKey: "common:image.trash",
    bindings: [key("Delete")],
    ignoreRepeat: true,
  },
  {
    scope: "wall",
    action: "wall.selectAll",
    labelKey: "wall:menu.selectAll",
    bindings: [key("a", { mod: true, shift: false })],
  },
  {
    scope: "wall",
    action: "wall.copy",
    labelKey: "common:image.copy",
    bindings: [key("c", { mod: true, shift: false })],
  },
  {
    scope: "wall",
    action: "wall.paste",
    labelKey: "wall:menu.importClipboard",
    bindings: [key("v", { mod: true, shift: false })],
  },

  // 查看器（设置页第二组；前三个是非键盘操作）。
  {
    scope: "viewer",
    action: "viewer.zoom",
    labelKey: "settings:keys.viewer.zoom",
    bindings: [gesture("settings:keys.key.wheel")],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.pan",
    labelKey: "settings:keys.viewer.pan",
    bindings: [gesture("settings:keys.key.drag")],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.cropGesture",
    labelKey: "settings:keys.viewer.crop",
    bindings: [gesture("settings:keys.key.shiftDrag")],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.cropMode",
    // 仅在系统未占用 F1、按键送达页面时生效，不能作为固定快捷键展示。
    labelKey: "viewer:tools.crop",
    bindings: [key("F1")],
    ignoreRepeat: true,
  },
  {
    scope: "viewer",
    action: "viewer.previous",
    labelKey: "settings:keys.viewer.previous",
    bindings: [key("ArrowLeft")],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.next",
    labelKey: "settings:keys.viewer.next",
    bindings: [key("ArrowRight")],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.fit",
    labelKey: "settings:keys.viewer.fit",
    bindings: [key("0")],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.actual",
    labelKey: "settings:keys.viewer.actual",
    bindings: [key("1")],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.pin",
    labelKey: "settings:keys.viewer.pin",
    bindings: [key("p")],
    ignoreRepeat: true,
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.details",
    labelKey: "settings:keys.viewer.details",
    bindings: [key("i")],
    ignoreRepeat: true,
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.back",
    labelKey: "settings:keys.viewer.back",
    bindings: [key("Escape", { mod: "any", alt: "any" })],
    ignoreRepeat: true,
    settings: { group: "viewer" },
  },

  {
    scope: "viewer",
    action: "viewer.eyedropper",
    labelKey: "colors:dropper.title",
    bindings: [key("e")],
    ignoreRepeat: true,
    settings: { group: "viewer" },
  },

  // 看图取色停住时的色样纸（useEyedropper）：按键写在按钮上，设置页不列。
  {
    scope: "dropper",
    action: "dropper.copy",
    labelKey: "colors:dropper.copy",
    bindings: [key("c")],
    ignoreRepeat: true,
  },
  {
    scope: "dropper",
    action: "dropper.find",
    labelKey: "colors:dropper.find",
    bindings: [key("Enter")],
    ignoreRepeat: true,
  },
  // 图片墙上的选色区：先放下吸管，再收起选色区。
  {
    scope: "wall",
    action: "wall.closeColors",
    labelKey: "colors:collapse",
    bindings: [key("Escape")],
    ignoreRepeat: true,
  },

  // 查看器已有、但设置页原来没有列出的键盘操作。
  {
    scope: "viewer",
    action: "viewer.flip",
    labelKey: "viewer:tools.flipHorizontal",
    bindings: [key("h")],
    ignoreRepeat: true,
  },
  {
    scope: "viewer",
    action: "viewer.focus",
    labelKey: "settings:keys.viewer.focus",
    bindings: [key("f", { shift: false })],
    ignoreRepeat: true,
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.grayscale",
    labelKey: "viewer:tools.grayscale",
    bindings: [key("g")],
    ignoreRepeat: true,
  },
  {
    scope: "viewer",
    action: "viewer.zoomIn",
    labelKey: "viewer:zoomIn",
    bindings: [key("="), key("+")],
  },
  {
    scope: "viewer",
    action: "viewer.zoomOut",
    labelKey: "viewer:zoomOut",
    bindings: [key("-"), key("_")],
  },
  {
    scope: "viewer",
    action: "viewer.copy",
    labelKey: "common:image.copy",
    bindings: [key("c", { mod: true, shift: false })],
  },
  {
    scope: "viewer",
    action: "viewer.pinCrop",
    labelKey: "common:image.pinPart",
    bindings: [key("Enter", { mod: "any", alt: "any" })],
    ignoreRepeat: true,
  },
  {
    scope: "viewer",
    action: "viewer.trash",
    labelKey: "common:image.trash",
    bindings: [key("Delete")],
    // 删完接着显示下一张：按住不放不能一路删下去。
    ignoreRepeat: true,
  },

  // 订阅页搜索。
  {
    scope: "subscriptionSearch",
    action: "subscriptionSearch.open",
    labelKey: "subscriptions:browse.search",
    bindings: [key("f", { mod: true, shift: false, editable: "allow" }), key("/")],
  },
  {
    scope: "subscriptionSearch",
    action: "subscriptionSearch.close",
    labelKey: "subscriptions:browse.closeSearch",
    bindings: [key("Escape", { mod: "any", alt: "any" })],
    editable: "allow",
  },
  {
    scope: "subscriptionSearch",
    action: "subscriptionSearch.submit",
    labelKey: "subscriptions:browse.search",
    bindings: [key("Enter", { mod: "any", alt: "any" })],
    editable: "allow",
  },
  // 最近搜索里选中一条时：点按删这一条，按住不放清空全部（与按住 × 同一套），见 CompassSearch。
  {
    scope: "subscriptionSearch",
    action: "subscriptionSearch.removeRecent",
    labelKey: "subscriptions:compass.recentRemoveTip",
    bindings: [key("Delete")],
    editable: "allow",
    ignoreRepeat: true,
  },

  // 以下只登记、不在设置页列出（#839 D-K2）：为了查得出键位冲突，并共用输入法与已处理按键的守卫。

  // 侧栏文件夹行：Alt+方向键挪文件夹。带别的修饰键也算命中，挪不挪由调用方判断，保证按键不落到折起与展开上。
  {
    scope: "sidebar",
    action: "sidebar.moveFolder",
    bindings: [
      key("ArrowUp", { alt: true, mod: "any" }),
      key("ArrowDown", { alt: true, mod: "any" }),
      key("ArrowLeft", { alt: true, mod: "any" }),
      key("ArrowRight", { alt: true, mod: "any" }),
    ],
  },

  // 截图侧栏的卡片（#149）：焦点在卡片上时才响应，浮层开着时不响应（CaptureHistoryPanel）。
  {
    scope: "captures",
    action: "captures.open",
    labelKey: "desktop:history.pin",
    bindings: [key("Enter")],
    ignoreRepeat: true,
  },
  {
    scope: "captures",
    action: "captures.preview",
    labelKey: "desktop:history.preview",
    bindings: [key(" ", { display: "Space" })],
    ignoreRepeat: true,
  },
  {
    scope: "captures",
    action: "captures.copy",
    labelKey: "desktop:history.copy",
    bindings: [key("c", { mod: true, shift: false })],
  },
  {
    scope: "captures",
    action: "captures.delete",
    labelKey: "desktop:history.delete",
    bindings: [key("Delete"), key("Backspace")],
    // 删后焦点交给邻卡，长按不能再删一批、顶掉刚才的撤销。
    ignoreRepeat: true,
  },
  {
    scope: "captures",
    action: "captures.selectAll",
    labelKey: "desktop:history.selectAll",
    bindings: [key("a", { mod: true, shift: false })],
  },
  {
    scope: "captures",
    action: "captures.stopSelecting",
    labelKey: "desktop:history.stopSelecting",
    bindings: [key("Escape")],
    ignoreRepeat: true,
  },
  {
    scope: "captures",
    action: "captures.previous",
    bindings: [key("ArrowUp", { shift: "any" })],
  },
  {
    scope: "captures",
    action: "captures.next",
    bindings: [key("ArrowDown", { shift: "any" })],
  },

  // 参考组侧栏的“按天分开”：焦点在侧栏里时才响应（DeskGroupsPanel）。
  {
    scope: "groups",
    action: "groups.back",
    labelKey: "desktop:deskPanel.back",
    bindings: [key("Escape")],
  },

  // 详情里的备注框。
  {
    scope: "inspector",
    action: "inspector.saveNote",
    labelKey: "inspector:note.saveLabel",
    bindings: [key("Enter", { mod: true, alt: "any" })],
    editable: "allow",
  },

  // 截图窗口（独立页面）。
  {
    scope: "capture",
    action: "capture.cancel",
    labelKey: "desktop:capture.cancel",
    bindings: [key("Escape", { mod: "any", alt: "any" })],
  },
  {
    scope: "capture",
    action: "capture.pin",
    labelKey: "desktop:capture.pin",
    bindings: [key("Enter", { mod: "any", alt: "any" }), key("F3", { mod: "any", alt: "any" })],
  },
  {
    scope: "capture",
    action: "capture.copy",
    labelKey: "desktop:capture.copy",
    bindings: [key("c", { mod: true, alt: "any" })],
  },
] as const satisfies readonly KeymapEntry[];

export const keymapRegistry = new KeymapRegistry(KEYMAP_ENTRIES);
export type KeymapAction = (typeof KEYMAP_ENTRIES)[number]["action"];
