// 经 CDP 读最大化 Edge 页面的 document.visibilityState，并数 1 秒内 requestAnimationFrame 回调次数。
// 用法：node edge-frames.mjs <调试端口> [标签]
// Edge 要先以独立配置目录启动：msedge --user-data-dir=<临时目录> --remote-debugging-port=<端口> --start-maximized

const port = process.argv[2] ?? "9333";
const label = process.argv[3] ?? "";

const response = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(10000) });
if (!response.ok) throw new Error(`CDP page list returned HTTP ${response.status}`);
const pages = await response.json();
// 只认测试页（Edge 可能另有内部页面，类型也是 page）。
const page = pages.find((p) => p.type === "page" && p.url.startsWith("data:"));
if (!page) throw new Error("没有页面");

const expression = `new Promise((resolve) => {
  let frames = 0;
  const start = performance.now();
  const tick = () => {
    frames++;
    if (performance.now() - start < 1000) requestAnimationFrame(tick);
    else resolve({ visibility: document.visibilityState, frames, hidden: document.hidden });
  };
  // 页面已隐藏时 rAF 不回调；2 秒后按 0 帧返回。
  setTimeout(() => resolve({ visibility: document.visibilityState, frames, hidden: document.hidden }), 2000);
  requestAnimationFrame(tick);
})`;
const ws = new WebSocket(page.webSocketDebuggerUrl);
let timer;
try {
  const v = await new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("CDP measurement timed out")), 10000);
    ws.onerror = () => reject(new Error("CDP connection failed"));
    ws.onclose = () => reject(new Error("CDP connection closed"));
    ws.onopen = () => {
      ws.send(JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: { expression, awaitPromise: true, returnByValue: true },
      }));
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.id !== 1) return;
        if (msg.error) throw new Error(msg.error.message);
        const value = msg.result?.result?.value;
        if (msg.result?.exceptionDetails || typeof value?.visibility !== "string" ||
            !Number.isSafeInteger(value.frames) || value.frames < 0) {
          throw new Error("Invalid CDP frame measurement");
        }
        resolve(value);
      } catch (error) {
        reject(error);
      }
    };
  });
  console.log(`${label}\tvisibilityState=${v.visibility}\trAF/1s=${v.frames}`);
} finally {
  clearTimeout(timer);
  ws.close();
}
