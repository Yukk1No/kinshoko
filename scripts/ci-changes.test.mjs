import { describe, expect, it } from "vitest";
import { checksFor } from "./ci-changes.mjs";

const ALL = { code: true, rust: true };

describe("CI 按改到的目录决定跑什么", () => {
  it.each([
    ["只改文档", ["docs/adr/0001-eagle-import-boundary.md", "AGENTS.md", ".claude/rules/interface.md"], [false, false]],
    ["只改前端", ["src/wall/Wall.tsx", "src/ui/ui.css", "e2e/smoke.mjs"], [true, false]],
    ["前端带文档", ["src/wall/Wall.tsx", "design/ui-system/components.md"], [true, false]],
    ["src 里的 .md 由前端测试读", ["src/i18n/locales/terms.md"], [true, false]],
  ])("%s", (_name, paths, [code, rust]) => {
    expect(checksFor(paths)).toEqual({ code, rust });
  });

  it.each([
    ["取不到改动", []],
    ["Rust", ["crates/kinshoko-core/src/session.rs"]],
    ["应用壳", ["src-tauri/tauri.conf.json"]],
    ["前端与 Rust 一起改", ["src/App.tsx", "src-tauri/src/lib.rs"]],
    ["生成的类型", ["src/bindings/AppInfo.ts"]],
    ["Rust 测试对照的前端文件", ["src/wall/thumbnailTier.ts"]],
    ["窗口页面（window_pages.rs 核对）", ["index.html"]],
    ["依赖与工作流", ["package.json", ".github/workflows/ci.yml"]],
    ["没见过的目录", ["new-place/file.txt"]],
    ["文档目录里的非 .md 文件", ["docs/validation/sample-manifest.pixiv.json"]],
  ])("%s：全跑", (_name, paths) => {
    expect(checksFor(paths)).toEqual(ALL);
  });
});
