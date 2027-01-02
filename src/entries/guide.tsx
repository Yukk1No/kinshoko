// 桌面小提示的页面入口（guide.html，docs/adr/0029-guide-window.md）：图库关着时说怎么再打开。
import { mount, startWindow } from "./bootstrap";
import { GuideHint } from "../guide/GuideHint";
import "./guide.css";

startWindow();
// 提示坏了就让它空着：关掉图库之前教程已经说过怎么打开。
mount(<GuideHint />, () => null);
