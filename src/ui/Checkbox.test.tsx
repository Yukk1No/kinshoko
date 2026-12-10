// 复选框与勾选列表（design/ui-system/checkbox.md）：整行文字都能点，点一次只切换一次；
// 列表的小标题是组名；列表或单项不可用时点了不变；半选读作 mixed。
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Checkbox, CheckItem, CheckList } from "./Checkbox";

function Controlled({ disabled, listDisabled }: { disabled?: boolean; listDisabled?: boolean }) {
  const [a, setA] = useState(false);
  const [b, setB] = useState(true);
  return (
    <CheckList label="要备份的图库" disabled={listDisabled}>
      <CheckItem checked={a} onCheckedChange={setA} disabled={disabled}>
        日常参考
      </CheckItem>
      <CheckItem checked={b} onCheckedChange={setB}>
        人体结构
      </CheckItem>
    </CheckList>
  );
}

const box = (name: string) => screen.getByRole("checkbox", { name });

describe("勾选项", () => {
  it("点文字切换一次，点方框也只切换一次", () => {
    const onChange = vi.fn();
    render(
      <CheckItem checked={false} onCheckedChange={onChange}>
        备注
      </CheckItem>,
    );
    fireEvent.click(screen.getByText("备注"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(box("备注"));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("受控时跟着状态打勾", () => {
    render(<Controlled />);
    expect(box("日常参考").getAttribute("aria-checked")).toBe("false");
    expect(box("人体结构").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByText("日常参考"));
    expect(box("日常参考").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByText("人体结构"));
    expect(box("人体结构").getAttribute("aria-checked")).toBe("false");
  });

  it("半选读作 mixed，点一下变成全选", () => {
    const onChange = vi.fn();
    render(
      <CheckItem checked={false} indeterminate onCheckedChange={onChange}>
        全部图库
      </CheckItem>,
    );
    expect(box("全部图库").getAttribute("aria-checked")).toBe("mixed");
    fireEvent.click(screen.getByText("全部图库"));
    expect(onChange).toHaveBeenLastCalledWith(true);
  });

  it("不可用时点了不变", () => {
    render(<Controlled disabled />);
    fireEvent.click(screen.getByText("日常参考"));
    fireEvent.click(box("日常参考"));
    expect(box("日常参考").getAttribute("aria-checked")).toBe("false");
    expect(box("日常参考").getAttribute("aria-disabled")).toBe("true");
    // 别的项照常
    fireEvent.click(screen.getByText("人体结构"));
    expect(box("人体结构").getAttribute("aria-checked")).toBe("false");
  });

  it("下面一行放在文字下方，不算进名称", () => {
    render(
      <CheckItem checked onCheckedChange={() => {}} below={<button type="button">重命名</button>}>
        日常参考
      </CheckItem>,
    );
    expect(box("日常参考")).toBeTruthy();
    // 下面一行里的按钮是独立的控件，点它不切换勾选
    fireEvent.click(screen.getByRole("button", { name: "重命名" }));
    expect(box("日常参考").getAttribute("aria-checked")).toBe("true");
  });
});

describe("勾选列表", () => {
  it("小标题是这一组的名字", () => {
    render(<Controlled />);
    const group = screen.getByRole("group", { name: "要备份的图库" });
    expect(group.contains(box("日常参考"))).toBe(true);
  });

  it("小标题可以只给读屏", () => {
    render(
      <CheckList label="选择图库" hideLabel>
        <CheckItem checked={false} onCheckedChange={() => {}}>
          日常参考
        </CheckItem>
      </CheckList>,
    );
    expect(screen.getByRole("group", { name: "选择图库" })).toBeTruthy();
    expect(screen.getByText("选择图库").className).toContain("sr-only");
  });

  it("整组不可用时每一项都点不动", () => {
    render(<Controlled listDisabled />);
    for (const name of ["日常参考", "人体结构"]) {
      const before = box(name).getAttribute("aria-checked");
      fireEvent.click(screen.getByText(name));
      fireEvent.click(box(name));
      expect(box(name).getAttribute("aria-checked")).toBe(before);
      expect(box(name).getAttribute("aria-disabled")).toBe("true");
    }
  });
});

describe("单独的方框", () => {
  it("没有文字时名字写在 label 上", () => {
    const onChange = vi.fn();
    render(<Checkbox checked={false} onCheckedChange={onChange} label="选中这一张" />);
    fireEvent.click(box("选中这一张"));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
