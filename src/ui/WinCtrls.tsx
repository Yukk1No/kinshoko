import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { glyphGrid, glyphPath, snapGlyph, type GlyphKind } from "./winGlyphs";
import { Tip } from "./Tip";
import { logFailure } from "../runLog";

/** The window this page runs in; null outside Tauri (tests without a mocked window, plain browser). */
function currentWindow() {
  try {
    return getCurrentWindow();
  } catch {
    return null;
  }
}

function Glyph({ kind, dpr }: { kind: GlyphKind; dpr: number }) {
  const grid = glyphGrid(dpr),
    css = grid.size / dpr;
  return (
    <svg
      width={css}
      height={css}
      viewBox={`0 0 ${grid.size} ${grid.size}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={grid.stroke}
      aria-hidden="true"
      style={{ left: `calc(50% - ${css / 2}px)`, top: `calc(50% - ${css / 2}px)` }}
    >
      <path d={glyphPath(kind, grid)} />
    </svg>
  );
}

/** Keeps each glyph in `group` on whole device pixels as the controls move (window resize, scale change, panel transitions). */
function useSnappedGlyphs(group: RefObject<HTMLDivElement | null>, maximized: boolean) {
  const [dpr, setDpr] = useState(() => window.devicePixelRatio);
  // biome-ignore lint/correctness/useExhaustiveDependencies(maximized): 最大化或还原后按钮挪了位置，重新对齐
  useLayoutEffect(() => {
    const controls = group.current!;
    const snap = () => {
      const now = window.devicePixelRatio;
      if (now !== dpr) {
        setDpr(now);
        return;
      }
      const size = glyphGrid(dpr).size;
      const buttons = controls.querySelectorAll<HTMLElement>(".k-win-btn");
      const boxes = Array.from(buttons, (button) => button.getBoundingClientRect());
      // 整块界面还藏着时（没有图库的开场）量不到位置，等它露出来再对齐。
      if (!boxes.some((box) => box.width)) return;
      const positions = boxes.map((box) => snapGlyph(box, size, dpr));
      for (const [i, at] of positions.entries()) {
        const svg = buttons[i].querySelector("svg")!;
        svg.style.left = `${at.left}px`;
        svg.style.top = `${at.top}px`;
      }
    };
    snap();
    // A scale change (another monitor, display settings) need not resize the viewport, so watch the resolution too.
    const scale = window.matchMedia(`(resolution: ${dpr}dppx)`);
    scale.addEventListener("change", snap);
    window.addEventListener("resize", snap);
    const revealed = new ResizeObserver(snap);
    revealed.observe(controls);
    const host = controls.closest<HTMLElement>(".inspector, .topbar-tools, .app-main") ?? controls.parentElement;
    const moved = (event: TransitionEvent) => {
      if (event.target === host && (event.propertyName === "translate" || event.propertyName === "transform")) snap();
    };
    host?.addEventListener("transitionend", moved);
    return () => {
      scale.removeEventListener("change", snap);
      window.removeEventListener("resize", snap);
      revealed.disconnect();
      host?.removeEventListener("transitionend", moved);
    };
  }, [group, dpr, maximized]);
  return dpr;
}

/**
 * Window controls for the frameless main window (design/ui-system/window-frame-and-sidebar.md, 窗口框架).
 * They sit at the end of whichever header row is right-most; that row is the window's safe area.
 * Maximized or not, they keep the same size, inset and corners; only the middle glyph changes to restore.
 * Closing keeps today's semantics: only this window closes, Kinshoko stays in the tray (ADR 0004).
 */
export function WinCtrls({ divider = true }: { divider?: boolean }) {
  const { t } = useTranslation("shell");
  const [maximized, setMaximized] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const dpr = useSnappedGlyphs(group, maximized);
  useEffect(() => {
    let alive = true;
    const win = currentWindow();
    if (!win) return;
    const read = () =>
      void win.isMaximized().then(
        (value) => {
          if (alive) setMaximized(value);
        },
        () => {},
      );
    read();
    const stop = win.onResized(read).catch(() => () => {});
    return () => {
      alive = false;
      void stop.then((unlisten) => unlisten());
    };
  }, []);
  const run = (action: (win: NonNullable<ReturnType<typeof currentWindow>>) => Promise<void>) => () => {
    const win = currentWindow();
    // 最小化、最大化、关闭没有合适的地方提示；记一条供排查。
    if (win) void action(win).catch((e) => logFailure("window control", e));
  };
  return (
    <div ref={group} className="k-win-ctrls">
      {divider && <span className="k-win-div" aria-hidden="true" />}
      <Tip label={t("window.minimize")}>
        <button
          type="button"
          className="k-win-btn"
          aria-label={t("window.minimize")}
          onClick={run((win) => win.minimize())}
        >
          <Glyph kind="minimize" dpr={dpr} />
        </button>
      </Tip>
      <Tip label={maximized ? t("window.restore") : t("window.maximize")}>
        <button
          type="button"
          className="k-win-btn"
          aria-label={maximized ? t("window.restore") : t("window.maximize")}
          onClick={run((win) => win.toggleMaximize())}
        >
          <Glyph kind={maximized ? "restore" : "maximize"} dpr={dpr} />
        </button>
      </Tip>
      <Tip label={t("window.close")} align="end">
        <button
          type="button"
          className="k-win-btn is-close"
          aria-label={t("window.close")}
          onClick={run((win) => win.close())}
        >
          <Glyph kind="close" dpr={dpr} />
        </button>
      </Tip>
    </div>
  );
}
