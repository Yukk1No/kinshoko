import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { DialogShell } from "./DialogShell";
import css from "./toast.css?raw";
import { usePersistentToast, useToast, type PersistentToast, type ToastApi } from "./Toast";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

let api: ToastApi | null = null;
function Grab() {
  api = useToast();
  return null;
}

it("真实错误以轻提示报告：立即播报、不自动消失，按“知道了”才收起", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(
    <>
      <Grab />
    </>,
  );
  act(() => {
    api!.error("无法切换安全模式：磁盘已满");
  });
  expect((await screen.findByRole("alert")).textContent).toContain("磁盘已满");
  await act(async () => {
    vi.advanceTimersByTime(60_000);
  });
  expect(screen.getByRole("alert").textContent).toContain("磁盘已满");
  fireEvent.click(screen.getByRole("button", { name: "知道了", hidden: true }));
  await waitFor(() => expect(screen.queryByText(/磁盘已满/)).toBeNull());
});

it("错误轻提示的读屏副本照常播报，按文字查找只找到看得见的那份", async () => {
  render(
    <>
      <Grab />
    </>,
  );
  act(() => {
    api!.error("资料库正忙");
  });
  await screen.findByRole("alert");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(screen.getByRole("alert").textContent).toContain("资料库正忙");
  expect(screen.getByText("资料库正忙").tagName).toBe("H2");
});

it("确认类提示带操作，过一会儿自动消失", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const undo = vi.fn();
  render(
    <>
      <Grab />
    </>,
  );
  act(() => {
    api!.show({ title: "已保存", tone: "success" });
  });
  expect(await screen.findByText("已保存")).toBeTruthy();
  await act(async () => {
    vi.advanceTimersByTime(6_000);
  });
  await waitFor(() => expect(screen.queryByText("已保存")).toBeNull());
  act(() => {
    api!.show({ title: "已复制", tone: "success", action: { kind: "undo", onClick: undo } });
  });
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  expect(undo).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByText("已复制")).toBeNull());
});

it("文字操作旁边可以并排一个“撤销”图标，各做各的，点了都关掉提示", async () => {
  const [view, undo] = [vi.fn(), vi.fn()];
  render(<Grab />);
  const show = (title: string) =>
    act(() => {
      api!.show({ title, tone: "success", action: { label: "查看", onClick: view }, undo });
    });
  show("第一次");
  fireEvent.click(await screen.findByRole("button", { name: "撤销" }));
  expect([view.mock.calls.length, undo.mock.calls.length]).toEqual([0, 1]);
  await waitFor(() => expect(screen.queryByText("第一次")).toBeNull());
  show("第二次");
  fireEvent.click(await screen.findByRole("button", { name: "查看" }));
  expect([view.mock.calls.length, undo.mock.calls.length]).toEqual([1, 1]);
  await waitFor(() => expect(screen.queryByText("第二次")).toBeNull());
});

it("只给 undo、没有别的操作时，就是平常的撤销提示", async () => {
  const undo = vi.fn();
  render(<Grab />);
  act(() => {
    api!.show({ title: "已导入", undo });
  });
  expect(screen.getAllByRole("button", { name: "撤销" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  expect(undo).toHaveBeenCalledTimes(1);
});

it("“撤销”只显示图标：按钮名称与悬停提示都是共用的“撤销”，点了撤销并关掉提示", async () => {
  const undo = vi.fn();
  render(
    <>
      <Grab />
    </>,
  );
  act(() => {
    api!.show({ title: "已移到回收站", tone: "success", action: { kind: "undo", onClick: undo } });
  });
  const button = await screen.findByRole("button", { name: "撤销" });
  expect(button.textContent).toBe("");
  expect(button.querySelector("svg")).not.toBeNull();
  fireEvent.focus(button);
  expect(await screen.findByText("撤销", { selector: ".k-tip" })).toBeTruthy();
  fireEvent.click(button);
  expect(undo).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByText("已移到回收站")).toBeNull());
});

it("出错提示上的“撤销”只显示图标，关闭按钮在内容行之外", async () => {
  render(
    <>
      <Grab />
    </>,
  );
  act(() => {
    api!.error("没能撤销：磁盘已满", { action: { kind: "undo", onClick: () => {} } });
  });
  const button = await screen.findByRole("button", { name: "撤销", hidden: true });
  expect(button.textContent).toBe("");
  const close = screen.getByRole("button", { name: "知道了", hidden: true });
  expect(close.parentElement).toBe(button.closest(".k-toast"));
  fireEvent.click(close);
  await waitFor(() => expect(screen.queryByText("没能撤销：磁盘已满")).toBeNull());
});

it("“撤销”的文案只有 shell 里共用的一条，别的模块不再各写一份", async () => {
  const { resources } = await import("../i18n/resources");
  const owners = (bundle: object) => {
    const found: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (typeof node === "string") {
        if (node === "撤销" || node === "Undo") found.push(path);
      } else if (node && typeof node === "object")
        for (const [key, value] of Object.entries(node)) walk(value, path ? `${path}.${key}` : key);
    };
    walk(bundle, "");
    return found;
  };
  expect(owners(resources["zh-CN"])).toEqual(["shell.toast.undo"]);
  expect(owners(resources.en)).toEqual(["shell.toast.undo"]);
});

