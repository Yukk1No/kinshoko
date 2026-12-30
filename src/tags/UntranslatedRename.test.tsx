import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import { UntranslatedRename } from "./UntranslatedRename";

it("keeps IME cancellation and rename submission inside the popup", async () => {
  const parent = vi.fn();
  const backend = fakeBackend.typed({
    inspect_tag_catalog: () => new Promise(() => {}),
    edit_tag_name: () => new Promise(() => {}),
  });
  render(
    <form onSubmit={parent}>
      <UntranslatedRename
        tag={{ id: "t", name: "test", namespace: "general", untranslated: true, hasExternal: true }}
        catalogId="c"
        onSaved={vi.fn()}
      />
    </form>,
  );
  fireEvent.click(screen.getByRole("button"));
  const input = await screen.findByRole("textbox");
  fireEvent.change(input, { target: { value: "draft" } });
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
    fireEvent.keyDown(input, { key: "Enter", ...init });
    fireEvent.keyDown(input, { key: "Escape", ...init });
    expect(screen.getByRole("textbox")).toBe(input);
  }
  expect(backend.calls("edit_tag_name")).toHaveLength(0);
  fireEvent.submit(input.closest("form")!);
  expect(parent).not.toHaveBeenCalled();
  expect(backend.calls("edit_tag_name")).toHaveLength(1);
});
