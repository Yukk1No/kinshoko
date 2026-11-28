// #737 原型入口：正式程序的 <App />（src/ 原样引用），后端换成 backend.ts 的样本数据，订阅页换成 ProtoMain.tsx。
// 一次性代码，不进正式程序。
import "./install";
import "../../../src/styles.css";
import { createRoot } from "react-dom/client";
import { App } from "../../../src/App";
import { RuntimeProvider } from "../../../src/RuntimeSupport";
import { TipProvider } from "../../../src/ui/Tip";
import { followInterfaceLanguage } from "../../../src/i18n";
import { ProtoBar } from "./ProtoBar";

document.documentElement.dataset.view = "main";
followInterfaceLanguage();

createRoot(document.getElementById("root")!).render(
  // 不套 StrictMode：开发模式下它会把图片墙缩略图的 ref 清理多跑一遍，图就不加载了。
  <TipProvider>
    <RuntimeProvider>
      <App />
    </RuntimeProvider>
  </TipProvider>,
);

// 原型条挂在 <body> 外面：“窄”时 body 缩成 720 px 宽的程序窗口，原型条留在窗口外。
const bar = document.createElement("div");
bar.className = "proto-bar-root";
document.documentElement.append(bar);
createRoot(bar).render(<ProtoBar />);

// 一打开就进订阅页（正式程序要点左边的订阅图标）。程序还没准备好时点了没反应，所以一直试到进去为止。
let tries = 0;
const enter = () => {
  if (document.querySelector(".pw-main") || tries++ > 60) return;
  document.querySelector<HTMLButtonElement>('button[aria-label="订阅"]')?.click();
  setTimeout(enter, 250);
};
setTimeout(enter, 300);
