// 任务栏、开始菜单和右下角的图标。托盘菜单的文字取自 src-tauri/src/ui_text.rs。
import { Brush, ChevronUp, Moon, RotateCcw, Sun, User, Volume2, Wifi, XSmall } from "kubai-icons-react/line";
import { useEffect, useState } from "react";
import { BrandMark } from "../../../../src/ui/BrandMark";
import { change, useWorld } from "../world/store";
import { openApp, quitApp, startCapture, tellPin } from "./desk";
import { setUi, ui as current, useUi } from "./ui";

export const AppIcon = ({ size }: { size: number }) => (
  <span className="d-icon" style={{ width: size, height: size, borderRadius: size * 0.24 }}>
    <BrandMark size={size * 1.06} />
  </span>
);

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <time>
      {now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
      <br />
      {now.toLocaleDateString("zh-CN")}
    </time>
  );
}

const goto = (query: string) => location.assign(`${location.pathname}?${query}`);

function StartMenu() {
  const world = useWorld();
  return (
    <div className="d-start d-pop" role="menu" aria-label="开始">
      <p>已固定</p>
      <div className="d-start-apps">
        <button type="button" role="menuitem" onClick={openApp}>
          <AppIcon size={36} />
          Kinshoko
        </button>
        <button type="button" role="menuitem" onClick={() => setUi({ paint: "open", front: "paint", start: false })}>
          <span className="d-icon is-paint">
            <Brush size={20} strokeWidth={1.75} trigger="none" />
          </span>
          绘画软件
        </button>
      </div>
      <p>只在原型里有</p>
      <div className="d-start-proto">
        <button type="button" role="menuitem" onClick={() => goto("fresh")}>
          <RotateCcw size={15} strokeWidth={1.75} trigger="none" />
          从头开始，像第一次打开
        </button>
        <button type="button" role="menuitem" onClick={() => goto("at=upgraded")}>
          <User size={15} strokeWidth={1.75} trigger="none" />
          换成升级上来的老用户
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => change((draft) => void (draft.theme = draft.theme === "dark" ? "light" : "dark"))}
        >
          {world.theme === "dark" ? <Sun size={15} strokeWidth={1.75} trigger="none" /> : <Moon size={15} strokeWidth={1.75} trigger="none" />}
          {world.theme === "dark" ? "换成日间" : "换成夜间"}
        </button>
      </div>
    </div>
  );
}

function TrayMenu() {
  const act = (run: () => void) => () => {
    setUi({ trayMenu: false, tray: false });
    run();
  };
  return (
    <div className="d-traymenu d-pop" role="menu" aria-label="Kinshoko">
      <button type="button" role="menuitem" onClick={act(openApp)}>
        <b>打开 Kinshoko</b>
      </button>
      <hr />
      <button type="button" role="menuitem" onClick={act(() => setTimeout(startCapture, 120))}>
        截图 <kbd>F1</kbd>
      </button>
      <button type="button" role="menuitem" onClick={act(() => current.focusPin && tellPin(current.focusPin, "剪贴板里没有图片"))}>
        钉住剪贴板 <kbd>F3</kbd>
      </button>
      <button type="button" role="menuitem" onClick={act(() => change((draft) => void (draft.pinsHidden = !draft.pinsHidden)))}>
        收起 / 显示钉图 <kbd>F4</kbd>
      </button>
      <hr />
      <button type="button" role="menuitem" onClick={act(quitApp)}>
        退出
      </button>
    </div>
  );
}

/**
 * 关窗以后右下角的小卡：说明它去了哪里，也能直接打开。正式程序里是 Kinshoko 自己的小窗口，不是系统通知。
 * 教程做到一半、主窗口不在眼前时，它一直在；关掉它，还剩一枚小按钮，不会断了线索。
 */
