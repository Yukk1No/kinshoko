; 用生产安装器同一组宏检查维护页选择怎样调用旧卸载器。
; check-installer.ps1 用 /DVERSION_COMPARE、/DRADIO_STATE 与 /DPASSIVE_MODE 编译三份：手动升级、同版本卸载、被动同版本重装。
Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "maintenance-harness.exe"

!include LogicLib.nsh
!include WordFunc.nsh

!ifndef PASSIVE_MODE
  !define PASSIVE_MODE 0
!endif

!define MANUPRODUCTKEY "Software\KinshokoInstallerArgsTest"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KinshokoInstallerArgsTest"
!define KINSHOKO_PREFIX ""
!include "${KINSHOKO_HOOKS}"

Var PassiveMode
Var ReinstallAction

; 只替换注册表和外部进程，不改 CI 主机的 WebView2。
!define MINIMUMWEBVIEW2VERSION "131.0.0.0"
LangString webview2InstallSuccess 1033 "OK"
LangString webview2InstallError 1033 "Failed"
Var VersionOption

Function ReadWebView2Version
  ${GetOptions} $CMDLINE $VersionOption $4
  StrCpy $VersionOption "/AFTER="
FunctionEnd

Function InstallWebView2
  FileOpen $9 "$EXEDIR\webview-action.txt" w
  FileWrite $9 "install"
  FileClose $9
  ${GetOptions} $CMDLINE "/EXIT=" $1
FunctionEnd

Function UpdateWebView2
  FileOpen $9 "$EXEDIR\webview-action.txt" w
  FileWrite $9 "update"
  FileClose $9
  ${GetOptions} $CMDLINE "/EXIT=" $1
FunctionEnd

Section
  SetShellVarContext current
  ${GetOptions} $CMDLINE "/WEBVIEW2" $0
  ${IfNot} ${Errors}
    StrCpy $PassiveMode ${PASSIVE_MODE}
    StrCpy $VersionOption "/BEFORE="
    !insertmacro KINSHOKO_ENSURE_WEBVIEW2
    SetErrorLevel 0
    Quit
  ${EndIf}

  ${GetParameters} $0
  ${If} $0 == "/CLEAN"
    !insertmacro KINSHOKO_CREDENTIALS "$EXEDIR\data"
    !insertmacro KINSHOKO_CLEAN_DATA "$EXEDIR\data"
    !insertmacro KINSHOKO_CLEAN_DATA "$EXEDIR\roaming\dev.kinshoko"
    !insertmacro KINSHOKO_CLEAN_DATA "$EXEDIR\local\dev.kinshoko"
    !insertmacro KINSHOKO_CLEAN_DATA "$EXEDIR\only-settings"
    !insertmacro KINSHOKO_CLEAN_DATA "$EXEDIR\linked-root"
    SetErrorLevel 0
    Quit
  ${EndIf}

  WriteRegStr SHCTX "${MANUPRODUCTKEY}" "" "$EXEDIR"
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$EXEDIR\fake-uninstaller.exe$\""
  StrCpy $PassiveMode ${PASSIVE_MODE}

  !insertmacro KINSHOKO_RESOLVE_REINSTALL_ACTION ${VERSION_COMPARE} ${RADIO_STATE} $PassiveMode $ReinstallAction
  FileOpen $R9 "$EXEDIR\maintenance-action.txt" w
  ${If} ${Errors}
    SetErrorLevel 2
    Quit
  ${EndIf}
  FileWrite $R9 $ReinstallAction
  FileClose $R9

  ${If} $ReinstallAction <> ${KINSHOKO_REINSTALL_CONTINUE}
    !insertmacro KINSHOKO_EXEC_INSTALLED_UNINSTALLER $ReinstallAction
  ${EndIf}

  ; 与生产模板一致：同版本交互式“卸载应用”是真正卸载，成功后安装器退出，不再继续安装。
  ${If} $ReinstallAction = ${KINSHOKO_REINSTALL_UNINSTALL_ONLY}
    SetErrorLevel 0
    Quit
  ${EndIf}
  FileOpen $R9 "$EXEDIR\maintenance-continued.txt" w
  ${If} ${Errors}
    SetErrorLevel 2
    Quit
  ${EndIf}
  FileWrite $R9 "continued"
  FileClose $R9

  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "${MANUPRODUCTKEY}"
SectionEnd
