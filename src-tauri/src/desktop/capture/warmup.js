// StartupSplash marks this transition for both normal and reduced motion.
// A page closed before becoming interactive never schedules a window.
(() => {
  const observer = new PerformanceObserver((entries) => {
    if (!entries.getEntriesByName("startup-exit-start").length) return;
    observer.disconnect();
    const schedule = () => {
      setTimeout(() => {
        requestIdleCallback(() => {
          void window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "capture-warmup", payload: null });
        });
      }, 4000);
    };
    const splash = document.querySelector(".startup-splash");
    if (!splash) return schedule();
    // A minimized or busy main window can take longer than the normal exit animation.
    const removal = new MutationObserver(() => {
      if (splash.isConnected) return;
      removal.disconnect();
      schedule();
    });
    removal.observe(splash.parentNode, { childList: true });
  });
  observer.observe({ type: "mark", buffered: true });
})();
