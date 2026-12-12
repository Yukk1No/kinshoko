import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ exec: vi.fn(), spawn: vi.fn(), remove: vi.fn() }));

vi.mock("node:child_process", async (original) => {
  const commands = await original();
  const overrides = {
    execFile: Object.assign(() => {}, { [(await import("node:util")).promisify.custom]: fake.exec }),
    spawn: fake.spawn,
  };
  return { ...commands, ...overrides, default: { ...commands.default, ...overrides } };
});
vi.mock("node:fs/promises", async (original) => {
  const fs = await original();
  const rm = (...args) => fake.remove(...args) ?? fs.rm(...args);
  return { ...fs, rm, default: { ...fs.default, rm } };
});

let dumpDom;
let openCdp;
let withCdp;
let sandbox;

beforeAll(async () => {
  // Even if a mock is missed, the executable can only be Node.
  vi.stubEnv("CHROME_PATH", process.execPath);
  const harness = await import("./layoutHarness.mjs");
  expect(harness.BROWSER).toBe(process.execPath);
  ({ dumpDom, openCdp, withCdp } = harness);
  vi.unstubAllEnvs();
});

beforeEach(() => {
  // Use an isolated parent, even when the harness fails, and ignore the machine's other temp directories.
  sandbox = mkdtempSync(join(process.env.HARNESS_TEST_TEMP || tmpdir(), "layout-test-"));
  for (const name of ["TMPDIR", "TMP", "TEMP"]) vi.stubEnv(name, sandbox);
  mkdirSync(join(sandbox, "kinshoko-cdp-neighbor"));
});

afterEach(() => {
  if (process.env.HARNESS_TEST_TEMP) {
    const owned = readdirSync(sandbox).filter((name) => name !== "kinshoko-cdp-neighbor");
    console.log(`owned profiles before fixture teardown: ${owned.length}`);
  }
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 5 });
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function fakeChild() {
  const child = new EventEmitter();
  child.pid = "synthetic PID";
  child.exitCode = null;
  child.signalCode = null;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stop = (code, signal = null) => {
    child.exitCode = code;
    child.signalCode = signal;
    child.emit("exit", code, signal);
    child.stdout.end();
    child.stderr.end();
    child.emit("close", code, signal);
  };
  child.kill = vi.fn(() => {
    queueMicrotask(() => child.stop(null, "SIGTERM"));
    return true;
  });
  fake.spawn.mockImplementation(() => child);
  return child;
}

function fakeCdp(child, { graceful = true } = {}) {
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    json: async () => [{ webSocketDebuggerUrl: "ws://127.0.0.1:12345/devtools/page/fake" }],
  }));
  vi.stubGlobal(
    "WebSocket",
    class extends EventTarget {
      static OPEN = 1;
      readyState = 0;
      constructor() {
        super();
        queueMicrotask(() => {
          this.readyState = WebSocket.OPEN;
          this.dispatchEvent(new Event("open"));
        });
      }
      send(request) {
        const { id, method } = JSON.parse(request);
        if (method === "Browser.close") {
          if (graceful) queueMicrotask(() => child.stop(0));
        } else if (method !== "Runtime.hang") {
          queueMicrotask(() =>
            this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ id, result: { ok: true } }) })),
          );
        }
      }
      close() {
        this.readyState = 3;
        this.dispatchEvent(new Event("close"));
      }
    },
  );
  queueMicrotask(() => child.stderr.write("DevTools listening on ws://127.0.0.1:12345/devtools/browser/fake\n"));
}

async function bounded(run, ms = 3000) {
  let timer;
  try {
    return await Promise.race([
      run,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("test watchdog expired")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function onlyNeighborRemains() {
  expect(readdirSync(sandbox)).toEqual(["kinshoko-cdp-neighbor"]);
}

it("removes browser scratch directories created through the child temp environment", async () => {
  fake.exec.mockImplementation(async (_browser, _args, { env = process.env }) => {
    for (const name of ["TEMP", "TMP", "TMPDIR"]) mkdtempSync(join(env[name], "chrome-url-fetcher-"));
    return { stdout: "<p>synthetic</p>" };
  });
  await expect(dumpDom("<p>synthetic</p>")).resolves.toBe("<p>synthetic</p>");
  onlyNeighborRemains();
});

it("surfaces a profile removal failure together with the dump-dom failure", async () => {
  const launchError = new Error("fake browser failed to render");
  fake.exec.mockRejectedValue(launchError);
  fake.remove.mockImplementation(async (dir) => {
    expect(basename(dir)).toMatch(/^kinshoko-cdp-(?!neighbor$)/);
    throw Object.assign(new Error("simulated sharing violation"), { code: "EBUSY" });
  });
  await expect(dumpDom("<p>synthetic</p>")).rejects.toMatchObject({
    cause: launchError,
    message: expect.stringMatching(
      /fake browser failed to render[\s\S]*kinshoko-cdp-[\s\S]*simulated sharing violation/,
    ),
  });
});

it("reports an unremoved profile even after a successful dump", async () => {
  fake.exec.mockResolvedValue({ stdout: "<p>synthetic</p>" });
  fake.remove.mockRejectedValue(new Error("simulated sharing violation"));
  await expect(dumpDom("<p>synthetic</p>")).rejects.toThrow(/Could not remove.*kinshoko-cdp-.*sharing violation/);
});

it("preserves a spawn failure and still removes its profile directory", async () => {
  const spawnError = Object.assign(new Error("fake executable unavailable"), { code: "ENOENT" });
  const child = fakeChild();
  delete child.pid;
  queueMicrotask(() => child.emit("error", spawnError));
  await expect(openCdp()).rejects.toBe(spawnError);
  expect(child.kill).not.toHaveBeenCalled();
  onlyNeighborRemains();
});

it("cleans an isolated profile when CDP never becomes ready", async () => {
  const child = fakeChild();
  const launch = openCdp({ timeout: 30 });
  try {
    await expect(bounded(launch, 1000)).rejects.toThrow(/timed out/i);
    expect(child.signalCode).toBe("SIGTERM");
    onlyNeighborRemains();
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.stop(1);
    await launch.catch(() => {});
  }
});

it("cleans up after a connected CDP command stops replying", async () => {
  const child = fakeChild();
  fakeCdp(child);
  await expect(withCdp((send) => send("Runtime.hang"), { timeout: 75 })).rejects.toThrow(/timed out/i);
  expect(child.exitCode).toBe(0);
  onlyNeighborRemains();
});

it.each([true, false])("cleans up even when Browser.close has no response (browser exits: %s)", async (graceful) => {
  const child = fakeChild();
  fakeCdp(child, { graceful });
  const { send, close } = await openCdp();
  await expect(send("Runtime.evaluate")).resolves.toEqual({ ok: true });
  await bounded(Promise.all([close(), close()]));
  expect(child.kill).toHaveBeenCalledTimes(graceful ? 0 : 1);
  onlyNeighborRemains();
});
