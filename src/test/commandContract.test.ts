import { expect, it, onTestFinished, vi } from "vitest";
import { commands } from "../bindings/commands";
import { errorFamily, errorRetryable, commandFailure } from "../ipc/commandError";
import * as transport from "../ipc/invoke";
import { fakeBackend, shellSettings } from "./backend";

it("dispatches app and plugin clients through the same typed fixture", async () => {
  const backend = fakeBackend.typed({
    safe_mode: true,
    change_setting: ({ change }) => shellSettings({ forceSrgb: change.kind === "forceSrgb" && change.on }),
  });
  backend.on("set_safe_mode", ({ on }) => !on);
  expect(await commands.library.safeMode()).toBe(true);
  expect(await commands.library.setSafeMode({ on: true })).toBe(false);
  expect(await commands.app.changeSetting({ change: { kind: "forceSrgb", on: true } })).toMatchObject({
    forceSrgb: true,
  });
  expect(backend.calls("set_safe_mode")).toEqual([{ command: "set_safe_mode", args: { on: true } }]);
  if (false) {
    // @ts-expect-error the Rust command name must exist
    backend.on("set_safe_mod", true);
    // @ts-expect-error the Rust reply is boolean
    backend.on("safe_mode", 1);
    // @ts-expect-error the argument name follows Tauri's camelCase wire convention
    commands.workspace.workspaceStatus({ safe_mode: true });
    // @ts-expect-error a zero-argument command cannot carry unrelated fields
    commands.library.safeMode({ extra: true });
  }
});

it("sends binary IPC with its plugin prefix and original request headers", async () => {
  const send = vi.spyOn(transport, "invoke").mockResolvedValue("staged");
  onTestFinished(() => send.mockRestore());
  const bytes = new Uint8Array([9, 8, 7]);
  const options = { headers: { "x-file-name": "frame.png" } };
  expect(await commands.desktop.stageDroppedImage(bytes, options)).toBe("staged");
  expect(send).toHaveBeenCalledWith("plugin:desktop|stage_dropped_image", bytes, options);
});

it("classifies stored leaves and wrapped source errors without changing their codes", () => {
  expect(errorFamily({ code: "cursorExpired" })).toBe("Stale");
  const expired = commandFailure({ code: "subscriptionSource", reason: { code: "loginExpired" } });
  expect(errorFamily(expired)).toBe("AuthRequired");
  expect(errorRetryable({ code: "subscriptionSource", reason: { code: "rateLimited" } })).toBe(true);
  expect(errorFamily({ code: "futureCode" })).toBeUndefined();
  expect(errorFamily({ code: "constructor" })).toBeUndefined();
});
