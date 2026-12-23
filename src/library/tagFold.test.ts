import { expect, it } from "vitest";
import { BREATH, foldLevels, pickFold } from "./tagFold";

const need = (level: number) => [700, 640, 560][level];

it("放得下就全部放出；放不下先收低可信，再收中可信；都放不下用收得最多的", () => {
  const pick = (room: number) => pickFold([0, 1, 2], need, room);
  expect([700 + BREATH, 699 + BREATH, 640 + BREATH, 639 + BREATH, 560 + BREATH, 400].map(pick)).toEqual([
    0, 1, 1, 2, 2, 2,
  ]);
});

it("只有收得起来的档才算：没有低可信也没有已排除时跳过第一档", () => {
  expect(foldLevels({ low: 0, mid: 0, excluded: 0 })).toEqual([0]);
  expect(foldLevels({ low: 0, mid: 0, excluded: 2 })).toEqual([0, 1]);
  expect(foldLevels({ low: 0, mid: 3, excluded: 0 })).toEqual([0, 2]);
  expect(foldLevels({ low: 4, mid: 3, excluded: 1 })).toEqual([0, 1, 2]);
});
