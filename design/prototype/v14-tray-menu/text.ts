// 原型自己的文案，中英各一份。落地时中文进 src/i18n/locales/zh-CN/desktop.ts，英文进 en/desktop.ts。
export type Lang = "zh" | "en";

const zh = {
  menu: "Kinshoko",
  open: "打开 Kinshoko",
  news: "订阅新图",
  newsOf: (n: number) => `订阅新图，${n} 张`,
  tuck: "收起钉图",
  untuck: "显示钉图",
  tuckOf: (n: number) => `收起钉图，桌面上有 ${n} 张`,
  untuckOf: (n: number) => `显示钉图，收起了 ${n} 张`,
  noPins: "桌面上没有钉图",
  capture: "截图",
  clip: "钉住剪贴板",
  noClip: "剪贴板没有图片",
  quit: "退出",
  quitting: "正在备份，完成后退出",
  sealOn: "安全模式：开",
  sealOff: "安全模式：关",
};

const en: typeof zh = {
  menu: "Kinshoko",
  open: "Open Kinshoko",
  news: "New images",
  newsOf: (n) => `New images from subscriptions, ${n}`,
  tuck: "Hide pins",
  untuck: "Show pins",
  tuckOf: (n) => `Hide pins, ${n} on the desktop`,
  untuckOf: (n) => `Show pins, ${n} hidden`,
  noPins: "No pins on the desktop",
  capture: "Screenshot",
  clip: "Pin clipboard",
  noClip: "No image",
  quit: "Quit",
  quitting: "Backing up, then quitting",
  sealOn: "Safe mode: on",
  sealOff: "Safe mode: off",
};

export const TEXT = { zh, en };
