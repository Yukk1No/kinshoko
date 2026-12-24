// 钉图菜单窗口的页面入口（desktop-menu.html，#106）。
import { mount, startWindow } from "./bootstrap";
import { DesktopMenuWindow } from "../desktop/DesktopMenuWindow";
import "./desktop.css";

startWindow();
mount(<DesktopMenuWindow />, () => null);
