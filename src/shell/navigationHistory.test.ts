import { expect, it } from "vitest";
import { NavigationHistory, type Destination } from "./navigationHistory";

const all: Destination = { section: "browse", scope: { kind: "all" } };
const trash: Destination = { section: "browse", scope: { kind: "trash" } };
const groups: Destination = { ...all, section: "groups" };
const allowed = () => true;

it("deduplicates, bounds the trail and truncates forward only on a new branch", () => {
  const history = new NavigationHistory(2);
  history.record(all);
  history.record(groups);
  history.record(trash);
  history.record({ ...trash });
  expect(history.move(-1, allowed)).toEqual(groups);
  expect(history.move(-1, allowed)).toBeUndefined();
  history.record(groups);
  expect(history.move(1, allowed)).toEqual(trash);
  history.move(-1, allowed);
  history.record(all);
  expect(history.move(1, allowed)).toBeUndefined();
  expect(history.move(-1, allowed)).toEqual(groups);
});
it("skips unavailable destinations both ways without moving beyond the last valid entry", () => {
  const history = new NavigationHistory();
  history.record(all);
  history.record(groups);
  history.record(trash);
  const visible = (d: Destination) => d.section !== "groups";
  expect(history.move(-1, visible)).toEqual(all);
  expect(history.move(1, () => false)).toBeUndefined();
  expect(history.move(1, visible)).toEqual(trash);
});
