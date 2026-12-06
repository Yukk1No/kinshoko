import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const hooks = readFileSync("src-tauri/installer-hooks.nsh", "utf8");
const checkInstaller = readFileSync("scripts/release/check-installer.ps1", "utf8");
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

describe("pixiv credential cleanup in the Windows installer", () => {
  it("routes maintenance choices through shared production uninstall logic", () => {
    expect(config.bundle.windows.nsis.template).toBe("installer-template.nsi");
    expect(existsSync("src-tauri/installer-template.nsi")).toBe(true);
    const template = readFileSync("src-tauri/installer-template.nsi", "utf8");
    const leave = template.match(/Function PageLeaveReinstall(?<body>[\s\S]*?)reinst_done:/);
    expect(leave, "the reinstall page must leave through one shared decision").toBeTruthy();
    expect(leave.groups.body).toContain(
      "!insertmacro KINSHOKO_RESOLVE_REINSTALL_ACTION $R0 $R1 $PassiveMode $ReinstallAction",
    );
    expect(leave.groups.body).toContain("!insertmacro KINSHOKO_EXEC_INSTALLED_UNINSTALLER $ReinstallAction");
    expect(leave.groups.body).toMatch(
      /\$\{If\} \$ReinstallAction = \$\{KINSHOKO_REINSTALL_UNINSTALL_ONLY\}[\s\S]*?Quit/,
    );
    expect(leave.groups.body).not.toContain('StrCpy $R1 "$R1 /UPDATE"');
    expect(existsSync("scripts/release/maintenance-harness.nsi")).toBe(true);
    expect(existsSync("scripts/release/fake-uninstaller.nsi")).toBe(true);
  });

  it("targets the current root, migration staging, and both supported legacy roots", () => {
    for (const root of [
      String.raw`$INSTDIR\data`,
      String.raw`$INSTDIR\data.migrating`,
      String.raw`$APPDATA\dev.kinshoko`,
      String.raw`$LOCALAPPDATA\dev.kinshoko`,
    ]) {
      for (const artifact of ["pixiv-account.json", "pixiv-account.json.tmp", "pixiv-webview"]) {
        expect(hooks).toContain(`${root}\\subscriptions\\${artifact}`);
      }
    }
  });

  it("keeps the webview cleanup marker when the profile cannot be removed", () => {
    expect(hooks).toMatch(/ClearErrors[\s\S]*RMDir \/r/);
    expect(hooks).toMatch(/pixiv-webview\.remove/);
    expect(hooks).toMatch(
      /\$\{If\} \$\{Errors\}[\s\S]*FileOpen \$R9 "\$\{MARKER\}" w[\s\S]*\$\{Else\}[\s\S]*Delete "\$\{MARKER\}"/,
    );
  });

  it("rechecks credential cleanup after optional whole-data deletion", () => {
    const wholeDataDeletion = hooks.indexOf(String.raw`RMDir /r "$INSTDIR\data"`);
    const currentRootCredentialCleanup = hooks.indexOf(
      String.raw`KINSHOKO_DELETE_PIXIV_ACCOUNT $INSTDIR\data\subscriptions\pixiv-account.json`,
    );
    expect(wholeDataDeletion).toBeGreaterThanOrEqual(0);
    expect(currentRootCredentialCleanup).toBeGreaterThan(wholeDataDeletion);
  });

  it("leaves a pending-removal marker when the account file cannot be deleted", () => {
    expect(hooks).toContain("pixiv-account.json.remove");
    expect(checkInstaller).toContain("ExpectLockedAccount");
    expect(hooks).toMatch(
      /!macro KINSHOKO_DELETE_PIXIV_ACCOUNT PATH MARKER[\s\S]*Delete "\$\{PATH\}"[\s\S]*\$\{If\} \$\{Errors\}[\s\S]*FileOpen \$R8 "\$\{MARKER\}" w[\s\S]*\$\{Else\}[\s\S]*Delete "\$\{MARKER\}"/,
    );
  });

  it("uses Windows Shell folders for legacy-root preflight and test data", () => {
    expect(checkInstaller).toContain("Environment]::GetFolderPath");
    expect(checkInstaller).toContain("Shell 文件夹不一致");
    expect(checkInstaller).toContain("maintenance-harness.nsi");
  });
});
