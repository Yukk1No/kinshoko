// 一条命令跑起原型：打包一次，再开本机服务器。打包后的页面一点就开，不用等几百个文件一个个加载。
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";

const configFile = fileURLToPath(new URL("./vite.config.ts", import.meta.url));
console.log("正在打包…");
await build({ configFile, logLevel: "warn" });
const server = await preview({ configFile });
console.log("打开这个地址：");
server.printUrls();
