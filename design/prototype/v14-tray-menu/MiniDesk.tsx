import { ClipboardPaste } from "kubai-icons-react/line";
import { lockSVG } from "../../../src/shell/sealbook";
import type { Rect } from "./place";
import { artUrl, pinRect, tuck, type Monitor, type Peek, type TrayState } from "./model";

const LOCK = lockSVG(0, { ink: "var(--on-solid)", acc: "var(--seal-acc)", cut: "transparent" });

/** 剪贴板里的图钉在哪里：主显示器中间，不超过屏高的四成。落地时钉图也放在这里，见 README“落地办法”。 */
export function clipSpot(ratio: number, m: Monitor): Rect {
  const h = Math.min(m.rect.h * 0.4, (m.rect.w * 0.4) / ratio);
  const w = h * ratio;
  return { x: m.rect.x + (m.rect.w - w) / 2, y: m.rect.y + (m.rect.h - h) / 2, w, h };
}

/**
 * 小桌面：按真实位置缩小的桌面，画着此刻的钉图。指到菜单里的哪一项，就在这里先演一遍那一项会做什么。
 * 只是画，不接指针、不进读屏；名称由外面的按钮给。
 */
export function MiniDesk({ state, peek, width, height }: { state: TrayState; peek: Peek | null; width: number; height: number }) {
  const { monitors, bar, pins, tucked, clip, safe } = state;
  const left = Math.min(...monitors.map((m) => m.rect.x));
  const top = Math.min(...monitors.map((m) => m.rect.y));
  const wide = Math.max(...monitors.map((m) => m.rect.x + m.rect.w)) - left;
  const high = Math.max(...monitors.map((m) => m.rect.y + m.rect.h)) - top;
  // 一台显示器时铺满；几台时按真实排列缩小，四周留一圈。
  const pad = monitors.length > 1 ? 8 : 0;
  const fit = (monitors.length > 1 ? Math.min : Math.max)((width - pad * 2) / wide, (height - pad * 2) / high);
  const ox = (width - wide * fit) / 2 - left * fit;
  const oy = (height - high * fit) / 2 - top * fit;
  const at = (r: Rect): Rect => ({ x: ox + r.x * fit, y: oy + r.y * fit, w: r.w * fit, h: r.h * fit });

  const allTucked = pins.length > 0 && pins.every((p) => tucked.has(p.id));
  const main = monitors.find((m) => m.id === bar.monitor) ?? monitors[0];

  return (
    <div className="md" data-peek={peek ?? undefined} data-many={monitors.length > 1 || undefined} style={{ height }} aria-hidden="true">
      {monitors.map((m) => {
        const box = at(m.rect);
        const isMain = m === main;
        const here = (r: Rect) => ({ left: r.x - box.x, top: r.y - box.y, width: r.w, height: r.h });
        const dropped = clip && isMain ? at(clipSpot(clip.ratio, m)) : null;
        const icon = at(bar.icon);
        return (
          <div key={m.id} className="md-screen" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
            {isMain && (peek === "open" || peek === "news") && (
              <div className="md-window" data-news={peek === "news" || undefined}>
                <i />
                <b />
              </div>
            )}
            {pins
              .filter((p) => p.monitor === m.id)
              .map((p, index) => {
                const home = at(pinRect(p, m));
                const hidden = tucked.has(p.id);
                // 预演：指到“收起”时没收起的去边上；指到“显示”时全部回原位。
                const gone = peek === "tuck" ? !allTucked : hidden;
                const to = gone ? tuck(home, box, 3) : home;
                const sealed = safe && p.rated;
                return (
                  <div
                    key={p.id}
                    className="md-pin"
                    data-sealed={sealed || undefined}
                    style={{
                      ...here(home),
                      transform: `translate(${to.x - home.x}px, ${to.y - home.y}px)`,
                      transitionDelay: peek === "tuck" ? `${Math.min(index, 6) * 14}ms` : undefined,
                      backgroundImage: sealed ? undefined : `url(${artUrl(p.art)})`,
                    }}
                  >
                    {sealed && Math.min(home.w, home.h) > 12 && (
                      <svg viewBox="6 4 12 12" width="12" height="12" dangerouslySetInnerHTML={{ __html: LOCK }} />
                    )}
                  </div>
                );
              })}
            {dropped && (
              <div
                className="md-pin md-clip"
                data-blank={safe || undefined}
                style={{ ...here(dropped), backgroundImage: safe ? undefined : `url(${artUrl(clip!.art)})` }}
              >
                {safe && <ClipboardPaste size={16} strokeWidth={1.75} />}
              </div>
            )}
            {isMain && (
              <div className="md-frame">
                <i />
                <i />
                <i />
                <i />
              </div>
            )}
            {isMain && <div className="md-bar" data-side={bar.side} />}
            {isMain && (
              <div className="md-here" style={{ left: icon.x + icon.w / 2 - box.x, top: icon.y + icon.h / 2 - box.y }} />
            )}
          </div>
        );
      })}
    </div>
  );
}
