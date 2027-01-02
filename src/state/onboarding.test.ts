import { expect, it, vi } from "vitest";
import { fakeBackend, shellSettings } from "../test/backend";
import { createShellSettings } from "../shell/useShellSettings";
import { onboardingMirror, updateGuide, confirmGuideSetting } from "./onboarding";

it("loads lazily, accepts writes over late reads and never submits settings on skip or close", async () => {
  const hidden = { shouldOpen: false, dismissed: true, steps: [] };
  const visible = { ...hidden, shouldOpen: true, dismissed: false };
  const late = Promise.withResolvers<typeof hidden>();
  const backend = fakeBackend.typed({
    read_guide: () => late.promise,
    update_guide: ({ action }) => (action.kind === "close" ? hidden : visible),
  });
  expect(backend.calls()).toEqual([]);
  const snapshot = () => onboardingMirror.snapshot("guide").value;
  const stop = onboardingMirror.subscribe("guide", () => {});
  try {
    await vi.waitFor(() => expect(backend.calls("read_guide")).toHaveLength(1));
    await updateGuide({ kind: "skip", step: "add" });
    await updateGuide({ kind: "close" });
    late.resolve(visible);
    await vi.waitFor(() => expect(onboardingMirror.snapshot("guide").refreshing).toBe(false));
    expect(snapshot()).toEqual(hidden);
    await updateGuide({ kind: "reopen" });
    expect(snapshot()).toEqual(visible);
    backend.on("update_guide", () => {
      throw new Error("disk");
    });
    await expect(updateGuide({ kind: "close" })).rejects.toBeDefined();
    expect(snapshot()).toEqual(visible);
    expect(backend.calls().map((c) => c.command)).toEqual([
      "read_guide",
      "update_guide",
      "update_guide",
      "update_guide",
      "update_guide",
    ]);
  } finally {
    stop();
  }
});

it.each(["autostart", "closeToTray"] as const)("confirms %s through the shared settings queue", async (kind) => {
  const view = shellSettings({ [kind]: true });
  const backend = fakeBackend({ [`change_setting:${kind}`]: view });
  const settings = createShellSettings();
  expect(await confirmGuideSetting(settings, { kind, on: true }, "stay")).toBe(true);
  expect(settings.state().view).toEqual(view);
  expect(backend.calls(`change_setting:${kind}`)).toHaveLength(1);
});

it("keeps the last accepted settings on the same rejected change from either entry", async () => {
  const view = shellSettings();
  const backend = fakeBackend({
    shell_settings: view,
    "change_setting:autostart": () => {
      throw new Error("denied");
    },
  });
  const settings = createShellSettings();
  await settings.load();
  const intent = { kind: "autostart", on: true } as const;
  expect(await confirmGuideSetting(settings, intent, "stay")).toBe(false);
  expect(await settings.submit(intent)).toBe(false);
  expect(settings.state().view).toEqual(view);
  expect(backend.calls("change_setting:autostart").map((call) => call.args)).toEqual([{ on: true }, { on: true }]);
});

it("only confirms device choices while teaching close and reopen", async () => {
  const backend = fakeBackend({ "change_setting:autostart": shellSettings({ autostart: true }) });
  const settings = createShellSettings();
  for (const step of ["add", "find", "pin", "shot"] as const) {
    expect(await confirmGuideSetting(settings, { kind: "autostart", on: true }, step)).toBe(false);
  }
  expect(backend.calls()).toEqual([]);
});
