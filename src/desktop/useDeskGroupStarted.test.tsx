import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../ui/Toast";

// 空桌上开了新参考组的提示（#595）。事件与 IPC 用替身。
const ipc = vi.hoisted(() => ({
  started: vi.fn((_handler: (started: { groupId: string; previousId: string }) => void) => Promise.resolve(() => {})),
  group: vi.fn().mockResolvedValue({ group: null }),
  fold: vi.fn(() => Promise.resolve()),
}));

vi.mock("../ipc", () => ({
  onDeskGroupStarted: ipc.started,
  referenceGroup: ipc.group,
  foldIntoPrevious: ipc.fold,
}));

import { useDeskGroupStarted } from "./useDeskGroupStarted";

function Host() {
  useDeskGroupStarted();
  return null;
}

async function start(previousId: string) {
  render(
    <ToastProvider>
      <Host />
    </ToastProvider>,
  );
  await act(async () => {
    for (const [handler] of ipc.started.mock.calls) handler({ groupId: "fresh", previousId });
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("已开新参考组", () => {
  it("卸载后旧回调不再读取，迟到的退订只执行一次", async () => {
    const attached = Promise.withResolvers<() => void>();
    ipc.started.mockReturnValueOnce(attached.promise);
    const stop = vi.fn();
    const { unmount } = render(
      <ToastProvider>
        <Host />
      </ToastProvider>,
    );
    unmount();
    ipc.started.mock.calls[0][0]({ groupId: "fresh", previousId: "old" });
    attached.resolve(stop);
    await attached.promise;
    expect(stop).toHaveBeenCalledTimes(1);
    expect(ipc.group).not.toHaveBeenCalled();
  });

  it("挂接被拒后屏蔽残留回调和挂接期间已发出的读取", async () => {
    const attached = Promise.withResolvers<() => void>();
    const pending = Promise.withResolvers<unknown>();
    ipc.started.mockReturnValueOnce(attached.promise);
    ipc.group.mockReturnValueOnce(pending.promise);
    await start("old");
    await act(async () => attached.reject(new Error("listen failed")));
    await act(async () => {
      ipc.started.mock.calls[0][0]({ groupId: "fresh", previousId: "old" });
      pending.resolve({ group: { name: "旧组" } });
    });
    expect(ipc.group).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("已开新参考组")).toBeNull();
  });

  it("重新挂载后上一组才返回，只交付新监听收到的事件", async () => {
    const pending = Promise.withResolvers<unknown>();
    ipc.group.mockReturnValueOnce(pending.promise).mockResolvedValue({ group: { name: "新组" } });
    const { rerender } = render(
      <ToastProvider>
        <Host key="first" />
      </ToastProvider>,
    );
    ipc.started.mock.calls[0][0]({ groupId: "first", previousId: "old" });
    rerender(
      <ToastProvider>
        <Host key="second" />
      </ToastProvider>,
    );
    await act(async () => {
      for (const [handler] of ipc.started.mock.calls) handler({ groupId: "second", previousId: "new" });
      pending.resolve({ group: { name: "旧组" } });
    });
    expect(ipc.group.mock.calls).toEqual([["old"], ["new"]]);
    expect(screen.getAllByText("已开新参考组")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "加进「新组」" })).toBeTruthy();
  });

  it("提示里“加进「上一组」”把提示所说的新参考组并回上一组", async () => {
    ipc.group.mockResolvedValue({ group: { id: "g1", name: "头发", createdAt: 0, updatedAt: 0, members: [] } });
    await start("g1");
    expect(await screen.findByText("已开新参考组")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "加进「头发」" }));
    });
    expect(ipc.fold.mock.calls).toEqual([["fresh", "g1"]]);
  });

  it("切桌后点旧提示，仍只提交原来的两组 ID 供后端核对", async () => {
    ipc.group.mockResolvedValueOnce({ group: { name: "旧组" } }).mockResolvedValueOnce({ group: { name: "新组" } });
    await start("old");
    const action = await screen.findByRole("button", { name: "加进「旧组」" });
    await act(async () => ipc.started.mock.calls[0][0]({ groupId: "another", previousId: "fresh" }));
    fireEvent.click(action);
    expect(ipc.fold.mock.calls).toEqual([["fresh", "old"]]);
  });

  it("上一组读不出来时只提示，不带“加进”", async () => {
    ipc.group.mockRejectedValue({ code: "groupNotFound" });
    await start("gone");
    expect(await screen.findByText("已开新参考组")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^加进/ })).toBeNull();
  });
});