it("操作标了 keepOpen 时点了不关，留给调用方就地更新", async () => {
  const install = vi.fn();
  render(
    <>
      <Grab />
    </>,
  );
  act(() => {
    api!.show({ title: "可以更新", timeout: 0, action: { label: "安装", onClick: install, keepOpen: true } });
  });
  fireEvent.click(await screen.findByRole("button", { name: "安装" }));
  expect(install).toHaveBeenCalledTimes(1);
  await new Promise((done) => setTimeout(done, 400));
  expect(screen.getByText("可以更新")).toBeTruthy();
});

it("就地更新已显示的提示：换内容、去掉操作，关掉时仍回调原来的 onClose", async () => {
  const onClose = vi.fn();
  render(
    <>
      <Grab />
    </>,
  );
  let id = "";
  act(() => {
    id = api!.show({ title: "可以更新", timeout: 0, action: { label: "安装", onClick: () => {} }, onClose });
  });
  expect(await screen.findByRole("button", { name: "安装" })).toBeTruthy();
  act(() => {
    api!.update(id, { title: "正在下载", description: "3 MB", timeout: 0 });
  });
  expect(await screen.findByText("正在下载")).toBeTruthy();
  expect(screen.getByText("3 MB")).toBeTruthy();
  expect(screen.queryByText("可以更新")).toBeNull();
  expect(screen.queryByRole("button", { name: "安装" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "关闭提示", hidden: true }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
});

it("没有提示容器时直接报错", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() => renderHook(() => useToast())).toThrow("useToast outside a ToastProvider");
  vi.restoreAllMocks();
});

describe("常驻通知", () => {
  const Notice = ({ notice, hidden, level }: { notice: PersistentToast | null; hidden?: boolean; level?: number }) => {
    usePersistentToast(notice, { hidden, level });
    return null;
  };
  const shown = (title: string) => screen.queryByText(title) !== null;
  const dismiss = async (title: string) => {
    fireEvent.click(screen.getByRole("button", { name: "关闭提示", hidden: true }));
    await waitFor(() => expect(shown(title)).toBe(false));
  };
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

  it("不自动消失，内容原地更新，操作调用最新的回调", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const first = vi.fn(),
      second = vi.fn();
    const { rerender } = render(<Notice notice={{ title: "甲", action: { label: "处理", onClick: first } }} />);
    await screen.findByText("甲");
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(shown("甲")).toBe(true);
    rerender(<Notice notice={{ title: "乙", action: { label: "处理", onClick: second } }} />);
    await screen.findByText("乙");
    expect(document.querySelectorAll(".k-toast")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "处理" }));
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it("没有 level：关掉后不再弹，条件消失又出现才再弹", async () => {
    const { rerender } = render(<Notice notice={{ title: "甲" }} />);
    await screen.findByText("甲");
    await dismiss("甲");
    rerender(<Notice notice={{ title: "甲" }} />);
    await settle();
    expect(shown("甲")).toBe(false);
    rerender(<Notice notice={null} />);
    rerender(<Notice notice={{ title: "甲" }} />);
    expect(await screen.findByText("甲")).toBeTruthy();
  });

  it("有 level：关掉后只有超过关掉时的 level 才再弹，条件消失也不算", async () => {
    const { rerender } = render(<Notice notice={{ title: "甲" }} level={2} />);
    await screen.findByText("甲");
    await dismiss("甲");
    rerender(<Notice notice={null} level={0} />);
    rerender(<Notice notice={{ title: "甲" }} level={2} />);
    await settle();
    expect(shown("甲")).toBe(false);
    rerender(<Notice notice={{ title: "甲" }} level={3} />);
    expect(await screen.findByText("甲")).toBeTruthy();
  });

  it("hidden 只是让开：不算关掉，也不清除已关掉的记录", async () => {
    const { rerender } = render(<Notice notice={{ title: "甲" }} />);
    await screen.findByText("甲");
    rerender(<Notice notice={{ title: "甲" }} hidden />);
    await waitFor(() => expect(shown("甲")).toBe(false));
    rerender(<Notice notice={{ title: "甲" }} />);
    await screen.findByText("甲");
    await dismiss("甲");
    rerender(<Notice notice={{ title: "甲" }} hidden />);
    rerender(<Notice notice={{ title: "甲" }} />);
    await settle();
    expect(shown("甲")).toBe(false);
  });

  it("卸载时收起", async () => {
    const { rerender } = render(<Notice notice={{ title: "甲" }} />);
    await screen.findByText("甲");
    rerender(<></>);
    await waitFor(() => expect(shown("甲")).toBe(false));
  });
});

