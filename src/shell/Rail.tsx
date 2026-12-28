import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
} from "react";
import { PaneOpenContext } from "./paneFit";
import { useTranslation } from "react-i18next";
// Ported from bd8aea44:prototype/reference-browser/src/components/Rail.tsx: icon shapes, logo path,
// indicator and dark number badges. The badge counts are the app's real ones. 参考组不用 Layers：
// 三层叠片在绘画软件里是“图层”，换成拼贴板（LayoutDashboard）；截图用取景框，时钟只说得出“历史”；订阅用收件盘，pixiv 订阅不是 RSS。Kubai 图标用库自带的悬停动作，自画图标的动作见 shell.css 的 `.rail-ic-*`。
import { LayoutDashboard, Settings } from "kubai-icons-react/line";
import { RailImagesIcon, RailInboxIcon, RailViewfinderIcon } from "./RailIcons";
import { SealBook } from "./SealBookToggle";
import { BrandMark } from "../ui/BrandMark";
import { ScrollArea } from "../ui/ScrollArea";
import { Tip } from "../ui/Tip";
import { useCaptureHistory, useReferenceGroups } from "../desktop/desktopMirrors";

export type Section = "browse" | "groups" | "captures" | "subscriptions";
type Props = {
  section: Section;
  safeMode: boolean;
  onSection: (s: Section) => void;
  onSafeMode: () => void;
  onSettings: () => void;
  /** 订阅入口（#368）：订阅功能开着时给出新图数量，否则不显示入口。 */
  subscriptions?: { newCount: number } | null;
};

type RailItemIcon = ComponentType<ComponentProps<typeof RailImagesIcon> & { trigger?: "parent" }>;

const ITEMS: { id: Section; icon: RailItemIcon; key: string }[] = [
  { id: "browse", icon: RailImagesIcon, key: "Ctrl+1" },
  { id: "groups", icon: LayoutDashboard, key: "Ctrl+2" },
  { id: "captures", icon: RailViewfinderIcon, key: "Ctrl+3" },
  { id: "subscriptions", icon: RailInboxIcon, key: "Ctrl+4" },
];

/** 角标的数字：超过 99 写“99+”。 */
const badgeText = (n: number) => (n > 99 ? "99+" : String(n));

const count = (list: readonly unknown[]) => (list.length > 0 ? list.length : undefined);

/** 参考组与截图历史的数量（原型的深色数字角标）；图片与文件夹没有角标。 */
function useBadges(): Partial<Record<Section, number>> {
  // 角标是次要信息：首帧之后再订阅，避免镜像在根组件挂载期间同步发布加载态，迫使整个 App 先重渲染。
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const groups = useReferenceGroups(mounted).value;
  const captures = useCaptureHistory(mounted).value;
  return {
    groups: groups ? count(groups) : undefined,
    captures: captures ? count(captures) : undefined,
  };
}

/** The icon rail the brief asked for: names on hover and focus, the selection always visible,
 * an indicator that follows the selection (Axolotl's feedback, not its code). */
export function Rail(p: Props) {
  const paneOpen = useContext(PaneOpenContext);
  const { t } = useTranslation("shell");
  const nav = useRef<HTMLDivElement>(null);
  const badges: Partial<Record<Section, number>> = {
    ...useBadges(),
    subscriptions: p.subscriptions?.newCount || undefined,
  };
  const items = ITEMS.filter((item) => item.id !== "subscriptions" || p.subscriptions);
  const [indicator, setIndicator] = useState<{ top: number; height: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies(items.length): 多出或少了订阅一项时各项位置会变，重新量
  useLayoutEffect(() => {
    const viewport = nav.current;
    const el = viewport?.querySelector<HTMLElement>(`[data-section="${p.section}"]`);
    if (!viewport || !el) return;
    // 缩放切换按钮尺寸时同步指示条；快捷键切页也要露出选中项。
    const measure = () => {
      setIndicator({ top: el.offsetTop + 8, height: el.offsetHeight - 16 });
      if (viewport.scrollHeight > viewport.clientHeight) el.scrollIntoView({ block: "nearest" });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [p.section, items.length]);
  return (
    <nav className="rail" aria-label={t("nav.label")}>
      <div className="brand" data-tauri-drag-region="deep">
        <BrandMark size={28} />
      </div>
      <ScrollArea className="rail-nav">
        <div className="rail-items" ref={nav}>
          {indicator && (
            <span
              className="rail-indicator"
              style={{ transform: `translateY(${indicator.top}px)`, height: indicator.height }}
              aria-hidden="true"
            />
          )}
          {items.map(({ id, icon: Icon, key }) => {
            const label = t(`nav.${id}`);
            return (
              <Tip key={id} side="right" label={label} keys={key}>
                <button
                  data-section={id}
                  type="button"
                  className={`rail-btn${p.section === id ? " is-active" : ""}`}
                  aria-current={p.section === id ? "page" : undefined}
                  aria-label={label}
                  aria-expanded={p.section === id ? paneOpen : undefined}
                  data-kubai-trigger
                  onClick={() => p.onSection(id)}
                >
                  <Icon size={20} strokeWidth={1.75} trigger="parent" className={`rail-ic rail-ic-${id}`} />
                  {!!badges[id] && <span className="k-badge">{badgeText(badges[id])}</span>}
                </button>
              </Tip>
            );
          })}
        </div>
      </ScrollArea>
      <div className="rail-drag" data-tauri-drag-region aria-hidden="true" />
      <div className="rail-foot">
        <SealBook on={p.safeMode} onToggle={p.onSafeMode} />
        <Tip side="right" label={t("nav.settingsTip")}>
          <button
            type="button"
            className="rail-btn"
            aria-label={t("nav.settings")}
            data-kubai-trigger
            onClick={p.onSettings}
          >
            <Settings size={20} strokeWidth={1.75} trigger="parent" className="rail-ic rail-ic-settings" />
          </button>
        </Tip>
      </div>
    </nav>
  );
}
