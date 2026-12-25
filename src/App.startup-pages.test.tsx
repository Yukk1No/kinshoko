import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend, library } from "./App.fixtures";
import { status } from "./subscriptions/subscriptions.fixtures";

const loaded = vi.hoisted(() => [] as string[]);
vi.mock("./settings/SettingsPanel", () => {
  loaded.push("settings");
  return { SettingsPanel: () => <p>Settings content</p> };
});
vi.mock("./pixiv/SubscriptionsMain", () => {
  loaded.push("subscriptions");
  return { SubscriptionsMain: () => <p>Subscriptions content</p> };
});

/** 空闲时才跑的回调：测试自己决定什么时候空闲。 */
const idle: (() => void)[] = [];
beforeEach(() => {
  idle.length = 0;
  vi.stubGlobal("requestIdleCallback", (run: () => void) => idle.push(run));
  vi.stubGlobal("cancelIdleCallback", () => {});
});
afterEach(() => vi.unstubAllGlobals());

it("opens the image wall before evaluating optional pages and loads each page on demand", async () => {
  backend(library, undefined, { subscription_status: status(), subscriptions: [] });
  render(<App />);
  await screen.findAllByRole("img");
  expect(loaded).toEqual([]);
  fireEvent.click(await screen.findByRole("button", { name: "设置" }));
  await screen.findByText("Settings content");
  expect(loaded).toEqual(["settings"]);
  fireEvent.click(screen.getByRole("button", { name: "关闭设置" }));
  fireEvent.click(await screen.findByRole("button", { name: "订阅" }));
  await screen.findByText("Subscriptions content");
  expect(loaded).toEqual(["settings", "subscriptions"]);
});

it("reads the subscriptions page once the app is idle, so opening it never shows the reading text", async () => {
  backend(library, undefined, { subscription_status: status(), subscriptions: [] });
  render(<App />);
  await waitFor(() => expect(idle.length).toBeGreaterThan(0));
  await act(async () => {
    idle.forEach((run) => run());
    await import("./pixiv/SubscriptionsMain");
  });
  fireEvent.click(await screen.findByRole("button", { name: "订阅" }));
  expect(screen.getByText("Subscriptions content")).toBeTruthy();
});
