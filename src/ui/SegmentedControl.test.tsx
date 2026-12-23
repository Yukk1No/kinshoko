import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SegmentedControl } from "./SegmentedControl";

afterEach(cleanup);

it("是一个单选组：选中的一段 aria-checked，点另一段换选，张数是单独的读数", () => {
  const onChange = vi.fn();
  render(
    <SegmentedControl
      label="收图范围"
      value="all"
      onChange={onChange}
      options={[
        { value: "all", label: "整个图库", count: 5 },
        { value: "f", label: "场景", count: 2, ariaLabel: "仅「场景」内" },
      ]}
    />,
  );
  const group = screen.getByRole("radiogroup", { name: "收图范围" });
  expect(group.className).toContain("is-paper");
  const [all, folder] = screen.getAllByRole("radio");
  expect(all!.getAttribute("aria-checked")).toBe("true");
  expect(folder!.getAttribute("aria-checked")).toBe("false");
  expect(folder!.querySelector(".k-seg-count")?.textContent).toBe("2");
  fireEvent.click(screen.getByRole("radio", { name: "仅「场景」内" }));
  expect(onChange).toHaveBeenCalledWith("f");
});
