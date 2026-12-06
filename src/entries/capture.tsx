// 截图框选窗口的页面入口（capture.html，#62）。
import { mount, startWindow } from "./bootstrap";
import { CaptureOverlay } from "../desktop/CaptureOverlay";
import "./desktop.css";

startWindow();
mount(<CaptureOverlay />);
