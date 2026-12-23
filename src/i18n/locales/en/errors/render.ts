import type zh from "../../zh-CN/errors/render";
import type { Translation } from "../../../translation";

const render: Translation<typeof zh> = {
  renderWindowTitle: "This window could not load",
  renderWindowHint: "Reload the window to recover. Your library is still intact.",
  renderPanelTitle: "This panel could not load",
  renderPanelHint: "Your library and search filters are still intact.",
  renderViewerTitle: "This viewer could not load",
  renderViewerHint: "Your library and search filters are still intact.",
  renderDialogTitle: "This dialog could not load",
  renderDialogHint: "Your library and search filters are still intact.",
  renderRetry: "Try again",
  renderClose: "Close",
  renderReload: "Reload window",
};

export default render;
