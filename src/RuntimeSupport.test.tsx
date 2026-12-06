import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { RuntimeDetails, RuntimeNotice, RuntimeProvider } from "./RuntimeSupport";
import type { RuntimeProblem } from "./bindings/RuntimeProblem";
import { fakeBackend } from "./test/backend";

afterEach(() => {
  vi.restoreAllMocks();
});

const failing = () =>
  fakeBackend.typed({
    runtime_status: { webview2: "154.0.4258.62", assessment: { problems: ["decodeMissing"] } },
    open_runtime_update: null,
  });

it("reports a failed capability as one notice that opens the details and leaves browsing usable", async () => {
  failing();
  const onOpen = vi.fn();
  render(
    <RuntimeProvider>
      <RuntimeNotice hidden={false} onOpen={onOpen} />
      <button>打开参考图</button>
    </RuntimeProvider>,
  );
  const title = await screen.findByText("运行环境检查未通过");
  expect(title.closest(".k-toast")?.getAttribute("data-tone")).toBe("error");
  expect(screen.queryByText(/WebView2 版本过旧/)).toBeNull();
  expect(screen.getByRole("button", { name: "打开参考图" })).toHaveProperty("disabled", false);
  fireEvent.click(screen.getByRole("button", { name: "查看", hidden: true }));
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it("collapses the notice once a recheck passes and shows it again if the problem comes back", async () => {
  let problems: RuntimeProblem[] = ["decodeMissing"];
  fakeBackend.typed({ runtime_status: () => ({ webview2: "1", assessment: { problems } }) });
  render(
    <RuntimeProvider>
      <RuntimeNotice hidden={false} onOpen={() => {}} />
      <RuntimeDetails />
    </RuntimeProvider>,
  );
  await screen.findByText("运行环境检查未通过");
  fireEvent.click(screen.getByRole("button", { name: "知道了", hidden: true }));
  await waitFor(() => expect(screen.queryByText("运行环境检查未通过")).toBeNull());
  problems = [];
  fireEvent.click(screen.getByRole("button", { name: "检查" }));
  await screen.findByText("正常");
  problems = ["decodeMissing"];
  fireEvent.click(screen.getByRole("button", { name: "检查" }));
  expect(await screen.findByText("运行环境检查未通过")).toBeTruthy();
});

it("steps aside while settings is open, without counting as dismissed", async () => {
  failing();
  function Host() {
    const [hidden, setHidden] = useState(false);
    return (
      <>
        <RuntimeNotice hidden={hidden} onOpen={() => setHidden(true)} />
        <button onClick={() => setHidden(false)}>关闭设置</button>
      </>
    );
  }
  render(
    <RuntimeProvider>
      <Host />
    </RuntimeProvider>,
  );
  await screen.findByText("运行环境检查未通过");
  fireEvent.click(screen.getByRole("button", { name: "查看", hidden: true }));
  await waitFor(() => expect(screen.queryByText("运行环境检查未通过")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "关闭设置" }));
  expect(await screen.findByText("运行环境检查未通过")).toBeTruthy();
});

it("keeps the reason and the update action inside the settings runtime section", async () => {
  const fake = failing();
  render(
    <RuntimeProvider>
      <RuntimeDetails />
    </RuntimeProvider>,
  );
  expect((await screen.findByRole("alert")).textContent).toContain("WebView2 版本过旧");
  expect(screen.getByText("WebView2 154.0.4258.62").closest(".is-runtime-display")?.textContent).toContain("未通过");
  expect(screen.getByText("微软 WebView2 下载页")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "打开" }));
  await waitFor(() => expect(fake.calls().map((call) => call.command)).toContain("open_runtime_update"));
});

it.each([
  ["158.0.4312.75", "158.0.4312.75"],
  [null, "未查询到"],
])("keeps the runtime version (%s) beside its status in the reflowing row", async (version, display) => {
  fakeBackend.typed({ runtime_status: { webview2: version, assessment: { problems: [] } } });
  render(
    <RuntimeProvider>
      <RuntimeDetails />
    </RuntimeProvider>,
  );
  const status = await screen.findByText("正常");
  const meta = screen.getByText(`WebView2 ${display}`);
  expect(meta.parentElement).toBe(status.closest(".k-list-end"));
  expect(meta.closest(".is-runtime-display")?.textContent).toContain("图片显示");
});
