import assert from "node:assert/strict";
import test from "node:test";

for (const [name, reply] of [
  ["protocol error", { error: { message: "evaluation failed" } }],
  ["missing measurement", { result: {} }],
  ["disconnect", null],
  ["hidden page", { result: { result: { value: { visibility: "hidden", frames: 0 } } } }],
]) {
  test(name, async (t) => {
    t.mock.method(globalThis, "fetch", async () => ({
      ok: true,
      json: async () => [{ type: "page", url: "data:," }],
    }));
    const close = t.mock.fn();
    const original = globalThis.WebSocket;
    t.after(() => {
      globalThis.WebSocket = original;
    });
    globalThis.WebSocket = class {
      close = close;
      constructor() {
        queueMicrotask(() => this.onopen());
      }
      send() {
        queueMicrotask(() => {
          if (!reply) this.onclose?.();
          else this.onmessage({ data: JSON.stringify({ id: 1, ...reply }) });
        });
      }
    };
    const load = () => import(`./edge-frames.mjs?case=${encodeURIComponent(name)}`);
    if (name === "hidden page") {
      const log = t.mock.method(console, "log", () => {});
      await load();
      assert.match(log.mock.calls[0].arguments[0], /visibilityState=hidden\trAF\/1s=0$/);
    } else {
      await assert.rejects(load(), /evaluation failed|measurement|closed/);
    }
    assert.equal(close.mock.callCount(), 1);
  });
}
