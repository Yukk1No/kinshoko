import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ChoiceGroup } from "./ChoiceGroup";

const OPTIONS = [
  { value: "skip", title: "继续跳过", description: "之前删掉的不再导入" },
  { value: "once", title: "这次也导入", description: "只对这一次有效" },
] as const;
type Value = (typeof OPTIONS)[number]["value"];

function Host({ initial = null, label }: { initial?: Value | null; label?: string }) {
  const [value, setValue] = useState<Value | null>(initial);
  return <ChoiceGroup label={label} value={value} options={OPTIONS} onChange={setValue} />;
}
const radios = () => screen.getAllByRole<HTMLInputElement>("radio");

it("没有选过时一项都不选；点说明文字也能选中，选中的一行标出来", () => {
  render(<Host label="删过的图" />);
  expect(radios().map((radio) => radio.checked)).toEqual([false, false]);
  fireEvent.click(screen.getByText("只对这一次有效"));
  expect(radios().map((radio) => radio.checked)).toEqual([false, true]);
  expect(radios().map((radio) => radio.closest("label")!.classList.contains("is-on"))).toEqual([false, true]);
});

it("名称和后果说明一起读出来；一组里的单选同名，方向键才能在组内换选", () => {
  render(<Host label="删过的图" initial="skip" />);
  expect(screen.getByRole("radiogroup", { name: "删过的图" }).className).toContain("k-tray");
  expect(screen.getByRole("radio", { name: /继续跳过.*之前删掉的不再导入/ })).toBeTruthy();
  expect(new Set(radios().map((radio) => radio.name)).size).toBe(1);
});

it("两组互不影响", () => {
  render(
    <>
      <Host label="甲" initial="skip" />
      <Host label="乙" initial="once" />
    </>,
  );
  expect(radios().map((radio) => radio.checked)).toEqual([true, false, false, true]);
});

it("外面有带标题的 fieldset 时自己不再起一个组，并随它一起不可用", () => {
  render(
    <fieldset disabled>
      <legend>删过的图</legend>
      <Host initial="skip" />
    </fieldset>,
  );
  expect(screen.queryByRole("radiogroup")).toBeNull();
  expect(radios().every((radio) => radio.matches(":disabled"))).toBe(true);
});

it("每行只有圆圈和一个文字列：dialogs.css 按“行的直接子 span”给文字列收窄与折行", () => {
  render(<Host label="删过的图" />);
  for (const radio of radios()) {
    const column = radio.closest(".k-radio-card")!.querySelectorAll(":scope > span");
    expect(column).toHaveLength(1);
    expect(column[0].querySelector(".k-radio-title")).toBeTruthy();
  }
});
