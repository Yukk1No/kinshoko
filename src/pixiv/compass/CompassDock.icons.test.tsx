import { within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nav, renderDock, setUpDock } from "./compass.fixtures";

vi.mock("../../library/SaveDestination", async () =>
  (await import("./compassLibraries.fixtures")).saveDestinationMock(),
);

beforeEach(setUpDock);
afterEach(() => vi.restoreAllMocks());

it("Dock 上各去处与搜索的图标各不相同；新作是时钟，不用只表示智能功能的星形", () => {
  renderDock({ place: "following" });
  const icons = within(nav())
    .getAllByRole("button")
    .slice(0, 6)
    .map((button) => /kubai-icon-([\w-]+)/.exec(button.querySelector("svg")!.getAttribute("class")!)?.[1]);
  expect(icons).toEqual(["clock", "compass", "trophy", "heart", "users", "search"]);
});
