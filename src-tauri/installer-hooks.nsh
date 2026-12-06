; Kinshoko 的 NSIS 安装包钩子（#70），由 tauri.conf.json 的 bundle.windows.nsis.installerHooks 引入。
;
; 打标子进程（同一个 exe 的 `tagger` 子命令，#52）经 ONNX Runtime 用 DirectML 推理，
; DirectML.dll 必须放在 kinshoko.exe 旁边。cargo 构建时 ort 把它复制到 target/release/；
; 打包发生在构建之后，所以这里在安装时复制，而不是放进 bundle.resources（那会让没有先做
; release 构建的 cargo check／clippy 因为找不到文件而失败）。

; 在引入时记下本文件所在目录（src-tauri）；宏展开时 __FILEDIR__ 已是生成的安装脚本目录。
!define KINSHOKO_HOOKS_DIR "${__FILEDIR__}"

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR"
  File "${KINSHOKO_HOOKS_DIR}\..\target\release\DirectML.dll"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$INSTDIR\DirectML.dll"
!macroend

; 维护页的动作：继续安装、为继续安装先卸载、只卸载。安装器模板与动态检查 harness 共用同一段逻辑，
; 免得测试复制一套分支而漏掉生产分支的变化。
!define KINSHOKO_REINSTALL_CONTINUE 0
!define KINSHOKO_REINSTALL_UNINSTALL_THEN_INSTALL 1
!define KINSHOKO_REINSTALL_UNINSTALL_ONLY 2

; 输入是上游模板里的版本比较结果（0 同版本、1 升级、-1 降级）、维护页单选状态（1 第一项）与被动模式。
; 被动模式不创建单选控件，读到的状态不能当成用户选择了“卸载应用”；同版本按上游重装语义先卸载再继续安装。
!macro KINSHOKO_RESOLVE_REINSTALL_ACTION VERSION_COMPARE RADIO_STATE PASSIVE_MODE ACTION
  StrCpy ${ACTION} ${KINSHOKO_REINSTALL_CONTINUE}
  ${If} ${VERSION_COMPARE} = 0
    ${If} ${PASSIVE_MODE} = 1
      StrCpy ${ACTION} ${KINSHOKO_REINSTALL_UNINSTALL_THEN_INSTALL}
    ${ElseIf} ${RADIO_STATE} <> 1
      StrCpy ${ACTION} ${KINSHOKO_REINSTALL_UNINSTALL_ONLY}
    ${EndIf}
  ${ElseIf} ${VERSION_COMPARE} = 1
    ${If} ${RADIO_STATE} = 1
      StrCpy ${ACTION} ${KINSHOKO_REINSTALL_UNINSTALL_THEN_INSTALL}
    ${EndIf}
  ${ElseIf} ${VERSION_COMPARE} = -1
    ${If} ${RADIO_STATE} = 1
      StrCpy ${ACTION} ${KINSHOKO_REINSTALL_UNINSTALL_THEN_INSTALL}
    ${EndIf}
  ${EndIf}
!macroend

; 调用注册表里的旧卸载器。只有“为继续安装先卸载”才传 /UPDATE；同版本维护页里的“卸载应用”
; 是真正卸载，不传保留标志，成功后安装器直接退出（模板里判断同一个 ACTION）。
!macro KINSHOKO_EXEC_INSTALLED_UNINSTALLER ACTION
  ReadRegStr $4 SHCTX "${MANUPRODUCTKEY}" ""
  ReadRegStr $R1 SHCTX "${UNINSTKEY}" "UninstallString"
  ${If} ${ACTION} = ${KINSHOKO_REINSTALL_UNINSTALL_THEN_INSTALL}
    StrCpy $R1 "$R1 /UPDATE" ; preserve update-scoped state such as pixiv credentials
  ${EndIf}
  ${IfThen} $PassiveMode = 1 ${|} StrCpy $R1 "$R1 /P" ${|} ; append /P
  StrCpy $R1 "$R1 _?=$4" ; append uninstall directory
  ExecWait '$R1' $0
!macroend

; 凭据文件删除失败时不编造成成功：至少写进卸载日志，文件本身留在原处。
!macro KINSHOKO_DELETE_PIXIV_FILE PATH
  ClearErrors
  Delete "${PATH}"
  ${If} ${Errors}
    DetailPrint "pixiv credential cleanup failed: ${PATH}"
  ${EndIf}
!macroend

; 账号主文件持有时 Delete 会失败。只留下日志会让重装重新采用它，所以失败时写入待删标记；
; 启动读取账号前先消费这个标记，删不掉就按未登录处理并下次再试。删除成功或文件本来就不在时清掉旧标记。
!macro KINSHOKO_DELETE_PIXIV_ACCOUNT PATH MARKER
  ClearErrors
  Delete "${PATH}"
  ${If} ${Errors}
    DetailPrint "pixiv credential cleanup failed: ${PATH}"
    ClearErrors
    FileOpen $R8 "${MARKER}" w
    ${If} ${Errors}
      DetailPrint "pixiv credential removal marker could not be written: ${MARKER}"
    ${Else}
      FileClose $R8
    ${EndIf}
  ${Else}
    Delete "${MARKER}"
  ${EndIf}
!macroend

