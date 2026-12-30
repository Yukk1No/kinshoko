import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { aloneFilter, dropColor, NO_COLORS, previewFilter, toggleColor } from "./colorSearch";
import { useColorSearch } from "./useColorSearch";

it("uses the preview for each committed filter and keeps focus changes off the wall", () => {
  const { result } = renderHook(useColorSearch);
  const red = "#ff0000";
  const blue = "#0000ff";
  const one = toggleColor(NO_COLORS, red)!;
  act(() => {
    expect(result.current.setSearch(one)).toBe(true);
    expect(result.current.setSearch((s) => toggleColor(s, blue)!)).toBe(true);
  });
  const combined = result.current.filter;
  expect(combined).toEqual(previewFilter(one, blue));
  act(() => {
    expect(result.current.setSearch((s) => ({ ...s, cur: 0 }))).toBe(false);
  });
  expect(result.current.filter).toBe(combined);
  act(() => {
    expect(result.current.setSearch((s) => dropColor(s, 1))).toBe(true);
  });
  expect(result.current.filter).toEqual(aloneFilter(red, one.tolerance));
  act(() => {
    expect(result.current.setSearch(NO_COLORS)).toBe(true);
  });
  expect(result.current.filter).toBeUndefined();
});
