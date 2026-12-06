; 用生产安装器同一组宏检查维护页选择怎样调用旧卸载器。
; check-installer.ps1 用 /DVERSION_COMPARE、/DRADIO_STATE 与 /DPASSIVE_MODE 编译三份：手动升级、同版本卸载、被动同版本重装。
Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "maintenance-harness.exe"

!include LogicLib.nsh

!ifndef PASSIVE_MODE
  !define PASSIVE_MODE 0
!endif

!define MANUPRODUCTKEY "Software\KinshokoInstallerArgsTest"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\KinshokoInstallerArgsTest"
!include "${KINSHOKO_HOOKS}"

Var PassiveMode
Var ReinstallAction

Section
  SetShellVarContext current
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
