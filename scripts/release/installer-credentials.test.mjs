import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const hooks = readFileSync("src-tauri/installer-hooks.nsh", "utf8");
const checkInstaller = readFileSync("scripts/release/check-installer.ps1", "utf8");
const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

function nsisCommands(body) {
  return body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith(";"));
}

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

  it("never recursively removes application data, including login profiles", () => {
    const template = readFileSync("src-tauri/installer-template.nsi", "utf8");
    for (const script of [hooks, template]) {
      expect(script.match(/^\s*RMDir\s+\/r\b/gim)).toBeNull();
    }
    expect(hooks).toContain(String.raw`!insertmacro KINSHOKO_CLEAN_DATA "$INSTDIR\data"`);
    for (const folder of ["$APPDATA", "$LOCALAPPDATA"]) {
      expect(template).toContain(`!insertmacro KINSHOKO_CLEAN_DATA "${folder}\\${config.identifier}"`);
    }
  });

  it("limits optional cleanup to interactive confirmation and keeps credential retries separate", () => {
    const post = hooks.slice(hooks.indexOf("!macro NSIS_HOOK_POSTUNINSTALL"));
    for (const root of [
      String.raw`$INSTDIR\data`,
      String.raw`$INSTDIR\data.migrating`,
      String.raw`$APPDATA\dev.kinshoko`,
      String.raw`$LOCALAPPDATA\dev.kinshoko`,
    ]) {
      expect(post).toContain(`!insertmacro KINSHOKO_CREDENTIALS "${root}"`);
    }
    expect(post).toMatch(
      /\$UpdateMode <> 1[\s\S]*?\$PassiveMode <> 1[\s\S]*?AndIfNot\} \$\{Silent\}[\s\S]*?IDNO IDYES[\s\S]*?KINSHOKO_CLEAN_DATA/,
    );
    expect(hooks).toContain("KINSHOKO_RETRY pixiv-account.json.remove");
    expect(hooks).toContain("KINSHOKO_RETRY pixiv-webview.remove");
    expect(checkInstaller).toContain("ExpectLockedAccount");
    expect(checkInstaller).toContain("ExpectLockedProfile");
    expect(checkInstaller).toContain("Test-DataCleanup -Work");
  });

  it("uses Windows Shell folders for legacy-root preflight and test data", () => {
    expect(checkInstaller).toContain("Environment]::GetFolderPath");
    expect(checkInstaller).toContain("Shell 文件夹不一致");
    expect(checkInstaller).toContain("maintenance-harness.nsi");
  });
});

describe("Windows installer prerequisites", () => {
  const template = readFileSync("src-tauri/installer-template.nsi", "utf8");

  it("restarts only on /R and never replays --autostart or a .ksk path on /UPDATE", () => {
    const success = template.match(/Function \.onInstSuccess([\s\S]*?)FunctionEnd/)[1];
    expect(nsisCommands(success)).toEqual([
      "${If} $PassiveMode = 1",
      "${OrIf} ${Silent}",
      '${GetOptions} $CMDLINE "/R" $R0',
      "${IfNot} ${Errors}",
      "${If} $UpdateMode = 1",
      'StrCpy $R0 ""',
      "${Else}",
      '${GetOptions} $CMDLINE "/ARGS" $R0',
      "${EndIf}",
      'nsis_tauri_utils::RunAsUser "$INSTDIR\\${MAINBINARYNAME}.exe" "$R0"',
      "${EndIf}",
      "${EndIf}",
    ]);
  });

  it("discards partial and completed WebView2 downloads without changing the installer result", () => {
    const install = template.match(/Function InstallWebView2([\s\S]*?)FunctionEnd/)[1];
    const download = install.slice(0, install.indexOf("Goto install_webview2"));
    expect(download).toContain("InitPluginsDir");
    expect(download).toContain(String.raw`StrCpy $6 "$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe"`);
    expect(download).toMatch(/NSISdl::download .*"\$6"[\s\S]*?\$\{Else\}\s+Delete "\$6"\s+DetailPrint .*\s+Return/);
    expect(install).toMatch(
      /ExecWait .*\$1\s+IfErrors 0 \+2\s+StrCpy \$1 1\s+!if .*downloadBootstrapper"\s+Delete "\$6"/,
    );
  });

  it("requires the Vite Chromium baseline even during /UPDATE", () => {
    const major = readFileSync("vite.config.ts", "utf8").match(/target: "chrome(\d+)"/)[1];
    expect(config.bundle.windows.minimumWebview2Version).toBe(major + ".0.0.0");
    expect(config.bundle.windows.webviewInstallMode.silent).toBe(true);
    const section = template.match(/Section WebView2([\s\S]*?)SectionEnd/)[1];
    expect(section.trim()).toBe("!insertmacro KINSHOKO_ENSURE_WEBVIEW2");
  });

  it("checks WebView2 only for replacement before loading the old uninstall command", () => {
    const uninstall = hooks.match(/!macro KINSHOKO_EXEC_INSTALLED_UNINSTALLER ACTION([\s\S]*?)!macroend/)[1];
    expect(nsisCommands(uninstall).slice(0, 8)).toEqual([
      "${If} ${ACTION} = ${KINSHOKO_REINSTALL_UNINSTALL_THEN_INSTALL}",
      "Push $R0",
      "!insertmacro KINSHOKO_ENSURE_WEBVIEW2",
      "Pop $R0",
      "ClearErrors",
      "${EndIf}",
      'ReadRegStr $4 SHCTX "${MANUPRODUCTKEY}" ""',
      'ReadRegStr $R1 SHCTX "${UNINSTKEY}" "UninstallString"',
    ]);
  });

  it("rejects missing, outdated and failed WebView2 repairs without unattended prompts", () => {
    const gate = hooks.match(/!macro KINSHOKO_ENSURE_WEBVIEW2([\s\S]*?)!macroend/)?.[1];
    expect(gate).toMatch(
      /Call ReadWebView2Version[\s\S]*?Call InstallWebView2[\s\S]*?Call UpdateWebView2[\s\S]*?Call ReadWebView2Version/,
    );
    expect(gate).toMatch(/\$PassiveMode <> 1\s+\$\{AndIfNot\} \$\{Silent\}\s+MessageBox/);
    expect(gate).toMatch(/SetErrorLevel 2\s+Quit/);
    expect(gate).not.toContain("IGNORE");
    const update = template.match(/Function UpdateWebView2([\s\S]*?)FunctionEnd/)[1];
    expect(update).toMatch(/\$R1 == ""\s+StrCpy \$1 1\s+Return/);
    expect(update).toMatch(/ExecWait .*\/silent/);
    expect(checkInstaller).toContain("Test-WebView2 -Work");
  });

  it("leaves DirectML intact on process-check abort and reports failed deletion", () => {
    const uninstall = template.match(/Section Uninstall([\s\S]*?)SectionEnd/)[1];
    const check = uninstall.indexOf("!insertmacro CheckIfAppIsRunning");
    expect(check).toBeGreaterThanOrEqual(0);
    expect(uninstall.indexOf("!insertmacro NSIS_HOOK_PREUNINSTALL")).toBeGreaterThan(check);
    expect(uninstall.slice(0, check)).not.toContain("DirectML.dll");
    const cleanup = hooks.match(/!macro NSIS_HOOK_PREUNINSTALL([\s\S]*?)!macroend/)[1];
    expect(cleanup).toMatch(
      /Delete .*DirectML\.dll[\s\S]*?IfErrors[\s\S]*?DetailPrint .*DirectML\.dll[\s\S]*?SetErrorLevel 2\s+Quit/,
    );
  });
});