; pixiv 登录窗口的专用 WebView2 profile。删不掉（常见原因是 WebView2 句柄还没放）时保留或重建
; 重试标记；只有删除成功或本来就不在时才清掉标记，不能丢掉唯一的重试状态。
!macro KINSHOKO_CLEAN_PIXIV_PROFILE PROFILE MARKER
  ClearErrors
  RMDir /r "${PROFILE}"
  ${If} ${Errors}
    DetailPrint "pixiv login profile cleanup failed: ${PROFILE}"
    ClearErrors
    FileOpen $R9 "${MARKER}" w
    ${If} ${Errors}
      DetailPrint "pixiv login profile cleanup marker could not be written: ${MARKER}"
    ${Else}
      FileClose $R9
    ${EndIf}
  ${Else}
    Delete "${MARKER}"
  ${EndIf}
!macroend

; 数据根目录（#145，ADR-0009）：设置、打标模型等程序数据在 $INSTDIR\data。
; Tauri 的卸载模板只逐个删除自己装的文件，最后 RMDir "$INSTDIR" 不带 /r，不会连带删掉 data。
; 自动更新（/UPDATE）、静默（/S）与被动（/P）卸载一律保留程序数据；pixiv 登录凭据例外，真正卸载时定点删掉。交互式卸载问一次，默认“否”；
; 确认页上 Tauri 自带的“删除应用数据”勾选框只管旧版本的 %APPDATA%／%LOCALAPPDATA% 目录。
; 真正卸载还要覆盖迁移失败时仍在使用的两个旧根，以及属于本安装、可能留在 data.migrating 的凭据。定点清理放在可选的整棵 data 删除之后：
; profile 被占用而重建的重试标记不会再被那一步删掉。
; 手动运行新版安装包并选“先卸载再安装”时，Kinshoko 的定制模板会显式转发 /UPDATE；那不是真正卸载，凭据保留。
!macro NSIS_HOOK_POSTUNINSTALL
  ; 实例锁（data 旁边的 data.lock），程序已退出，删掉它好让 RMDir "$INSTDIR" 能成功。
  Delete "$INSTDIR\data.lock"
  ${If} $UpdateMode <> 1
  ${AndIf} $PassiveMode <> 1
  ${AndIfNot} ${Silent}
  ${AndIf} ${FileExists} "$INSTDIR\data\*.*"
    ${If} ${Cmd} `MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "同时删除设置与打标模型？（资料库不受影响）$\r$\n$\r$\n$INSTDIR\data" /SD IDNO IDYES`
      RMDir /r "$INSTDIR\data"
    ${EndIf}
  ${EndIf}

  ${If} $UpdateMode <> 1
    SetShellVarContext current

    !insertmacro KINSHOKO_DELETE_PIXIV_ACCOUNT $INSTDIR\data\subscriptions\pixiv-account.json $INSTDIR\data\subscriptions\pixiv-account.json.remove
    !insertmacro KINSHOKO_DELETE_PIXIV_FILE $INSTDIR\data\subscriptions\pixiv-account.json.tmp
    !insertmacro KINSHOKO_CLEAN_PIXIV_PROFILE $INSTDIR\data\subscriptions\pixiv-webview $INSTDIR\data\subscriptions\pixiv-webview.remove

    !insertmacro KINSHOKO_DELETE_PIXIV_ACCOUNT $INSTDIR\data.migrating\subscriptions\pixiv-account.json $INSTDIR\data.migrating\subscriptions\pixiv-account.json.remove
    !insertmacro KINSHOKO_DELETE_PIXIV_FILE $INSTDIR\data.migrating\subscriptions\pixiv-account.json.tmp
    !insertmacro KINSHOKO_CLEAN_PIXIV_PROFILE $INSTDIR\data.migrating\subscriptions\pixiv-webview $INSTDIR\data.migrating\subscriptions\pixiv-webview.remove

    !insertmacro KINSHOKO_DELETE_PIXIV_ACCOUNT $APPDATA\dev.kinshoko\subscriptions\pixiv-account.json $APPDATA\dev.kinshoko\subscriptions\pixiv-account.json.remove
    !insertmacro KINSHOKO_DELETE_PIXIV_FILE $APPDATA\dev.kinshoko\subscriptions\pixiv-account.json.tmp
    !insertmacro KINSHOKO_CLEAN_PIXIV_PROFILE $APPDATA\dev.kinshoko\subscriptions\pixiv-webview $APPDATA\dev.kinshoko\subscriptions\pixiv-webview.remove

    !insertmacro KINSHOKO_DELETE_PIXIV_ACCOUNT $LOCALAPPDATA\dev.kinshoko\subscriptions\pixiv-account.json $LOCALAPPDATA\dev.kinshoko\subscriptions\pixiv-account.json.remove
    !insertmacro KINSHOKO_DELETE_PIXIV_FILE $LOCALAPPDATA\dev.kinshoko\subscriptions\pixiv-account.json.tmp
    !insertmacro KINSHOKO_CLEAN_PIXIV_PROFILE $LOCALAPPDATA\dev.kinshoko\subscriptions\pixiv-webview $LOCALAPPDATA\dev.kinshoko\subscriptions\pixiv-webview.remove
  ${EndIf}
  RMDir "$INSTDIR"
!macroend
