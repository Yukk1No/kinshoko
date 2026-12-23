import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SettingsGroup, SettingsRow, SettingsSubpage } from "./SettingsList";
import { Switch } from "./Switch";
import settings from "../settings/settings.css?raw";
import { flatCss } from "../test/flatCss";

afterEach(cleanup);

// 补充说明不只在鼠标悬停时可见：读屏软件经 aria-describedby 读到，键盘聚焦到控件时显示在名称下方。
it("行的补充说明挂到这一行的控件上", () => {
  render(
    <ul>
      <SettingsRow title="安全范围" hint="开启后遮住标为敏感和成人的图">
        <button type="button">开</button>
      </SettingsRow>
    </ul>,
  );
  const control = screen.getByRole("button", { name: "开" });
  const ids = control.getAttribute("aria-describedby")!.split(" ");
  expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain("开启后遮住标为敏感和成人的图");
});

it("行下方的控件（例如备份的文件输入与按钮）同样读到补充说明", () => {
  render(
    <ul>
      <SettingsRow title="偏好备份" hint="只备份本设备的偏好，不含图库" below={<button type="button">导出</button>} />
    </ul>,
  );
  const ids = screen.getByRole("button", { name: "导出" }).getAttribute("aria-describedby")!.split(" ");
  expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain("只备份本设备的偏好，不含图库");
});

it("键盘聚焦到这一行的控件时显示补充说明", () => {
  expect(flatCss(settings)).toMatch(
    /\.k-set-row:has\(:focus-visible\) \.k-list-text > \.k-description \{ display: block; \}/,
  );
});

// 只有一组的页面不显示组名（会和页面标题重复），只作无障碍名称；整组的说明放进组的容器里。
it("一组设置默认不显示组名，说明和行在同一个容器里", () => {
  const { container } = render(
    <SettingsGroup label="图库" note="恢复不改当前设置。">
      <SettingsRow title="备份位置" />
    </SettingsGroup>,
  );
  expect(container.querySelector("h4")).toBeNull();
  const list = screen.getByRole("list", { name: "图库" });
  const group = list.parentElement!;
  expect(group.classList.contains("k-set-group")).toBe(true);
  expect(group.querySelector(".k-description")?.textContent).toBe("恢复不改当前设置。");
});

// 一页有几组时用微标题分开：写在托盘外的纸底上，同时是这组的无障碍名称，不进标题层级。
it("要分组时显示微标题，读屏与看到的是同一个名字", () => {
  const { container } = render(
    <SettingsGroup label="自动备份" showLabel>
      <SettingsRow title="备份位置" />
    </SettingsGroup>,
  );
  const list = screen.getByRole("list", { name: "自动备份" });
  const label = container.querySelector(".k-section-label")!;
  expect(label.textContent).toBe("自动备份");
  expect(list.getAttribute("aria-labelledby")).toBe(label.id);
  expect(list.contains(label)).toBe(false);
  expect(container.querySelector("h4")).toBeNull();
});

// 整行都是开关的热区；行里还有别的控件时只认开关自己。
it("只有一个开关的行，点行里任何地方都切换一次", () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <ul>
      <SettingsRow title="开机启动">
        <Switch label="开机启动" checked={false} onCheckedChange={onChange} />
      </SettingsRow>
    </ul>,
  );
  fireEvent.click(screen.getByText("开机启动"));
  expect(onChange).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("switch"));
  expect(onChange).toHaveBeenCalledTimes(2);
  rerender(
    <ul>
      <SettingsRow title="开机启动">
        <button type="button">更换</button>
        <Switch label="开机启动" checked={false} onCheckedChange={onChange} />
      </SettingsRow>
    </ul>,
  );
  fireEvent.click(screen.getByText("开机启动"));
  expect(onChange).toHaveBeenCalledTimes(2);
});

// #310：行下方的内容出现时展开、消失时收起；没有过渡可等（减弱动效）时立刻卸掉，不留看不见的控件。
it("行下方的内容消失后不留在页面里", () => {
  const { rerender } = render(
    <ul>
      <SettingsRow title="状态" below={<progress aria-label="下载进度" />} />
    </ul>,
  );
  expect(screen.getByLabelText("下载进度").closest(".k-set-row-below")?.hasAttribute("data-open")).toBe(true);
  rerender(
    <ul>
      <SettingsRow title="状态" />
    </ul>,
  );
  expect(screen.queryByLabelText("下载进度")).toBeNull();
});

it("二级页的标题、正文与底栏在同一个滚动区里：窗口很矮时一起滚，用自绘滑块", () => {
  render(
    <SettingsSubpage title="恢复图库" back="返回备份" onBack={() => {}} footer={<button type="button">恢复</button>}>
      <p>正文</p>
    </SettingsSubpage>,
  );
  const page = screen.getByRole("region", { name: "恢复图库" });
  expect(page.hasAttribute("data-k-scroll-viewport")).toBe(true);
  expect(page.contains(screen.getByRole("button", { name: "恢复" }))).toBe(true);
});
