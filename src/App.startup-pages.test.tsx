import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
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
