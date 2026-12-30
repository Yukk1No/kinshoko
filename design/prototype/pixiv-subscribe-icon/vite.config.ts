// 订阅按钮文字与图标对比：npx vite --config design/prototype/pixiv-subscribe-icon/vite.config.ts（端口 1433）。
// 正式程序的源码不改：只在这个服务器里把卡片上的“订阅”按钮换成 SubscribeButton.tsx。
import { fileURLToPath } from "node:url";
import { mergeConfig, type Plugin } from "vite";
import base from "../pixiv-artists/vite.config";

const button = fileURLToPath(new URL("./SubscribeButton.tsx", import.meta.url));

function swap(code: string, from: RegExp, to: string): string {
  if (!from.test(code)) throw new Error(`正式程序的写法变了，换不进去：${from}`);
  return code.replace(from, to);
}

function subscribeButton(): Plugin {
  return {
    name: "subscribe-button",
    enforce: "pre",
    transform(code, id) {
      if (id.endsWith("/src/pixiv/ArtistDirectoryCard.tsx")) {
        const swapped = swap(
          code,
          /<button\s+type="button"\s+className="k-btn is-sm pw-dir-subscribe"[\s\S]*?<\/button>/,
          "<SubscribeButton row={row} busy={busy} onSubscribe={onSubscribe} />",
        );
        return `import { SubscribeButton } from ${JSON.stringify(button)};\n${swapped}`;
      }
      // 对比页按方案分行，不按名字排。
      if (id.endsWith("/src/pixiv/useArtistDirectoryView.ts"))
        return swap(
          code,
          /return collator\.compare\(a\.name, b\.name\) \|\|/,
          'return (new URLSearchParams(location.search).has("compare") ? 0 : collator.compare(a.name, b.name)) ||',
        );
    },
  };
}

export default mergeConfig(base, { plugins: [subscribeButton()], server: { port: 1433 } });