describe("排队的常驻通知（#609）", () => {
  const titles = () => [...document.querySelectorAll(".k-toast-title")].map((t) => t.textContent);

  it("一次只显示一条，次序小的先出；关掉一条再出下一条，普通提示不排队", async () => {
    render(
      <>
        <Grab />
      </>,
    );
    act(() => {
      api!.show({ title: "有新版本", timeout: 0, queue: 4 });
      api!.show({ title: "2 个旧名称待确认", timeout: 0, queue: 5 });
      api!.show({ title: "运行环境有问题", timeout: 0, queue: 2 });
      api!.show({ title: "已复制" });
    });
    await waitFor(() => expect(titles()).toEqual(expect.arrayContaining(["有新版本", "已复制"])));
    expect(titles()).toHaveLength(2);

    act(() => {
      api!.update(api!.show({ title: "占位", timeout: 0, queue: 3 }), { title: "备份没有完成", timeout: 0 });
    });
    const close = () =>
      fireEvent.click(
        screen
          .getAllByRole("button", { name: "关闭提示", hidden: true })
          .find((b) => b.closest(".k-toast")?.textContent?.includes(titles().find((t) => t !== "已复制") ?? ""))!,
      );
    for (const next of ["运行环境有问题", "备份没有完成", "2 个旧名称待确认"]) {
      close();
      await waitFor(() => expect(titles()).toContain(next));
    }
  });

  it("等着的通知被代码收起时不再出现，并通知调用方", async () => {
    render(
      <>
        <Grab />
      </>,
    );
    const onClose = vi.fn();
    let waiting = "";
    act(() => {
      api!.show({ title: "登录已过期", timeout: 0, queue: 1 });
      waiting = api!.show({ title: "有新版本", timeout: 0, queue: 4, onClose });
      api!.close(waiting);
    });
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.click(await screen.findByRole("button", { name: "关闭提示", hidden: true }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(titles()).not.toContain("有新版本");
  });
});

describe("撤销按钮的焦点", () => {
  async function showUndo() {
    const undo = vi.fn();
    render(
      <>
        <Grab />
        <div tabIndex={-1} data-keep-focus-on-undo="">
          <input />
        </div>
        <textarea />
      </>,
    );
    act(() => {
      api!.show({ title: "已移到回收站", action: { kind: "undo", onClick: undo } });
    });
    const button = await screen.findByRole("button", { name: "撤销" });
    const cell = document.querySelector<HTMLElement>("[data-keep-focus-on-undo]")!;
    return { button, cell, undo };
  }

  it("只取消前台格根上的主键按下，不拦中键、右键或关闭按钮", async () => {
    const { button, cell } = await showUndo();
    cell.focus();
    const down = new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true });
    fireEvent(button, down);
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell);
    for (const buttonId of [1, 2]) expect(fireEvent.mouseDown(button, { button: buttonId })).toBe(true);
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "关闭提示", hidden: true }))).toBe(true);
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      expect(fireEvent.mouseDown(button)).toBe(true);
    } finally {
      focus.mockRestore();
    }
  });

  it("格内输入框、墙外备注框和无焦点时都允许默认移焦", async () => {
    const { button, cell } = await showUndo();
    for (const field of [cell.querySelector("input")!, document.querySelector("textarea")!]) {
      field.focus();
      expect(fireEvent.mouseDown(button)).toBe(true);
      field.blur();
    }
    expect(document.activeElement).toBe(document.body);
    expect(fireEvent.mouseDown(button)).toBe(true);
  });

  it("文字操作照常移焦", async () => {
    const { cell } = await showUndo();
    act(() => {
      api!.show({ title: "可以更新", action: { label: "安装", onClick: vi.fn() } });
    });
    cell.focus();
    expect(fireEvent.mouseDown(await screen.findByRole("button", { name: "安装" }))).toBe(true);
  });

  it.each(["Enter", " "])("F6 后键盘激活撤销一次（%s）", async (key) => {
    const { button, cell, undo } = await showUndo();
    cell.focus();
    fireEvent.keyDown(cell, { key: "F6" });
    expect(document.activeElement?.closest(".k-toasts")).toBeTruthy();
    expect(button.tagName).toBe("BUTTON");
    expect(button.tabIndex).toBe(0);
    // jsdom 不执行 Tab 和原生按钮的键盘默认动作。Enter 按下、空格松开时补原生 click。
    act(() => button.focus());
    const down = fireEvent.keyDown(button, { key });
    if (key === "Enter" && down) fireEvent.click(button, { detail: 0 });
    const up = fireEvent.keyUp(button, { key });
    if (key === " " && down && up) fireEvent.click(button, { detail: 0 });
    expect(undo).toHaveBeenCalledTimes(1);
  });
});

