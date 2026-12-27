import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { errorText } from "../ipc/commandError";
import { fakeBackend } from "../test/backend";
import { CreateLibrary, CreateLibraryDialog } from "./CreateLibrary";

it.each(["欢迎页", "订阅对话框"])("%s新建时同名文件夹非空，保留名称并提示改名或换位置", async (entry) => {
  const conflict = { code: "notEmpty", path: "D:/Pictures/速写" };
  const reject = () => Promise.reject(conflict);
  fakeBackend.typed({
    pictures_folder: "D:/Pictures",
    create_library: reject,
    create_library_unopened: reject,
  });
  const onCreated = vi.fn();
  render(
    entry === "欢迎页" ? (
      <CreateLibrary onCreated={onCreated} onBack={vi.fn()} backLabel="返回" />
    ) : (
      <CreateLibraryDialog onCreated={onCreated} onClose={vi.fn()} />
    ),
  );
  const name = await screen.findByLabelText("图库名称");
  fireEvent.change(name, { target: { value: "速写" } });
  const submit = screen.getByRole("button", { name: "新建图库" });
  await waitFor(() => expect(submit).toHaveProperty("disabled", false));
  fireEvent.click(submit);
  expect((await screen.findByRole("alert")).textContent).toBe("已有同名文件夹，里面有文件。请换个图库名称或存放位置。");
  expect(name).toHaveProperty("value", "速写");
  expect(onCreated).not.toHaveBeenCalled();
  expect(errorText(conflict)).toBe("所选位置不是空文件夹：D:/Pictures/速写");
});