function Toast() {
  const ui = useUi();
  const world = useWorld();
  const [away, setAway] = useState(false);
  const learning = world.guide.status === "on" && !world.guide.finale;
  const hidden = world.window !== "open" || (ui.front === "paint" && ui.paint === "open");
  const lost = learning && hidden && world.running && !ui.capture;
  useEffect(() => {
    if (!lost) return setAway(false);
    const timer = setTimeout(() => setAway(true), 900);
    return () => clearTimeout(timer);
  }, [lost]);
  useEffect(() => {
    if (!ui.toast || learning) return;
    const timer = setTimeout(() => setUi({ toast: null }), 12_000);
    return () => clearTimeout(timer);
  }, [ui.toast, learning]);
  const closed = world.window === "closed";
  if (ui.toast !== "quit" && lost && (away || ui.toast)) {
    if (ui.toast === "small")
      return (
        <button type="button" className="d-toast-pill d-pop" onClick={openApp}>
          <AppIcon size={22} />
          接着做教程
        </button>
      );
  } else if (ui.toast !== "stay" && ui.toast !== "quit") return null;
  const quit = ui.toast === "quit";
  return (
    <div className="d-toast d-pop" role="status">
      <AppIcon size={32} />
      <div>
        <b>{quit ? "Kinshoko 已退出" : closed ? "Kinshoko 在右下角" : "教程在 Kinshoko 窗口里"}</b>
        <p>
          {quit ? (
            "钉图也一起收起了，下次打开还在"
          ) : closed ? (
            <>
              点任务栏的
              <i className="d-glyph">
                <ChevronUp size={13} strokeWidth={2} trigger="none" />
              </i>
              ，再点
              <i className="d-glyph">
                <AppIcon size={16} />
              </i>
              ，就能打开窗口
            </>
          ) : (
            "窗口被挡住了，没有关掉"
          )}
        </p>
        {!quit && (
          <button type="button" className="d-toast-open" onClick={openApp}>
            {learning ? "打开窗口，接着做" : "打开窗口"}
          </button>
        )}
      </div>
      <button type="button" aria-label="关闭提示" onClick={() => setUi({ toast: learning && !quit ? "small" : null })}>
        <XSmall size={15} strokeWidth={1.75} trigger="none" />
      </button>
    </div>
  );
}

export function Taskbar() {
  const world = useWorld();
  const ui = useUi();
  const open = world.window !== "closed";
  return (
    <>
      <div className="d-taskbar">
        <div className="d-tasks">
          <button
            type="button"
            className="d-startbtn"
            aria-label="开始"
            aria-expanded={ui.start}
            onClick={() => setUi({ start: !ui.start, tray: false, trayMenu: false })}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M1 1h8.4v8.4H1zM10.6 1H19v8.4h-8.4zM1 10.6h8.4V19H1zM10.6 10.6H19V19h-8.4z" fill="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="绘画软件"
            data-open=""
            data-on={(ui.front === "paint" && ui.paint === "open") || undefined}
            onClick={() => setUi(ui.front === "paint" && ui.paint === "open" ? { paint: "minimized", front: "app" } : { paint: "open", front: "paint" })}
          >
            <span className="d-icon is-paint">
              <Brush size={15} strokeWidth={1.75} trigger="none" />
            </span>
          </button>
          {open && (
            <button
              type="button"
              aria-label="Kinshoko 窗口"
              data-open=""
              data-on={(ui.front === "app" && world.window === "open") || undefined}
              onClick={() => {
                if (ui.front === "app" && world.window === "open") {
                  change((draft) => void (draft.window = "minimized"));
                  setUi({ front: "paint" });
                } else openApp();
              }}
            >
              <AppIcon size={24} />
            </button>
          )}
        </div>
        <div className="d-tray">
          <button
            type="button"
            className="d-traybtn"
            aria-label="显示隐藏的图标"
            aria-expanded={ui.tray}
            onClick={() => setUi({ tray: !ui.tray, trayMenu: false, start: false })}
          >
            <ChevronUp size={15} strokeWidth={1.75} trigger="none" />
          </button>
          <span aria-hidden="true">
            <Wifi size={15} strokeWidth={1.75} trigger="none" />
            <Volume2 size={15} strokeWidth={1.75} trigger="none" />
          </span>
          <Clock />
        </div>
      </div>
      {ui.start && <StartMenu />}
      {ui.tray && (
        <div className="d-flyout d-pop" aria-label="隐藏的图标">
          {world.running ? (
            <button
              type="button"
              className="d-trayicon"
              aria-label="Kinshoko"
              title="Kinshoko"
              onClick={openApp}
              onContextMenu={(event) => {
                event.preventDefault();
                setUi({ trayMenu: true });
              }}
            >
              <AppIcon size={20} />
            </button>
          ) : (
            <p>没有隐藏的图标</p>
          )}
        </div>
      )}
      {ui.trayMenu && <TrayMenu />}
      <Toast />
    </>
  );
}
