import { expect, it } from "vitest";
import { wordFrom } from "./word";

it("挑几张图名里都有、又不是每张都有的词", () => {
  expect(wordFrom(["女巫赶路.webp", "机械师.webp", "女巫看书.webp", "猫耳男孩.webp"])).toBe("女巫");
  expect(wordFrom(["Witch reading.png", "Mechanic.png", "witch on a broom.png"])).toBe("Witch");
});

it("相机、网站自动起的名字和编号不拿来教", () => {
  expect(wordFrom(["IMG_2041.jpg", "DSC0012.png", "98765432_p0.jpg", "Screenshot 2026-01-01.png"])).toBeNull();
  expect(wordFrom([])).toBeNull();
  expect(wordFrom(["IMG_2041.jpg", "手部参考.jpg"])).toBe("手部参考");
});

it("只有一张时用它自己的名字", () => {
  expect(wordFrom(["雨夜.png"])).toBe("雨夜");
  expect(wordFrom(["Mechanic.webp"])).toBe("Mechanic");
});
