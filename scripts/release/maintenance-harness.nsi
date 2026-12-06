; 用生产安装器同一组宏检查维护页选择怎样调用旧卸载器。
; check-installer.ps1 用 /DVERSION_COMPARE 与 /DRADIO_STATE 编译两份：手动升级、同版本卸载。
Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "maintenance-harness.exe"

!include LogicLib.nsh

!define MANUPRODUCTKEY "Software\KinshokoInstallerArgsTest"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KinshokoInstallerArgsTest"
!include "${KINSHOKO_HOOKS}"

Var PassiveMode
Var ReinstallAction

Section
  SetShellVarContext current
  WriteRegStr SHCTX "${MANUPRODUCTKEY}" "" "$EXEDIR"
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$EXEDIR\fake-uninstaller.exe$\""
  StrCpy $PassiveMode 0

  !insertmacro KINSHOKO_RESOLVE_REINSTALL_ACTION ${VERSION_COMPARE} ${RADIO_STATE} $ReinstallAction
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

  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "${MANUPRODUCTKEY}"
SectionEnd
