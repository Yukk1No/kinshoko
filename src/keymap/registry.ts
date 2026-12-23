import { type GestureBinding, type KeyBinding, type KeymapEntry, KeymapRegistry } from "./KeymapRegistry";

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
  // 主窗口的固定按键（设置页第一组）。
  {
    scope: "main",
    action: "main.safeMode",
    labelKey: "settings:keys.safeMode",
    bindings: [key("s", { mod: true, shift: true })],
    editable: "allow",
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
    labelKey: "wall:menu.importFiles",
    bindings: [key("o", { mod: true, shift: false })],
    editable: "allow",
  },
  {
    scope: "main",
    action: "main.togglePane",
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
    labelKey: "common:image.pinWhole",
    bindings: [key("p")],
  },
  {
    scope: "wall",
    action: "wall.crop",
    labelKey: "common:image.pinPart",
    bindings: [key("F1")],
  },
  {
    scope: "wall",
    action: "wall.trash",
    labelKey: "common:image.trash",
    bindings: [key("Delete")],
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
  },
  {
    scope: "viewer",
    action: "viewer.previous",
    labelKey: "settings:keys.viewer.previous",
    bindings: [key("ArrowLeft", { shift: false })],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.next",
    labelKey: "settings:keys.viewer.next",
    bindings: [key("ArrowRight", { shift: false })],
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
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.details",
    labelKey: "settings:keys.viewer.details",
    bindings: [key("i")],
    settings: { group: "viewer" },
  },
  {
    scope: "viewer",
    action: "viewer.back",
    labelKey: "settings:keys.viewer.back",
    bindings: [key("Escape", { mod: "any", alt: "any" })],
    settings: { group: "viewer" },
  },

  // 查看器已有、但设置页原来没有列出的键盘操作。
  {
    scope: "viewer",
    action: "viewer.flip",
    labelKey: "viewer:tools.flipHorizontal",
    bindings: [key("h")],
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
  },
  {
    scope: "viewer",
    action: "viewer.createCrop",
    labelKey: "viewer:crop.createDefault",
    bindings: [key(" ", { display: "Space" })],
  },
  {
    scope: "viewer",
    action: "viewer.panUp",
    labelKey: "viewer:pan.up",
    bindings: [key("w"), key("ArrowUp", { alt: true })],
  },
  {
    scope: "viewer",
    action: "viewer.panDown",
    labelKey: "viewer:pan.down",
    bindings: [key("s"), key("ArrowDown", { alt: true })],
  },
  {
    scope: "viewer",
    action: "viewer.panLeft",
    labelKey: "viewer:pan.left",
    bindings: [key("a"), key("ArrowLeft", { alt: true })],
  },
  {
    scope: "viewer",
    action: "viewer.panRight",
    labelKey: "viewer:pan.right",
    bindings: [key("d"), key("ArrowRight", { alt: true })],
  },
  {
    scope: "viewer",
    action: "viewer.cropResize",
    labelKey: "viewer:crop.adjust",
    bindings: [
      key("ArrowUp", { shift: true }),
      key("ArrowDown", { shift: true }),
      key("ArrowLeft", { shift: true }),
      key("ArrowRight", { shift: true }),
    ],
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
  },
  {
    scope: "captures",
    action: "captures.preview",
    labelKey: "desktop:history.preview",
    bindings: [key(" ", { display: "Space" })],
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
  {
    scope: "capture",
    action: "capture.createRegion",
    labelKey: "desktop:capture.createDefault",
    bindings: [key(" ", { display: "Space" }), key("r")],
  },
  {
    scope: "capture",
    action: "capture.move",
    labelKey: "desktop:capture.adjust",
    bindings: [
      key("ArrowUp", { shift: false, alt: "any" }),
      key("ArrowDown", { shift: false, alt: "any" }),
      key("ArrowLeft", { shift: false, alt: "any" }),
      key("ArrowRight", { shift: false, alt: "any" }),
    ],
  },
  {
    scope: "capture",
    action: "capture.resize",
    labelKey: "desktop:capture.adjust",
    bindings: [
      key("ArrowUp", { shift: true, alt: "any" }),
      key("ArrowDown", { shift: true, alt: "any" }),
      key("ArrowLeft", { shift: true, alt: "any" }),
      key("ArrowRight", { shift: true, alt: "any" }),
    ],
  },
] as const satisfies readonly KeymapEntry[];

export const keymapRegistry = new KeymapRegistry(KEYMAP_ENTRIES);
export type KeymapAction = (typeof KEYMAP_ENTRIES)[number]["action"];
