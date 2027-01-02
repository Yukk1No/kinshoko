import type { Translation } from "./translation";
import update from "./locales/zh-CN/update";
import errors from "./locales/zh-CN/errors";
import pins from "./locales/zh-CN/pins";
import common from "./locales/zh-CN/common";
import shell from "./locales/zh-CN/shell";
import wall from "./locales/zh-CN/wall";
import viewer from "./locales/zh-CN/viewer";
import library from "./locales/zh-CN/library";
import search from "./locales/zh-CN/search";
import colors from "./locales/zh-CN/colors";
import workspace from "./locales/zh-CN/workspace";
import tags from "./locales/zh-CN/tags";
import inspector from "./locales/zh-CN/inspector";
import tagging from "./locales/zh-CN/tagging";
import tagGroups from "./locales/zh-CN/tagGroups";
import legacyNames from "./locales/zh-CN/legacyNames";
import desktop from "./locales/zh-CN/desktop";
import guide from "./locales/zh-CN/guide";
import subscriptions from "./locales/zh-CN/subscriptions";
import importing from "./locales/zh-CN/importing";
import settings from "./locales/zh-CN/settings";
import tagSettings from "./locales/zh-CN/tagSettings";
import backup from "./locales/zh-CN/backup";
import fidelity from "./locales/zh-CN/fidelity";
import enUpdate from "./locales/en/update";
import enErrors from "./locales/en/errors";
import enPins from "./locales/en/pins";
import enCommon from "./locales/en/common";
import enShell from "./locales/en/shell";
import enWall from "./locales/en/wall";
import enViewer from "./locales/en/viewer";
import enLibrary from "./locales/en/library";
import enSearch from "./locales/en/search";
import enColors from "./locales/en/colors";
import enWorkspace from "./locales/en/workspace";
import enTags from "./locales/en/tags";
import enInspector from "./locales/en/inspector";
import enTagging from "./locales/en/tagging";
import enTagGroups from "./locales/en/tagGroups";
import enLegacyNames from "./locales/en/legacyNames";
import enDesktop from "./locales/en/desktop";
import enGuide from "./locales/en/guide";
import enSubscriptions from "./locales/en/subscriptions";
import enImporting from "./locales/en/importing";
import enSettings from "./locales/en/settings";
import enTagSettings from "./locales/en/tagSettings";
import enBackup from "./locales/en/backup";
import enFidelity from "./locales/en/fidelity";

/**
 * 界面文案（#353）：按功能模块分文件，`zh-CN` 为源语言，`en` 为翻译。新增模块时两边各加一份，
 * 再登记到这里；译文少了模块或键，`tsc` 报错。
 */
export const zhCN = {
  update,
  errors,
  pins,
  common,
  shell,
  wall,
  viewer,
  library,
  search,
  colors,
  workspace,
  tags,
  inspector,
  tagging,
  tagGroups,
  legacyNames,
  subscriptions,
  desktop,
  guide,
  importing,
  settings,
  tagSettings,
  backup,
  fidelity,
};

export const resources = {
  "zh-CN": zhCN,
  en: {
    update: enUpdate,
    errors: enErrors,
    pins: enPins,
    common: enCommon,
    shell: enShell,
    wall: enWall,
    viewer: enViewer,
    library: enLibrary,
    search: enSearch,
    colors: enColors,
    workspace: enWorkspace,
    tags: enTags,
    inspector: enInspector,
    tagging: enTagging,
    tagGroups: enTagGroups,
    legacyNames: enLegacyNames,
    desktop: enDesktop,
    guide: enGuide,
    importing: enImporting,
    settings: enSettings,
    tagSettings: enTagSettings,
    backup: enBackup,
    fidelity: enFidelity,
    subscriptions: enSubscriptions,
  } satisfies { [M in keyof typeof zhCN]: Translation<(typeof zhCN)[M]> },
};
