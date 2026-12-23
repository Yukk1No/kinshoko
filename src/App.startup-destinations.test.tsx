import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { App } from "./App";
import { backend, library } from "./App.fixtures";
import "./test/settingsPanel";

function startWithPendingLibrary() {
  const opening = Promise.withResolvers<typeof library>();
  const service = backend(library, undefined, { current_library: () => opening.promise });
  render(<App />);
  return { opening, service };
}

it("leaves the save picker off the library restore path, then loads its live directory and memory", async () => {
  const { opening, service } = startWithPendingLibrary();
  await waitFor(() => expect(service.calls("current_library")).toHaveLength(1));
  expect(service.calls("workspace_directories")).toHaveLength(0);
  expect(service.calls("save_memory")).toHaveLength(0);
  await act(async () => opening.resolve(library));
  await screen.findAllByRole("img");
  await waitFor(() => expect(service.calls("workspace_directories").length).toBeGreaterThan(0));
  expect(service.calls("save_memory").length).toBeGreaterThan(0);
});

it("loads save destinations if settings are explicitly opened during restore", async () => {
  const { opening, service } = startWithPendingLibrary();
  await waitFor(() => expect(service.calls("current_library")).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  await waitFor(() => expect(service.calls("workspace_directories").length).toBeGreaterThan(0));
  expect(service.calls("save_memory").length).toBeGreaterThan(0);
  await act(async () => opening.resolve(library));
});
