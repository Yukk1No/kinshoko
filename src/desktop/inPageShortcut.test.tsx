import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { fakeBackend } from "../test/backend";
import type { ImageDetail } from "../bindings/ImageDetail";
import { ToastProvider } from "../ui/Toast";
import { Viewer } from "../viewer/Viewer";
import { useInPageShortcuts } from "./inPageShortcut";

const testImageDetail = (id = "img"): ImageDetail => ({
  id,
  originalName: `${id}.png`,
  width: 1200,
  height: 800,
  folders: [],
  note: { manual: null, sources: [] },
  collectedAt: 0,
  sourceLinks: [],
  deletedAt: null,
  rating: { imageId: id, suggested: null, manual: null, effective: null },
  versions: { previous: null, newer: [] },
  taggingFailure: null,
});

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});

afterEach(() => {
  vi.restoreAllMocks();
});

function Host({ children }: { children?: React.ReactNode }) {
  useInPageShortcuts();
  return <ToastProvider>{children}</ToastProvider>;
}

it("routes an F1 in-page shortcut request to the focused library viewer and reports handled", async () => {
  const reports: Array<{ request: string; handled: boolean }> = [];
  fakeBackend.typed({
    image: (args) => testImageDetail(args.imageId),
    report_in_page_shortcut: (args) => {
      reports.push(args);
      return true;
    },
  });

  render(
    <Host>
      <Viewer
        libraryId="L1"
        card={{ id: "a", width: 1200, height: 800, thumbnail: "", adult: false }}
        onClose={() => {}}
      />
    </Host>,
  );

  const cropButton = screen.getByRole("button", { name: "框选局部，F1" });
  expect(cropButton.getAttribute("aria-pressed")).toBe("false");

  await act(async () => {
    await emit("in-page-shortcut-request", { request: "r1", key: "F1" });
  });
  await waitFor(() => expect(reports).toEqual([{ request: "r1", handled: true }]));
  expect(cropButton.getAttribute("aria-pressed")).toBe("true");

  await act(async () => {
    await emit("in-page-shortcut-request", { request: "r2", key: "F1" });
  });
  await waitFor(() =>
    expect(reports).toEqual([
      { request: "r1", handled: true },
      { request: "r2", handled: true },
    ]),
  );
  expect(cropButton.getAttribute("aria-pressed")).toBe("false");
});

it("reports handled=false when focus is outside the viewer or in a text input", async () => {
  const reports: Array<{ request: string; handled: boolean }> = [];
  fakeBackend.typed({
    report_in_page_shortcut: (args) => {
      reports.push(args);
      return true;
    },
  });

  render(
    <Host>
      <input aria-label="notes" />
    </Host>,
  );

  const input = screen.getByLabelText("notes");
  input.focus();

  await act(async () => {
    await emit("in-page-shortcut-request", { request: "r-input", key: "F1" });
  });
  await waitFor(() => expect(reports).toEqual([{ request: "r-input", handled: false }]));
});

it("does not toggle viewer crop when native already timed out and rejected the claim", async () => {
  const reports: Array<{ request: string; handled: boolean }> = [];
  fakeBackend.typed({
    image: (args) => testImageDetail(args.imageId),
    report_in_page_shortcut: (args) => {
      reports.push(args);
      return false;
    },
  });

  render(
    <Host>
      <Viewer
        libraryId="L1"
        card={{ id: "a", width: 1200, height: 800, thumbnail: "", adult: false }}
        onClose={() => {}}
      />
    </Host>,
  );

  const cropButton = screen.getByRole("button", { name: "框选局部，F1" });
  expect(cropButton.getAttribute("aria-pressed")).toBe("false");

  await act(async () => {
    await emit("in-page-shortcut-request", { request: "r-late", key: "F1" });
  });
  await waitFor(() => expect(reports).toEqual([{ request: "r-late", handled: true }]));
  expect(cropButton.getAttribute("aria-pressed")).toBe("false");
});

it("leaves focused non-viewer elements (such as wall cards) unhandled so global capture runs", async () => {
  const reports: Array<{ request: string; handled: boolean }> = [];
  const cardCrop = vi.fn();
  fakeBackend.typed({
    report_in_page_shortcut: (args) => {
      reports.push(args);
      return false;
    },
  });

  render(
    <Host>
      <button
        type="button"
        onKeyDown={(e) => {
          if (e.key === "F1") {
            e.preventDefault();
            cardCrop();
          }
        }}
      >
        wall-card
      </button>
    </Host>,
  );

  const card = screen.getByRole("button", { name: "wall-card" });
  card.focus();

  await act(async () => {
    await emit("in-page-shortcut-request", { request: "r-wall", key: "F1" });
  });
  await waitFor(() => expect(reports).toEqual([{ request: "r-wall", handled: false }]));
  expect(cardCrop).not.toHaveBeenCalled();
});
