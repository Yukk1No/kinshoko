// 一条命令跑起取证页：打包一次，再开本机服务器（http://127.0.0.1:1435/）。
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
const configFile = fileURLToPath(new URL("./vite.config.ts", import.meta.url));
await build({ configFile, logLevel: "warn" });
const server = await preview({ configFile });
server.printUrls();
