/** 渲染错误边界的恢复界面文案（#error-boundary）；同时作为文案分块加载失败时的内置后备。 */
export default {
  renderWindowTitle: "界面未能显示",
  renderWindowHint: "重新载入窗口即可恢复，图库内容不受影响。",
  renderPanelTitle: "这一区域未能显示",
  renderPanelHint: "图库和筛选状态仍然保留。",
  renderViewerTitle: "查看器未能显示",
  renderViewerHint: "图库和筛选状态仍然保留。",
  renderDialogTitle: "这个窗口未能显示",
  renderDialogHint: "图库和筛选状态仍然保留。",
  renderRetry: "重试",
  renderClose: "关闭",
  renderReload: "重新载入",
} as const;
