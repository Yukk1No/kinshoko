// 正式界面里要新增的两行设置。原型把它们挂进真实的设置页；正式实现时直接写进 src/settings/SettingsPanel.tsx。
import { GraduationCap, PanelBottomClose } from "kubai-icons-react/line";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { SettingsRow } from "../../../../src/ui/SettingsList";
import { Switch } from "../../../../src/ui/Switch";
import type { HostBridge } from "../world/bridge";

function useSpot(find: () => Element | null | undefined) {
  const [spot, setSpot] = useState<Element | null>(null);
  // biome-ignore lint: 查找函数每次渲染都是新的，只需挂一次观察
  useEffect(() => {
    const look = () => setSpot(find() ?? null);
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true });
    look();
    return () => watch.disconnect();
  }, []);
  return spot;
}
const listWith = (word: string) => () =>
  [...document.querySelectorAll(".k-set-page .k-set-row")].find((row) => row.textContent?.includes(word))?.parentElement;

/** planned.css 要用的记号，和窗口窄时先收起侧栏（见 REAL-APP.md）。 */
function usePlanned(download: boolean) {
  useEffect(() => {
    const look = () => {
      const button = document.querySelector(".k-tagging-activity");
      if (button && button.hasAttribute("data-plan-download") !== download) button.toggleAttribute("data-plan-download", download);
    };
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true });
    look();
    return () => watch.disconnect();
  }, [download]);
  useEffect(() => {
    let narrow: boolean | null = null;
    const fit = () => {
      const now = innerWidth < 820;
      if (now === narrow) return;
      const button = document.querySelector<HTMLElement>(`[aria-label='${now ? "收起侧栏" : "展开侧栏"}']`);
      // 界面还没画出来就等下一次；已经是想要的样子，按钮也不在。
      if (!document.querySelector(".rail-foot")) return;
      const first = narrow === null;
      narrow = now;
      if (now || !first) button?.click();
    };
    const timer = setInterval(fit, 200);
    return () => clearInterval(timer);
  }, []);
}

export function Extras({ host }: { host: HostBridge }) {
  const world = useSyncExternalStore(host.world.subscribe, host.world.now);
  const startup = useSpot(listWith("开机启动"));
  // 两项都说的是“程序什么时候在”，挨着放。
  useLayoutEffect(() => {
    const rows = startup ? [...startup.children] : [];
    const at = rows.findIndex((row) => row.textContent?.includes("开机启动"));
    const mine = rows.find((row) => row.textContent?.includes("关闭后留在右下角"));
    if (mine && at >= 0) rows[at].after(mine);
    // 教程那一行放在最上面：窗口缩到最小时，打开设置也一眼看得到。
    const guide = rows.find((row) => row.textContent?.includes("新手教程"));
    if (guide) startup?.prepend(guide);
  }, [startup]);
  usePlanned(world.tagging.state === "needsDownload");
  return (
    <>
      {startup &&
        createPortal(
          <SettingsRow
            icon={<PanelBottomClose size={16} strokeWidth={1.75} trigger="none" />}
            title="关闭后留在右下角"
            hint="关掉窗口，截图和钉图照常能用"
          >
            <Switch
              checked={world.stay}
              label="关闭后留在右下角"
              onCheckedChange={(stay) => host.world.change((draft) => void (draft.stay = stay))}
            />
          </SettingsRow>,
          startup,
        )}
      {startup &&
        createPortal(
          <SettingsRow
            icon={<GraduationCap size={16} strokeWidth={1.75} trigger="none" />}
            title="新手教程"
            hint="收图、找图、钉图、截图，随时能再做一遍"
          >
            <button type="button" className="k-btn is-sm" onClick={() => host.reopenGuide()}>
              <span className="k-label">打开教程</span>
            </button>
          </SettingsRow>,
          startup,
        )}
    </>
  );
}
