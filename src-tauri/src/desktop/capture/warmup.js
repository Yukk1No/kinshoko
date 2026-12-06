// StartupSplash marks this transition for both normal and reduced motion.
// A page closed before becoming interactive never schedules a window.
(() => {
  const observer = new PerformanceObserver((entries) => {
    if (!entries.getEntriesByName("startup-exit-start").length) return;
    observer.disconnect();
    setTimeout(() => {
      requestIdleCallback(() => {
        void window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "capture-warmup", payload: null });
      });
    }, 4000);
  });
  observer.observe({ type: "mark", buffered: true });
})();
