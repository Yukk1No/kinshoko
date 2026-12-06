// 钉图菜单窗口的页面入口（desktop-menu.html，#106）。
import { mount, startWindow } from "./bootstrap";
import { DesktopMenuView } from "../desktop/PinMenu";
import "./desktop.css";

startWindow();
mount(<DesktopMenuView />);
