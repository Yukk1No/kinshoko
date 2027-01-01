// 新手教程原型的入口：教程盖在正式程序上面；跳过或走完就露出真正的 <App />（src/ 原样引用，数据是假的）。
// 地址参数见 docs/prototypes/v14-onboarding/README.md：?at=步骤-状态 直接打开某一幕，?theme=dark，?still 关掉动画。
import { type ComponentType, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

const params = new URLSearchParams(location.search);
const theme = params.get("theme");
if (theme) document.documentElement.dataset.theme = theme;
document.documentElement.dataset.view = "main";

await import("../../../src/styles.css");
await import("./onboarding.css");
const { CLOSE, installGuideBackend } = await import("./backend");
const { firstGuide } = await import("./state");
const first = firstGuide();
await installGuideBackend({ ...first, imported: false, settings: first.settings });

const [{ TipProvider }, { RuntimeProvider }, { followInterfaceLanguage }, { loadWindowText }, { Guide }, { AppExtras, FirstClose }] =
  await Promise.all([
    import("../../../src/ui/Tip"),
    import("../../../src/RuntimeSupport"),
    import("../../../src/i18n"),
    import("../../../src/i18n/bundles"),
    import("./Guide"),
    import("./AppExtras"),
  ]);
await loadWindowText("main");
followInterfaceLanguage();
await document.fonts.ready;

function Prototype() {
  const [guide, setGuide] = useState(first);
  const [App, setApp] = useState<ComponentType | null>(null);
  const change = useCallback((next: Partial<typeof first>) => setGuide((now) => ({ ...now, ...next })), []);
  const open = useCallback(
    async (notice: typeof first.notice, from: typeof first) => {
      if (!App) {
        // 走完“常驻”那一步才算定下来；中途跳过，开机启动保持关着。
        await installGuideBackend({ ...from, settings: from.settled ? from.settings : { ...from.settings, boot: false, stay: true } });
        const { App: Real } = await import("../../../src/App");
        flushSync(() => setApp(() => Real));
      }
      change({ step: "app", notice, single: false, again: false });
    },
    [App, change],
  );
  // biome-ignore lint: 直接打开正式程序的那几幕只在开头准备一次
  useEffect(() => {
    if (first.step === "app") void open(first.notice, first);
  }, []);
  useEffect(() => {
    // 第一次关窗：人回到桌面，右下角说明它还在。
    const close = () => setGuide((now) => (now.step === "app" ? { ...now, step: "close", phase: "todo" } : now));
    addEventListener(CLOSE, close);
    return () => removeEventListener(CLOSE, close);
  }, []);
  const inApp = guide.step === "app";
  return (
    <TipProvider>
      <div className="g-app" inert={!inApp || undefined}>
        {App && (
          <RuntimeProvider>
            <App />
          </RuntimeProvider>
        )}
      </div>
      {inApp && App && <AppExtras guide={guide} change={change} />}
      {!inApp && (
        <Guide guide={guide} change={change} onEnter={(notice) => void open(notice, guide)}>
          {guide.step === "close" && <FirstClose guide={guide} change={change} onOpen={() => void open(null, guide)} />}
        </Guide>
      )}
    </TipProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Prototype />);
