(() => {
  if (location.origin !== "__KINSHOKO_APP_ORIGIN__") return;
  const preventFileNavigation = (event) => {
    const types = event.dataTransfer?.types;
    if (!types) return;
    const list = Array.from(types);
    if (list.some((type) => type.startsWith("application/x-kinshoko-"))) return;
    if (list.includes("Files") || list.includes("text/uri-list") || list.includes("text/html")) {
      event.preventDefault();
    }
  };
  window.addEventListener("dragover", preventFileNavigation, true);
  window.addEventListener("drop", preventFileNavigation, true);
  const invokeKey = "__KINSHOKO_INVOKE_KEY__";
  window.__KINSHOKO_FILE_DROP__ = (files) => {
    const ipc = window.__TAURI_INTERNALS__;
    const callback = ipc.transformCallback(() => {}, true);
    try {
      window.chrome.webview.postMessageWithAdditionalObjects(
        JSON.stringify({
          cmd: "file_drop_ack",
          callback,
          error: callback,
          payload: { kind: "kinshoko-file-drop", version: 1 },
          __TAURI_INVOKE_KEY__: invokeKey,
        }),
        files,
      );
    } catch (error) {
      ipc.unregisterCallback(callback);
      throw error;
    }
  };
})();
