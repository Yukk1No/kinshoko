// #1145 原型：正式程序的 <App />，后端用 main-window-material 的样本，再加上备份的样本数据；打开设置 › 备份。
// 底部的条切换情况，以及“现在 / 改后”（“现在”把这次加的几行藏起来）。一次性代码，不进正式程序。
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { installBackend, replies } from "../main-window-material/backend";
import { Bar, readCase } from "./Bar";
import { backupReplies } from "./backup";

installBackend();
const pose = readCase();
const base = { ...replies, ...backupReplies(pose.case) };
mockIPC(async (command, args) => {
  const name = command.replace(/^plugin:[^|]+\|/, "");
  if (command === "plugin:dialog|open" || name === "pick_folder") return "F:\\恢复";
  const reply = base[name];
  if (reply) return reply((args ?? {}) as Record<string, unknown>);
  if (command.startsWith("plugin:") && !command.startsWith("plugin:library|") && !command.startsWith("plugin:desktop|")) {
    if (/is_|has_/.test(name)) return false;
    if (name === "scale_factor") return window.devicePixelRatio;
    return null;
  }
  console.warn("[prototype] no reply for", command, args);
  throw { code: "prototype" };
}, { shouldMockEvents: true });
(window as unknown as { __TAURI_INTERNALS__: { convertFileSrc: () => string } }).__TAURI_INTERNALS__.convertFileSrc = () => "";

// 缩略图：没有开发服务器，图片地址就地换成色块 SVG（颜色由图的编号决定，同 main-window-material）。
const swatch = (n: number, w: number, h: number) => {
  const hue = (n * 47) % 360, light = 38 + ((n * 29) % 40), chroma = n % 5 === 0 ? 0 : 0.03 + ((n * 13) % 9) / 100;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="oklch(${light}% ${chroma} ${hue})"/><stop offset="1" stop-color="oklch(${Math.max(18, light - 22)}% ${chroma * 0.8} ${(hue + 28) % 360})"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};
const srcSetter = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
Object.defineProperty(HTMLImageElement.prototype, "src", {
  ...srcSetter,
  set(value: string) {
    const m = /\/p(\d+)-(\d+)x(\d+)\//.exec(value);
    srcSetter.set!.call(this, m ? swatch(+m[1], +m[2], +m[3]) : value);
  },
});

document.documentElement.dataset.view = "main";
if (pose.before) document.documentElement.dataset.before = "";
await import("../../../src/styles.css");
await import("./prototype.css");

const [{ App }, { RuntimeProvider }, { TipProvider }, { followInterfaceLanguage }] = await Promise.all([
  import("../../../src/App"), import("../../../src/RuntimeSupport"), import("../../../src/ui/Tip"), import("../../../src/i18n"),
]);
followInterfaceLanguage();

createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <RuntimeProvider><App /></RuntimeProvider>
    <Bar pose={pose} />
  </TipProvider>,
);

// 打开设置 › 备份。
const until = async <T,>(find: () => T | null | undefined): Promise<T> => {
  for (;;) {
    const found = find();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 50));
  }
};
const settings = await until(() => document.querySelector<HTMLButtonElement>('button[aria-label="设置"]'));
settings.click();
const tab = await until(() => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent?.trim() === "备份"));
tab.click();