describe("对话框开着时让到顶部（toast.css）", () => {
  /** toast.css 里让位那条规则的选择器，照原文取，免得样式和这里各认各的。 */
  const yielded = css.match(/^(body:has\(.*\)) \.k-toasts \{/m)?.[1];
  const stepsAside = () => document.querySelector(`${yielded} .k-toasts`) !== null;

  function Screen({ open, nested = false }: { open: boolean; nested?: boolean }) {
    return (
      <>
        <Grab />
        <DialogShell open={open} onOpenChange={() => {}} purpose="form" title="从 Eagle 导入">
          <DialogShell open={nested} onOpenChange={() => {}} purpose="form" title="新建图库">
            名称
          </DialogShell>
        </DialogShell>
      </>
    );
  }

  it("对话框打开就让开，叠着第二层时也一样，关上就回去", async () => {
    expect(yielded).toBeTruthy();
    const { rerender } = render(<Screen open={false} />);
    act(() => {
      api!.show({ title: "4 个旧名称待确认", timeout: 0 });
    });
    await screen.findByText("4 个旧名称待确认");
    expect(stepsAside()).toBe(false);
    rerender(<Screen open />);
    await screen.findByText("从 Eagle 导入");
    expect(stepsAside()).toBe(true);
    rerender(<Screen open nested />);
    await screen.findByText("新建图库");
    expect(stepsAside()).toBe(true);
    rerender(<Screen open={false} />);
    await waitFor(() => expect(stepsAside()).toBe(false));
  });

  it("正在退场的对话框和它留下的副本不算开着", async () => {
    render(<Screen open />);
    act(() => {
      api!.show({ title: "已保存", timeout: 0 });
    });
    await screen.findByText("已保存");
    expect(stepsAside()).toBe(true);
    const dialog = document.querySelector<HTMLElement>(".k-dialog")!;
    dialog.setAttribute("data-ending-style", "");
    expect(stepsAside()).toBe(false);
    dialog.removeAttribute("data-ending-style");
    dialog.classList.add("is-k-ghost");
    expect(stepsAside()).toBe(false);
  });

  it("菜单与别的浮层不算对话框", async () => {
    render(
      <>
        <Grab />
        <div data-base-ui-portal="">
          <div role="dialog" className="k-popup" />
        </div>
      </>,
      { container: document.body },
    );
    act(() => {
      api!.show({ title: "已保存", timeout: 0 });
    });
    await screen.findByText("已保存");
    expect(stepsAside()).toBe(false);
  });
});

it("折叠宽度的锚点在旧提示之前，关闭后移交给下一个可见提示", async () => {
  render(<Grab />);
  let id = "";
  act(() => {
    api!.show({ title: "第一条", timeout: 0 });
    id = api!.show({ title: "第二条", timeout: 0 });
  });
  const first = (await screen.findByText("第一条")).closest(".k-toast")!;
  const second = (await screen.findByText("第二条")).closest(".k-toast")!;
  expect(second.hasAttribute("data-front")).toBe(true);
  expect(first.matches(".k-toast[data-front] ~ .k-toast")).toBe(true);
  act(() => api!.close(id));
  await waitFor(() => expect(first.hasAttribute("data-front")).toBe(true));
});

it("keeps focused toast Escape local and lets the IME cancel composition first", async () => {
  render(<Grab />);
  act(() => {
    api!.error("offline");
  });
  const toast = (await screen.findByText("offline")).closest<HTMLElement>(".k-toast")!;
  act(() => toast.focus());
  const outer = vi.fn();
  document.addEventListener("keydown", outer);
  try {
    expect(fireEvent.keyDown(toast, { key: "Escape", keyCode: 229 })).toBe(true);
    expect(toast.hasAttribute("data-ending-style")).toBe(false);
    fireEvent.keyDown(toast, { key: "Escape" });
    expect(outer).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("offline")).toBeNull());
  } finally {
    document.removeEventListener("keydown", outer);
  }
});
