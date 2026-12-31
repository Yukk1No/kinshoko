import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { AlertDialog, DialogShell } from "./DialogShell";
import { installDialogOrigin } from "./dialogOrigin";
import { Select } from "./Select";

function pressBackdrop() {
  const backdrop = document.querySelector<HTMLElement>(".k-backdrop");
  if (!backdrop) throw new Error("没有遮罩");
  fireEvent.click(backdrop, { button: 0 });
}

function AlertSample({
  onOpenChange = () => {},
  busy = false,
}: {
  onOpenChange?: (open: boolean) => void;
  busy?: boolean;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      open
      busy={busy}
      onOpenChange={onOpenChange}
      title="永久删除"
      description="删除后不能恢复。"
      cancelRef={cancel}
      footer={
        <>
          <button ref={cancel} type="button">
            取消
          </button>
          <button type="button">删除</button>
        </>
      }
    />
  );
}

describe("DialogShell", () => {
  it("info 对话框默认有右上角关闭，初始焦点落在不画环的容器上", async () => {
    const onOpenChange = vi.fn();
    render(
      <DialogShell open purpose="info" title="说明" closeLabel="关闭" onOpenChange={onOpenChange}>
        <button type="button">字段</button>
      </DialogShell>,
    );
    const dialog = await screen.findByRole("dialog", { name: "说明" });
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "字段" }));
    pressBackdrop();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("关闭叉用 Kubai 线性图标，悬停触发挂在按钮上", async () => {
    render(
      <DialogShell open purpose="info" title="说明" closeLabel="关闭" onOpenChange={() => {}}>
        内容
      </DialogShell>,
    );
    const close = await screen.findByRole("button", { name: "关闭" });
    const icon = close.querySelector("svg");
    expect(close.hasAttribute("data-kubai-trigger")).toBe(true);
    expect(icon?.classList.contains("kubai-icon-x-small")).toBe(true);
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
  });

  it("form 对话框默认没有右上角关闭；Esc 仍可取消", async () => {
    const onOpenChange = vi.fn();
    render(
      <DialogShell open purpose="form" title="保存位置" onOpenChange={onOpenChange}>
        <button type="button">字段</button>
      </DialogShell>,
    );
    await screen.findByRole("dialog", { name: "保存位置" });
    expect(screen.queryByRole("button", { name: "关闭" })).toBeNull();
    pressBackdrop();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("required 对话框拦截 Esc，必须明确响应", async () => {
    const onOpenChange = vi.fn();
    render(
      <DialogShell open purpose="required" title="必须选择" onOpenChange={onOpenChange}>
        内容
      </DialogShell>,
    );
    await screen.findByRole("dialog", { name: "必须选择" });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "必须选择" })).toBeTruthy();
  });

  it("正文总在滚动区里，标题、说明和底栏在滚动区外", async () => {
    render(
      <DialogShell
        open
        purpose="form"
        title="恢复图库"
        description="说明"
        onOpenChange={() => {}}
        footer={<button type="button">恢复</button>}
      >
        <p>内容</p>
      </DialogShell>,
    );
    const dialog = await screen.findByRole("dialog", { name: "恢复图库" });
    const body = dialog.querySelector(".k-dialog-body");
    // 正文是滚动区（src/ui/ScrollArea.tsx）的视口：外框直接挂在对话框上，细滑块在对话框的内边距里。
    const area = body?.parentElement;
    expect(area?.classList).toContain("k-dialog-body-area");
    expect(area?.dataset.lane).toBe("inset");
    expect(area?.parentElement).toBe(dialog);
    expect(area?.querySelector(":scope > .k-scrollbar")?.getAttribute("aria-hidden")).toBe("true");
    expect(body?.textContent).toBe("内容");
    expect(body?.classList.contains("k-dialog-height")).toBe(false);
    const head = dialog.querySelector(".k-dialog-head");
    expect(head?.parentElement).toBe(dialog);
    expect(head?.textContent).toBe("恢复图库说明");
    expect(screen.getByRole("button", { name: "恢复" }).closest(".k-dialog-foot")?.parentElement).toBe(dialog);
  });

  it("永久删除的警告、预览和图库选择共用滚动正文，标题和操作留在外面", async () => {
    function Sample() {
      const cancel = useRef<HTMLButtonElement>(null);
      return (
        <AlertDialog
          open
          onOpenChange={() => {}}
          title="永久删除"
          description="删除后不能恢复。"
          cancelRef={cancel}
          footer={
            <>
              <button type="button" ref={cancel}>
                取消
              </button>
              <button type="button">确认删除</button>
            </>
          }
        >
          <div className="insp-strip" />
          <input type="checkbox" aria-label="图库" />
        </AlertDialog>
      );
    }
    render(<Sample />);
    const dialog = await screen.findByRole("alertdialog", { name: "永久删除", description: "删除后不能恢复。" });
    const body = dialog.querySelector(".k-dialog-body[data-k-scroll-viewport]");
    expect(body?.firstElementChild).toBe(screen.getByText("删除后不能恢复。"));
    expect(body?.querySelector(".insp-strip")).toBeTruthy();
    expect(body?.contains(screen.getByRole("checkbox"))).toBe(true);
    expect(dialog.querySelector(":scope > .k-dialog-head")?.textContent).toBe("永久删除");
    expect(dialog.querySelectorAll(":scope > .k-dialog-foot button")).toHaveLength(2);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "取消" })));
  });

  it("提醒对话框用同一套头部、正文与底栏", async () => {
    function Sample() {
      const cancel = useRef<HTMLButtonElement>(null);
      return (
        <AlertDialog
          open
          onOpenChange={() => {}}
          title="永久删除"
          cancelRef={cancel}
          footer={
            <button ref={cancel} type="button">
              取消
            </button>
          }
        >
          <p>内容</p>
        </AlertDialog>
      );
    }
    render(<Sample />);
    const dialog = await screen.findByRole("alertdialog", { name: "永久删除" });
    expect(dialog.querySelector(":scope > .k-dialog-head")?.textContent).toBe("永久删除");
    expect(dialog.querySelector(":scope > .k-dialog-body-area > .k-dialog-body")?.textContent).toBe("内容");
    expect(dialog.querySelector(":scope > .k-dialog-foot")).toBeTruthy();
  });

  it("autoHeight 时正文滚动区本身就是 DialogHeight，不再套一层", async () => {
    render(
      <DialogShell open purpose="form" title="向导" autoHeight onOpenChange={() => {}}>
        内容
      </DialogShell>,
    );
    const dialog = await screen.findByRole("dialog", { name: "向导" });
    const body = dialog.querySelector(":scope > .k-dialog-body-area > .k-dialog-body");
    expect(body?.classList.contains("k-dialog-height")).toBe(true);
    expect(dialog.querySelectorAll(".k-dialog-height")).toHaveLength(1);
    // 视口的标记要落在 DialogHeight 的根上：藏起系统滚动条的规则（scroll-area.css）靠它。
    expect(body?.hasAttribute("data-k-scroll-viewport")).toBe(true);
  });

  it("支持无可见标题、仅通过 aria-label 提供无障碍标题", async () => {
    render(
      <DialogShell open purpose="form" aria-label="标签的外部对应" onOpenChange={() => {}}>
        内容
      </DialogShell>,
    );
    const dialog = await screen.findByRole("dialog", { name: "标签的外部对应" });
    expect(dialog.querySelector(".k-title")).toBeNull();
    expect(dialog.getAttribute("aria-label")).toBe("标签的外部对应");
  });

  it("busy 时阻止 Esc、点遮罩与右上角关闭", async () => {
    const onOpenChange = vi.fn();
    render(
      <DialogShell open purpose="info" busy title="正在保存" closeLabel="关闭" onOpenChange={onOpenChange}>
        内容
      </DialogShell>,
    );
    await screen.findByRole("dialog", { name: "正在保存" });
    const closeButton = screen.getByRole("button", { name: "关闭" });
    expect(closeButton.hasAttribute("disabled")).toBe(true);
    pressBackdrop();
    fireEvent.click(closeButton);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "正在保存" })).toBeTruthy();
  });

  it("form 对话框在 busy 时拦截 Esc，解除 busy 后恢复可关闭", async () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <DialogShell open purpose="form" busy title="保存位置" onOpenChange={onOpenChange}>
        内容
      </DialogShell>,
    );
    await screen.findByRole("dialog", { name: "保存位置" });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onOpenChange).not.toHaveBeenCalled();

    rerender(
      <DialogShell open purpose="form" busy={false} title="保存位置" onOpenChange={onOpenChange}>
        内容
      </DialogShell>,
    );
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe("AlertDialog 骨架", () => {
  it("没有右上角关闭，初始焦点强制落在取消按钮", async () => {
    render(<AlertSample />);
    await screen.findByRole("alertdialog", { name: "永久删除" });
    expect(screen.queryByRole("button", { name: "关闭" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "取消" })));
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "删除" }));
  });

  it("Esc 仍走取消语义", async () => {
    const onOpenChange = vi.fn();
    render(<AlertSample onOpenChange={onOpenChange} />);
    await screen.findByRole("alertdialog", { name: "永久删除" });
    pressBackdrop();
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("busy 时拦截 Esc 取消", async () => {
    const onOpenChange = vi.fn();
    render(<AlertSample busy onOpenChange={onOpenChange} />);
    await screen.findByRole("alertdialog", { name: "永久删除" });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("叠在另一个对话框上时也有自己的遮罩，盖在底下那层之后", async () => {
    render(
      <DialogShell open purpose="info" title="设置" onOpenChange={() => {}}>
        <DialogShell open purpose="form" title="选择图库" onOpenChange={() => {}}>
          内容
        </DialogShell>
      </DialogShell>,
    );
    const upper = await screen.findByRole("dialog", { name: "选择图库" });
    const lower = [...document.querySelectorAll<HTMLElement>(".k-dialog")].find((d) => d !== upper)!;
    const [, dim] = document.querySelectorAll<HTMLElement>(".k-backdrop");
    expect(dim).toBeTruthy();
    expect(dim.parentElement).toBe(upper.parentElement);
    expect(lower.compareDocumentPosition(dim) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // ui-dock.css 按浮层节点的先后认出“叠在对话框上”，这里守住它依据的结构。
    expect(dim.matches(".k-dialog ~ [data-base-ui-portal] > .k-backdrop")).toBe(true);
  });
});

describe("一层一层退出", () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it("对话框里的下拉展开时，Esc 只收下拉，焦点回到触发器；再按才轮到对话框", async () => {
    const onOpenChange = vi.fn();
    render(
      <DialogShell open purpose="form" title="导入" onOpenChange={onOpenChange}>
        <Select
          label="排序"
          value="name"
          options={[
            { value: "name", label: "名称" },
            { value: "added", label: "添加时间" },
          ]}
          onChange={() => {}}
        />
      </DialogShell>,
    );
    const trigger = await screen.findByRole("combobox", { name: "排序" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const list = await screen.findByRole("listbox");
    await waitFor(() => expect(list.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: "Escape" });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("提醒对话框叠在对话框上时，Esc 只取消提醒，焦点回到打开它的按钮", async () => {
    const onOuter = vi.fn();
    function Stacked() {
      const [asking, setAsking] = useState(false);
      const cancel = useRef<HTMLButtonElement>(null);
      return (
        <DialogShell open purpose="form" title="设置" onOpenChange={onOuter}>
          <button type="button" onClick={() => setAsking(true)}>
            恢复
          </button>
          <AlertDialog
            open={asking}
            onOpenChange={setAsking}
            title="覆盖现有的设置？"
            cancelRef={cancel}
            footer={
              <button ref={cancel} type="button">
                取消
              </button>
            }
          />
        </DialogShell>
      );
    }
    render(<Stacked />);
    const opener = await screen.findByRole("button", { name: "恢复" });
    opener.focus();
    fireEvent.click(opener);
    const cancel = await screen.findByRole("button", { name: "取消" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.keyDown(cancel, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
    await settle();
    expect(onOuter).not.toHaveBeenCalled();
  });
});

it.each(["dialog", "alertdialog"])("registers an opening %s and unregisters the portal on unmount", async (role) => {
  const stop = installDialogOrigin();
  const button = document.createElement("button");
  document.body.append(button);
  button.getBoundingClientRect = () => new DOMRect(10, 20, 40, 20);
  document.documentElement.style.setProperty("--t-slow", "260ms");
  document.documentElement.style.setProperty("--t", "200ms");
  try {
    button.click();
    const view = render(
      role === "dialog" ? (
        <DialogShell open purpose="info" title="说明" onOpenChange={() => {}}>
          内容
        </DialogShell>
      ) : (
        <AlertSample />
      ),
    );
    const popup = await screen.findByRole(role);
    await waitFor(() => expect(popup.dataset.kFrom).toBe("trigger"));
    view.unmount();
    await Promise.resolve();
    expect(document.querySelector(".k-dialog.is-k-ghost")?.hasAttribute("aria-hidden")).toBe(true);
    expect(document.querySelector(".k-backdrop.is-k-ghost")).toBeTruthy();
  } finally {
    stop();
    button.remove();
    document.documentElement.style.removeProperty("--t-slow");
    document.documentElement.style.removeProperty("--t");
    for (const ghost of document.querySelectorAll(".is-k-ghost")) ghost.remove();
  }
});

it.each([{ isComposing: true }, { keyCode: 229 }])("keeps the dialog open on IME Escape %o", async (init) => {
  const change = vi.fn();
  render(
    <DialogShell open purpose="form" title="Edit" onOpenChange={change}>
      <input />
    </DialogShell>,
  );
  const input = await screen.findByRole("textbox");
  input.focus();
  fireEvent.keyDown(input, { key: "Escape", ...init });
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(change).toHaveBeenCalledExactlyOnceWith(false);
});
