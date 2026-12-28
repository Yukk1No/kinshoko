import { expect, it } from "vitest";
import { render } from "@testing-library/react";
import { card, source } from "../App.inspector.fixtures";
import { InspectorAcross } from "./InspectorAcross";

it("跨图库选着图时开安全模式：成人图的缩略图当场收起，别的留着", () => {
  const cards = [card("a", source("L1", "a")), { ...card("x", source("L1", "x")), adult: true }];
  const share = { libraryId: "L1", libraryName: "参考", cards, ids: ["a", "x"] };
  const panel = (safe: boolean) => (
    <InspectorAcross count={3} shares={[share]} several={0} safe={safe} onKeep={() => {}} />
  );
  const view = render(panel(false));
  const pictures = () => [...view.container.querySelectorAll("img")].map((img) => img.src);
  expect(pictures()).toHaveLength(2);
  const [plain] = pictures();
  view.rerender(panel(true));
  expect(pictures()).toEqual([plain]);
});
