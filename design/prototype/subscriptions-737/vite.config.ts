// #737 订阅页统一交互与界面原型专属 Vite 配置：零侵入主工程源码，通过轻量化模块桥接运行真实组件壳。
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const protoDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(protoDir, "../../..");
const normalize = (p: string) => p.replaceAll("\\", "/");

function assertReplace(code: string, target: string | RegExp, replacement: string, label: string): string {
  const next = typeof target === "string"
    ? code.includes(target)
      ? code.replace(target, () => replacement)
      : null
    : target.test(code)
      ? code.replace(target, replacement)
      : null;
  if (next === null) {
    throw new Error(`[proto-737] bridge transform failed at "${label}"`);
  }
  return next;
}

function protoBridgePlugin(): Plugin {
  const wallBridgePath = normalize(resolve(protoDir, "wallBridge.ts"));
  const viewerBridgePath = normalize(resolve(protoDir, "viewerBridge.ts"));
  const artworkPath = normalize(resolve(protoDir, "artwork.ts"));
  const protoMainPath = resolve(protoDir, "ProtoMain.tsx");

  return {
    name: "kinshoko-proto-737-bridge",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      const cleanId = normalize(resolved.id.split("?")[0]);
      if (cleanId.endsWith("/src/pixiv/SubscriptionsMain.tsx")) {
        return protoMainPath;
      }
      return null;
    },
    transform(code, id) {
      const cleanId = normalize(id.split("?")[0]);

      if (cleanId.endsWith("/src/wall/wallShared.ts")) {
        return assertReplace(
          code,
          'export const CARD_BUTTONS = ".card-sources, .card-count, .card-check";',
          'export const CARD_BUTTONS = ".card-sources, .card-count, .card-check, .p737-corner-btn";',
          "wallShared CARD_BUTTONS",
        );
      }

      if (cleanId.endsWith("/src/ipc/tagsAndSearch.ts")) {
        let out = `import { protoThumbUrl, protoDisplayUrl, protoDisplayScaledUrl } from ${JSON.stringify(artworkPath)};\n${code}`;
        out = assertReplace(
          out,
          /export function thumbnailUrl\(address: string\): string \{\s*return convertFileSrc\("", "thumb"\) \+ address;\s*\}/,
          "export function thumbnailUrl(address: string): string {\n  return protoThumbUrl(address);\n}",
          "tagsAndSearch thumbnailUrl",
        );
        out = assertReplace(
          out,
          /export function displayUrl\(libraryId: string, imageId: string\): string \{\s*return convertFileSrc\("", "thumb"\) \+ `\$\{libraryId\}\/\$\{imageId\}\/full`;\s*\}/,
          "export function displayUrl(libraryId: string, imageId: string): string {\n  return protoDisplayUrl(libraryId, imageId);\n}",
          "tagsAndSearch displayUrl",
        );
        out = assertReplace(
          out,
          /export function displayScaledUrl\(libraryId: string, imageId: string, targetPx: number\): string \{\s*return convertFileSrc\("", "thumb"\) \+ `\$\{libraryId\}\/\$\{imageId\}\/fit-\$\{targetPx\}`;\s*\}/,
          "export function displayScaledUrl(libraryId: string, imageId: string, targetPx: number): string {\n  return protoDisplayScaledUrl(libraryId, imageId, targetPx);\n}",
          "tagsAndSearch displayScaledUrl",
        );
        return out;
      }

      if (cleanId.endsWith("/src/ipc/pixivBrowse.ts")) {
        let out = `import { protoPximgUrl } from ${JSON.stringify(artworkPath)};\n${code}`;
        out = assertReplace(
          out,
          /export function pixivImageSrc\(url: string\): string \| null \{\s*if \(!url\.startsWith\(IMAGE_HOST\)\) return null;\s*return convertFileSrc\("", "pximg"\) \+ url\.slice\(IMAGE_HOST\.length\);\s*\}/,
          "export function pixivImageSrc(url: string): string | null {\n  return protoPximgUrl(url);\n}",
          "pixivBrowse pixivImageSrc",
        );
        return out;
      }

      if (cleanId.endsWith("/src/wall/WallCard.tsx")) {
        let out = `import { ProtoCardOverlay } from ${JSON.stringify(wallBridgePath)};\n${code}`;
        out = assertReplace(
          out,
          /(\s*\)\}\r?\n\s*<\/Fragment>)/,
          "\n        )}\n      <ProtoCardOverlay cardId={card.id} box={b} corner={corner} trayPage={trayPage} />\n    </Fragment>",
          "WallCard overlay slot",
        );
        return out;
      }

      if (cleanId.endsWith("/src/wall/Wall.tsx")) {
        let out = `import { useProtoWallBridge } from ${JSON.stringify(wallBridgePath)};\n${code}`;
        out = assertReplace(
          out,
          /(\buseTrayMotion\(\{[\s\S]*?\}\);)/,
          "$1\n  const protoWall = useProtoWallBridge({ openSet, closeTray });",
          "Wall useProtoWallBridge",
        );
        out = assertReplace(
          out,
          /const switchTray = \(card: BrowserCard\) => \{\s*pruneTray\(\);\s*openTray\(card\);\s*\};/,
          `const switchTray = (card: BrowserCard) => {
    if (protoWall?.beforeOpenTray) {
      protoWall.beforeOpenTray(card, () => {
        pruneTray();
        openTray(card);
      });
      return;
    }
    pruneTray();
    openTray(card);
  };`,
          "Wall switchTray",
        );
        out = assertReplace(
          out,
          '{error && <p role="alert">{error}</p>}',
          '{protoWall?.renderWallHeader?.(workspaceScope?.kind === "library" ? workspaceScope.libraryId : "")}\n        {error && <p role="alert">{error}</p>}',
          "Wall renderWallHeader",
        );
        return out;
      }

      if (cleanId.endsWith("/src/viewer/Viewer.tsx")) {
        let out = `import { useProtoViewerAdapter } from ${JSON.stringify(viewerBridgePath)};\n${code}`;
        out = assertReplace(
          out,
          "const root = useRef<HTMLElement>(null);",
          "const root = useRef<HTMLElement>(null);\n  const protoAdapter = useProtoViewerAdapter();",
          "Viewer adapter hook",
        );
        out = assertReplace(
          out,
          "const name = detail.value?.originalName ?? null;",
          "const name = protoAdapter ? protoAdapter.title : (detail.value?.originalName ?? null);",
          "Viewer title override",
        );
        out = assertReplace(
          out,
          /if \(action === "viewer\.copy" && !window\.getSelection\(\)\?\.toString\(\)\) \{\s*e\.preventDefault\(\);\s*copy\(\);\s*return;\s*\}/,
          `if (action === "viewer.copy" && !window.getSelection()?.toString()) {
      e.preventDefault();
      if (!protoAdapter) copy();
      return;
    }`,
          "Viewer copy guard",
        );
        out = assertReplace(
          out,
          /"viewer\.cropMode": toggleSelecting,\r?\n\s*"viewer\.pin": \(\) => pin\(null\),/,
          '"viewer.cropMode": () => { if (!protoAdapter) toggleSelecting(); },\n      "viewer.pin": () => { if (!protoAdapter) pin(null); },',
          "Viewer crop/pin shortcut guard",
        );
        out = assertReplace(
          out,
          'if (action === "viewer.pinCrop" && crop && !(e.target instanceof Element && e.target.closest("button, select"))) {',
          'if (!protoAdapter && action === "viewer.pinCrop" && crop && !(e.target instanceof Element && e.target.closest("button, select"))) {',
          "Viewer pinCrop guard",
        );
        out = assertReplace(
          out,
          "const viewerTools = viewerDockItems(background, inspectorOpen, flipped);",
          "const viewerTools = protoAdapter ? protoAdapter.dockItems({ background, inspectorOpen, flipped }) : viewerDockItems(background, inspectorOpen, flipped);",
          "Viewer dock items",
        );
        out = assertReplace(
          out,
          "const tool = (id: string, member?: string) => {",
          "const tool = (id: string, member?: string) => {\n    if (protoAdapter?.handleDock(id, member, { reset, toggleFlip, setBackground, onToggleInspector })) return;",
          "Viewer dock action handler",
        );
        out = assertReplace(
          out,
          /<ViewerMenu[\s\S]*?onTrash=\{onTrash\}\s*\/>/,
          `{protoAdapter ? (
          protoAdapter.renderMenu({ reset, flipped, toggleFlip, background, setBackground, inspectorOpen, onToggleInspector })
        ) : (
          <ViewerMenu
            pin={pin}
            pinPart={pinPart}
            copy={copy}
            reveal={reveal}
            reset={reset}
            flipped={flipped}
            onToggleFlip={toggleFlip}
            background={background}
            setBackground={setBackground}
            inspectorOpen={inspectorOpen}
            onToggleInspector={onToggleInspector}
            onTrash={onTrash}
          />
        )}`,
          "Viewer context menu",
        );
        return out;
      }

      return null;
    },
  };
}

function homeRedirect(): Plugin {
  return {
    name: "kinshoko-proto-737-home",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? "").split("?")[0];
        if (path !== "/" && path !== "/index.html") return next();
        response.statusCode = 302;
        response.setHeader("Location", "/design/prototype/subscriptions-737/");
        response.end();
      });
    },
  };
}

export default defineConfig({
  root,
  base: "./",
  plugins: [protoBridgePlugin(), react(), homeRedirect()],
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1437,
    strictPort: true,
    open: false,
    watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**"] },
  },
  build: {
    target: "chrome131",
    outDir: "design/prototype/subscriptions-737/dist",
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      input: resolve(protoDir, "index.html"),
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
