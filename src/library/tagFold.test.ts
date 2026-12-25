import { expect, it } from "vitest";
import { BREATH, type Fit, fitSteps, foldLevels, pickFit } from "./tagFold";

const need = ({ tight, fold }: Fit) => (tight ? [700, 640, 560][fold] : 750);

it("放得下就用宽松间距、全部放出；放不下先收间距，再收低可信、中可信；都放不下用收得最多的", () => {
  const pick = (room: number) => {
    const { tight, fold } = pickFit(fitSteps([0, 1, 2]), need, room);
    return `${tight ? "tight" : "roomy"} ${fold}`;
  };
  const rooms = [750, 749, 700, 699, 640, 639, 560].map((room) => room + BREATH);
  expect([...rooms, 400].map(pick)).toEqual([
    "roomy 0",
    "tight 0",
    "tight 0",
    "tight 1",
    "tight 1",
    "tight 2",
    "tight 2",
    "tight 2",
  ]);
});

it("没有标签可收时照样能收紧间距", () => {
  expect(fitSteps([0])).toEqual([
    { tight: false, fold: 0 },
    { tight: true, fold: 0 },
  ]);
});

it("只有收得起来的档才算：没有低可信也没有已排除时跳过第一档", () => {
  expect(foldLevels({ low: 0, mid: 0, excluded: 0 })).toEqual([0]);
  expect(foldLevels({ low: 0, mid: 0, excluded: 2 })).toEqual([0, 1]);
  expect(foldLevels({ low: 0, mid: 3, excluded: 0 })).toEqual([0, 2]);
  expect(foldLevels({ low: 4, mid: 3, excluded: 1 })).toEqual([0, 1, 2]);
});
