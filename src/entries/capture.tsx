// 截图框选窗口的页面入口（capture.html，#62）。
import { mount, startWindow } from "./bootstrap";
import { CaptureRecovery } from "../desktop/CaptureRecovery";
import { CaptureOverlay } from "../desktop/CaptureOverlay";
import "./desktop.css";

startWindow();
mount(<CaptureOverlay />, ({ retry }) => <CaptureRecovery retry={retry} />);
