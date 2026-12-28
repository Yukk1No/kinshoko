// 主窗口的页面入口（index.html）。截图框选与钉图菜单窗口各有自己的页面（src/entries/），还原度门槛实验窗口
// 借这个页面（?view=fidelity-gate），它的界面按需加载，主窗口不带。窗口与页面的对应见 src/entries/windows.ts。
import { mount, startWindow, view } from "./entries/bootstrap";
import { App } from "./App";
import { RuntimeProvider } from "./RuntimeSupport";
import { RecoveryWindow } from "./shell/RecoveryPage";
import { markStartup } from "./startupTiming";
import { installDialogOrigin } from "./ui/dialogOrigin";
import "./styles.css";

startWindow();

const recovery = ({ retry }: { retry: () => void }) => <RecoveryWindow retry={retry} />;

if (view === "fidelity-gate") {
  void import("./fidelity/FidelityGate").then(({ FidelityGate }) => mount(<FidelityGate />, recovery));
} else {
  // 对话框从打开它的按钮处长出来（#448）。
  installDialogOrigin(window);
  // 首屏耗时（#313）：页面脚本开始执行。
  markStartup("scriptStarted");
  // #102 T7：开发模式的帧时间探针。启用条件是 Vite 开发服务器，或构建时显式设置 VITE_KINSHOKO_PERF=1
  // （用生产构建量帧时间）。条件在构建时折叠为常量，发行构建不含 ./perf。
  if (import.meta.env.DEV || import.meta.env.VITE_KINSHOKO_PERF === "1")
    void import("./perf/install").then((m) => m.installPerfProbe(window));
  mount(
    <RuntimeProvider>
      <App />
    </RuntimeProvider>,
    recovery,
  );
}
