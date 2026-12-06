; 安装器维护页参数检查的假卸载器：只把收到的完整命令行写进日志，不碰系统。
Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "fake-uninstaller.exe"

!include LogicLib.nsh

Section
  FileOpen $R1 "$EXEDIR\uninstaller-args.txt" w
  ${If} ${Errors}
    SetErrorLevel 2
    Quit
  ${EndIf}
  FileWrite $R1 "$CMDLINE"
  FileClose $R1
SectionEnd
