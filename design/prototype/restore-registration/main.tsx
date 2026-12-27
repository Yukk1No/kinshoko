// #1379 原型：正式程序的 <App />，后端用 main-window-material 的样本，再加上备份的样本数据；打开设置 › 备份。
// 底部的条切换情况。一次性代码，不进正式程序。
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { installBackend, replies } from "../main-window-material/backend";
import { Bar, readScene } from "./Bar";
import { replies as sample } from "./sample";

installBackend();
// 手机上看原型用的是 Safari 内核，没有这个接口时 App 一启动就整页空白；正式版只跑在 WebView2 里，不需要。
globalThis.requestIdleCallback ??= (run) =>
  Number(setTimeout(() => run({ didTimeout: false, timeRemaining: () => 50 }), 1));
globalThis.cancelIdleCallback ??= (id) => clearTimeout(id);

const scene = readScene();
const base: Record<string, (args: Record<string, unknown>) => unknown> = { ...replies, ...sample(scene) };
mockIPC(async (command, args) => {
  const name = command.replace(/^plugin:[^|]+\|/, "");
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
await import("../../../src/styles.css");
await import("./prototype.css");

const [{ App }, { RuntimeProvider }, { TipProvider }, { followInterfaceLanguage }] = await Promise.all([
  import("../../../src/App"), import("../../../src/RuntimeSupport"), import("../../../src/ui/Tip"), import("../../../src/i18n"),
]);
followInterfaceLanguage();

createRoot(document.getElementById("root")!).render(
  <TipProvider>
    <RuntimeProvider><App /></RuntimeProvider>
    <Bar scene={scene} />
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
if (scene === "file" || scene === "fine") {
  const settings = await until(() => document.querySelector<HTMLButtonElement>('button[aria-label="设置"]'));
  settings.click();
  const tab = await until(() => [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent?.trim() === "备份"));
  tab.click();
  const choose = await until(() => document.querySelector<HTMLButtonElement>('[data-subpage-entry="backupFile"]'));
  choose.click();
}
