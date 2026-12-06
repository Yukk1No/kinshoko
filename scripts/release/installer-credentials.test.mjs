import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const hooks = readFileSync("src-tauri/installer-hooks.nsh", "utf8");
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

describe("pixiv credential cleanup in the Windows installer", () => {
  it("gives installer-initiated uninstalls an explicit update preservation flag", () => {
    expect(config.bundle.windows.nsis.template).toBe("installer-template.nsi");
    expect(existsSync("src-tauri/installer-template.nsi")).toBe(true);
    const template = readFileSync("src-tauri/installer-template.nsi", "utf8");
    const invoke = template.match(
      /ReadRegStr \$4 SHCTX "\$\{MANUPRODUCTKEY\}" ""\s*ReadRegStr \$R1 SHCTX "\$\{UNINSTKEY\}" "UninstallString"(?<body>[\s\S]*?)ExecWait '\$R1' \$0/,
    );
    expect(invoke, "the reinstall page must invoke the existing uninstaller").toBeTruthy();
    expect(invoke.groups.body).toContain('StrCpy $R1 "$R1 /UPDATE"');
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
      String.raw`KINSHOKO_DELETE_PIXIV_FILE $INSTDIR\data\subscriptions\pixiv-account.json`,
    );
    expect(wholeDataDeletion).toBeGreaterThanOrEqual(0);
    expect(currentRootCredentialCleanup).toBeGreaterThan(wholeDataDeletion);
  });
});
