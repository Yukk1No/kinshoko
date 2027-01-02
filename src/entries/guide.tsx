// 教程条窗口的页面入口（guide.html，docs/adr/0029-guide-window.md）。
import { mount, startWindow } from "./bootstrap";
import { GuideStrip } from "../guide/GuideStrip";
import "./guide.css";

startWindow();
// 教程条坏了就让它空着：主窗口照常能用，教程在设置里能重开。
mount(<GuideStrip />, () => null);
