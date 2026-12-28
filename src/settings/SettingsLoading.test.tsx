import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { cssRule } from "../ui/cssRule";
import { backend, resetSettingsTest } from "./SettingsPanel.fixtures";
import { SettingsLoading } from "./SettingsLoading";
import { SettingsPanel } from "./SettingsPanel";
import mainSettingsDialog from "../shell/MainSettingsDialog.tsx?raw";
import settingsCss from "./settings.css?raw";

afterEach(resetSettingsTest);

/** 导航与右栏各一张纸，都直接放在 .k-set-body 上。 */
const papers = () =>
  [...document.querySelectorAll(".k-set-body > *")].map((el) =>
    ["k-set-nav", "k-dialog-swap"].find((name) => el.classList.contains(name)),
  );

describe("设置打开时就是两张纸", () => {
  it("读取中、读不到与读完是同一副骨架", async () => {
    let answer!: () => void;
    backend({ shell_settings: () => new Promise((_, reject) => (answer = () => reject(new Error("坏了")))) });
    render(<SettingsPanel />);
    expect((await screen.findByRole("status")).textContent).toBe("正在读取设置…");
    expect(papers()).toEqual(["k-set-nav", "k-dialog-swap"]);
    const heading = screen.getByRole("heading", { name: "设置", level: 2 });
    expect(heading.getAttribute("data-tauri-drag-region")).toBe("deep");

    answer();
    await screen.findByRole("alert");
    expect(papers()).toEqual(["k-set-nav", "k-dialog-swap"]);

    backend();
    screen.getByRole("button", { name: "重试" }).click();
    const tab = await screen.findByRole("tab", { name: "通用" });
    expect(tab.closest('[data-tauri-drag-region="deep"]')).toBeNull();
    expect(document.querySelector('.k-set-nav > h2[data-tauri-drag-region="deep"]')).toBeTruthy();
    expect(document.querySelector('.k-set-page-head[data-tauri-drag-region="deep"] > h3')).toBeTruthy();
    expect(document.querySelector(".k-set-main")?.closest("[data-tauri-drag-region]")).toBeNull();
    expect(papers()).toEqual(["k-set-nav", "k-dialog-swap"]);
  });

  it("设置页的代码还没到时，对话框里也是这副骨架", () => {
    render(<SettingsLoading />);
    expect(papers()).toEqual(["k-set-nav", "k-dialog-swap"]);
    expect(mainSettingsDialog).toMatch(/<Suspense fallback=\{<SettingsLoading \/>\}>/);
  });

  it("桌面不等内容：外框的底色不看里面有没有读完", () => {
    expect(cssRule(settingsCss, ".k-dialog.k-settings-dialog").background).toBe("var(--desk)");
    expect(settingsCss).not.toMatch(/\.k-settings-dialog:has\(/);
  });
});
