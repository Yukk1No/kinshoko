// The rail entry mounts after subscription status arrives. Reuse its normal
// navigation, but never toggle the pane when already on this page.
(() => {
  const open = () => {
    const entry = document.querySelector('button[data-section="subscriptions"]');
    if (!entry) return false;
    if (entry.getAttribute("aria-current") !== "page") entry.click();
    return true;
  };
  if (open()) return;
  const observer = new MutationObserver(() => {
    if (open()) observer.disconnect();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  // Subscriptions may have been switched off while the window was opening.
  setTimeout(() => observer.disconnect(), 10000);
})();
