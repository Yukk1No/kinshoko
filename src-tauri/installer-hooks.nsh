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
  ClearErrors
  Delete "$INSTDIR\DirectML.dll"
  IfErrors 0 directml_done
  ; Give the terminated process time to release the DLL before removing anything else.
  Sleep 500
  ClearErrors
  Delete "$INSTDIR\DirectML.dll"
  IfErrors 0 directml_done
  DetailPrint "Cannot delete $INSTDIR\DirectML.dll"
  SetErrorLevel 2
  Quit
  directml_done:
!macroend

; 生产模板与 Windows harness 共用。读取版本到 $4，安装和更新返回退出码到 $1。
!macro KINSHOKO_ENSURE_WEBVIEW2
  webview2_check:
  Call ReadWebView2Version
  ${If} $4 == ""
  ${OrIf} $4 == "0.0.0.0"
    Call InstallWebView2
  ${Else}
    ${VersionCompare} "${MINIMUMWEBVIEW2VERSION}" "$4" $R0
    ${If} $R0 <> 1
      Goto webview2_done
    ${EndIf}
    Call UpdateWebView2
  ${EndIf}

  ; 退出码为零也不能保证运行时已就绪。
  Call ReadWebView2Version
  ${If} $1 == 0
  ${AndIf} $4 != ""
    ${VersionCompare} "${MINIMUMWEBVIEW2VERSION}" "$4" $R0
    ${If} $R0 <> 1
      DetailPrint "$(webview2InstallSuccess)"
      Goto webview2_done
    ${EndIf}
  ${EndIf}

  DetailPrint "$(webview2InstallError) (pv=$4, minimum=${MINIMUMWEBVIEW2VERSION}, exit=$1)"
  ${If} $PassiveMode <> 1
  ${AndIfNot} ${Silent}
    MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL "$(webview2InstallError)" IDRETRY webview2_check
  ${EndIf}
  SetErrorLevel 2
  Quit
  webview2_done:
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
; 预检会改写 $4 和 $R1，必须先完成，再读取卸载目录和命令。
!macro KINSHOKO_EXEC_INSTALLED_UNINSTALLER ACTION
  ${If} ${ACTION} = ${KINSHOKO_REINSTALL_UNINSTALL_THEN_INSTALL}
    ; 卸载取消后维护页仍需用 $R0 判断新旧版本。
    Push $R0
    !insertmacro KINSHOKO_ENSURE_WEBVIEW2
    Pop $R0
    ClearErrors
  ${EndIf}
  ReadRegStr $4 SHCTX "${MANUPRODUCTKEY}" ""
  ReadRegStr $R1 SHCTX "${UNINSTKEY}" "UninstallString"
  ${If} ${ACTION} = ${KINSHOKO_REINSTALL_UNINSTALL_THEN_INSTALL}
    StrCpy $R1 "$R1 /UPDATE" ; preserve update-scoped state such as pixiv credentials
  ${EndIf}
  ${IfThen} $PassiveMode = 1 ${|} StrCpy $R1 "$R1 /P" ${|} ; append /P
  StrCpy $R1 "$R1 _?=$4" ; append uninstall directory
  ExecWait '$R1' $0
!macroend

; 清理时不看登记表，也不递归遍历。即使目录名属于程序，里面也能新建资料库。
; 生产卸载器与维护页 harness 共享同一组函数。$R0 是根，$0 是待检查路径，
; $1 是属性掩码（0 普通文件，16 目录，其他一律跳过），$2、$3 为临时变量。
!include FileFunc.nsh
!ifndef KINSHOKO_PREFIX
  !define KINSHOKO_PREFIX "un."
!endif

; 连父目录也检查，防止经联接点进入另一棵树。只接受本地绝对路径。
Function ${KINSHOKO_PREFIX}KCheck
  StrCpy $1 -1
  StrCpy $2 $0 2 1
  ${If} $2 != ":\"
    Return
  ${EndIf}
  StrLen $3 $0
  ${If} $3 >= 260
    Return
  ${EndIf}
  ; 从盘符向下逐段检查，遇到重解析点时连子项属性也不读取。
  StrCpy $3 3
  ${Do}
    StrCpy $2 $0 1 $3
    ${If} $2 == "\"
    ${OrIf} $2 == ""
      StrCpy $2 $0 $3
      System::Call 'kernel32::GetFileAttributesW(w r2) i.r1'
      ; INVALID_FILE_ATTRIBUTES 也带有 FILE_ATTRIBUTE_REPARSE_POINT。
      ${If} $1 & 0x400
        StrCpy $1 -1
        Return
      ${EndIf}
      ${If} $2 == $0
        IntOp $1 $1 & 0x10
        Return
      ${EndIf}
    ${EndIf}
    IntOp $3 $3 + 1
  ${Loop}
FunctionEnd

; $R1 记录本组已确认的普通文件是否删除失败（凭据重试用）。
Function ${KINSHOKO_PREFIX}KDelete
  Call ${KINSHOKO_PREFIX}KCheck
  ${If} $1 = 0
    ClearErrors
    Delete "$0"
    ${If} ${Errors}
      DetailPrint "Kinshoko cleanup failed: $0"
      StrCpy $R1 1
    ${EndIf}
  ${EndIf}
FunctionEnd

!macro KINSHOKO_FILE NAME
  StrCpy $0 "$R0\${NAME}"
  Call ${KINSHOKO_PREFIX}KDelete
!macroend

!macro KINSHOKO_EMPTY PATH
  StrCpy $0 "${PATH}"
  Call ${KINSHOKO_PREFIX}KCheck
  ${If} $1 = 16
    RMDir "$0"
  ${EndIf}
!macroend

!macro KINSHOKO_SQLITE NAME
  !insertmacro KINSHOKO_FILE "${NAME}"
  !insertmacro KINSHOKO_FILE "${NAME}-wal"
  !insertmacro KINSHOKO_FILE "${NAME}-shm"
  !insertmacro KINSHOKO_FILE "${NAME}-journal"
!macroend

!macro KINSHOKO_JSON NAME
  !insertmacro KINSHOKO_FILE "${NAME}.json"
  !insertmacro KINSHOKO_FILE "${NAME}.json.tmp"
!macroend

!macro KINSHOKO_MODEL KEY
  !insertmacro KINSHOKO_FILE "models\${KEY}\model.onnx"
  !insertmacro KINSHOKO_FILE "models\${KEY}\model.onnx.verified"
  !insertmacro KINSHOKO_FILE "models\${KEY}\model.part"
  !insertmacro KINSHOKO_FILE "models\${KEY}\model.chunked8.onnx"
  !insertmacro KINSHOKO_FILE "models\${KEY}\model.chunked8.verified"
  !insertmacro KINSHOKO_FILE "models\${KEY}\model.chunked8.part"
  !insertmacro KINSHOKO_FILE "models\${KEY}\selected_tags.csv"
  !insertmacro KINSHOKO_FILE "models\${KEY}\selected_tags.part"
  !insertmacro KINSHOKO_EMPTY "$R0\models\${KEY}"
!macroend

; 只在指定目录的第一层匹配完整文件名，# 为十进制数字，? 为小写十六进制。
; FindFirst 的通配符也可能匹配短文件名，不能直接交给 Delete。
Function ${KINSHOKO_PREFIX}KPattern
  StrCpy $0 $4
  Call ${KINSHOKO_PREFIX}KCheck
  ${If} $1 <> 16
    Return
  ${EndIf}
  FindFirst $6 $7 "$4\*"
  ${While} $7 != ""
    StrCpy $8 0
    ${Do}
      StrCpy $2 $5 1 $8
      StrCpy $3 $7 1 $8
      ${If} $2 == ""
        ${If} $3 == ""
          StrCpy $0 "$4\$7"
          Call ${KINSHOKO_PREFIX}KDelete
        ${EndIf}
        ${ExitDo}
      ${ElseIf} $2 == "#"
        System::Call 'shlwapi::StrSpnW(w r3, w "0123456789") i.r9'
        ${IfThen} $9 <> 1 ${|} ${ExitDo} ${|}
      ${ElseIf} $2 == "?"
        System::Call 'shlwapi::StrSpnW(w r3, w "0123456789abcdef") i.r9'
        ${IfThen} $9 <> 1 ${|} ${ExitDo} ${|}
      ${ElseIf} $2 S!= $3
        ${ExitDo}
      ${EndIf}
      IntOp $8 $8 + 1
    ${Loop}
    FindNext $6 $7
  ${EndWhile}
  FindClose $6
FunctionEnd

!macro KINSHOKO_PATTERN DIR PATTERN
  StrCpy $4 "${DIR}"
  StrCpy $5 "${PATTERN}"
  Call ${KINSHOKO_PREFIX}KPattern
!macroend

; WebView2 的用户数据布局不固定，仅处理能指认的文件。登录窗口既可能是
; Default，也可能是 EBWebView\Default。其他缓存、扩展和未知内容原样留下。
!macro KINSHOKO_WEBVIEW DIR
  !insertmacro KINSHOKO_SQLITE "${DIR}\Default\Cookies"
  !insertmacro KINSHOKO_SQLITE "${DIR}\Default\Network\Cookies"
  !insertmacro KINSHOKO_FILE "${DIR}\Default\Preferences"
  !insertmacro KINSHOKO_FILE "${DIR}\Local State"
  !insertmacro KINSHOKO_EMPTY "$R0\${DIR}\Default\Network"
  !insertmacro KINSHOKO_EMPTY "$R0\${DIR}\Default"
  !insertmacro KINSHOKO_EMPTY "$R0\${DIR}"
!macroend

Function ${KINSHOKO_PREFIX}KCleanData
  !define KINSHOKO_ID "????????????????????????????????"
  !insertmacro KINSHOKO_JSON settings
  !insertmacro KINSHOKO_FILE settings.broken.json
  !insertmacro KINSHOKO_JSON device
  !insertmacro KINSHOKO_FILE device.json.lock
  !insertmacro KINSHOKO_JSON interface-language
  !insertmacro KINSHOKO_JSON ui-scale
  !insertmacro KINSHOKO_JSON main-window
  !insertmacro KINSHOKO_JSON pins
  !insertmacro KINSHOKO_JSON backup
  !insertmacro KINSHOKO_FILE desk.json
  !insertmacro KINSHOKO_FILE application-settings-restore.json
  !insertmacro KINSHOKO_FILE .kinshoko-write-test
  !insertmacro KINSHOKO_FILE .migration-journal
  !insertmacro KINSHOKO_FILE MOVED.txt
  !insertmacro KINSHOKO_SQLITE tag-catalog.sqlite
  !insertmacro KINSHOKO_SQLITE workspace.sqlite
  !insertmacro KINSHOKO_SQLITE subscriptions\subscriptions.db
  !insertmacro KINSHOKO_FILE subscriptions\pixiv-follow.forget
  !insertmacro KINSHOKO_SQLITE subscriptions\browse-images\pack-v1\index.sqlite
  !insertmacro KINSHOKO_FILE subscriptions\browse-images\pack-v1\writer.lock
  !insertmacro KINSHOKO_PATTERN "$R0\subscriptions\browse-images\pack-v1" "${KINSHOKO_ID}.pack"
  !insertmacro KINSHOKO_FILE subscriptions\browse-images\purge.pending
  !insertmacro KINSHOKO_EMPTY "$R0\subscriptions\browse-images\pack-v1"
  !insertmacro KINSHOKO_EMPTY "$R0\subscriptions\browse-images"
  !insertmacro KINSHOKO_EMPTY "$R0\subscriptions"

  ; 不碰备份本体、恢复出的图库、参考组、截图或剪贴板图片。
  !insertmacro KINSHOKO_PATTERN "$R0" ".desk.json.tmp-${KINSHOKO_ID}"
  !insertmacro KINSHOKO_PATTERN "$R0" ".application-settings-restore.json.tmp-${KINSHOKO_ID}"
  !insertmacro KINSHOKO_PATTERN "$R0\reference-groups\restore-transactions" "${KINSHOKO_ID}.json"
  !insertmacro KINSHOKO_PATTERN "$R0\reference-groups\restore-transactions" "${KINSHOKO_ID}.json.tmp"
  !insertmacro KINSHOKO_EMPTY "$R0\reference-groups\restore-transactions"
  !insertmacro KINSHOKO_EMPTY "$R0\reference-groups"
  !undef KINSHOKO_ID

  !insertmacro KINSHOKO_MODEL pixai-v1.0-fp16-chunked
  !insertmacro KINSHOKO_MODEL pixai-v1.0-fp32-chunked
  !insertmacro KINSHOKO_PATTERN "$R0\models" ".import-????????-????-????-????-????????????.part"
  !insertmacro KINSHOKO_EMPTY "$R0\models"
  !insertmacro KINSHOKO_FILE logs\usage.jsonl
  !insertmacro KINSHOKO_FILE logs\usage.1.jsonl
  !insertmacro KINSHOKO_PATTERN "$R0\logs" "run-####-##-##.jsonl"
  !insertmacro KINSHOKO_PATTERN "$R0\logs" "run-####-##-##-####.jsonl"
  !insertmacro KINSHOKO_EMPTY "$R0\logs"
  !insertmacro KINSHOKO_WEBVIEW webview\EBWebView
  !insertmacro KINSHOKO_EMPTY "$R0\webview"
  !insertmacro KINSHOKO_WEBVIEW EBWebView
  !insertmacro KINSHOKO_EMPTY "$R0"
FunctionEnd

!macro KINSHOKO_CLEAN_DATA ROOT
  StrCpy $R0 "${ROOT}"
  Call ${KINSHOKO_PREFIX}KCleanData
!macroend

; 应用下次启动会对带标记的登录目录调用 remove_dir_all。只有剩下的内容
; 全是已知凭据时才能安排重试，不能把未知文件的删除推迟到下次启动。
!macro KINSHOKO_CHECK_REMAINDER DIR CHILD SECOND
  StrCpy $0 "$R0\${DIR}"
  Call ${KINSHOKO_PREFIX}KCheck
  ${If} $1 = 16
    ClearErrors
    FindFirst $6 $7 "$0\*"
    ${If} ${Errors}
      StrCpy $R1 0
    ${EndIf}
    ${While} $7 != ""
      ${If} $7 != "."
      ${AndIf} $7 != ".."
        StrCpy $0 "$R0\${DIR}\$7"
        Call ${KINSHOKO_PREFIX}KCheck
        ${If} $1 = 16
          ${If} $7 != "${CHILD}"
          ${AndIf} $7 != "${SECOND}"
            StrCpy $R1 0
          ${EndIf}
        ${ElseIf} $1 <> 0
          StrCpy $R1 0
        ${ElseIf} "${CHILD}" == "Default"
          StrCpy $R1 0
        ${ElseIf} $7 != "Cookies"
        ${AndIf} $7 != "Cookies-journal"
        ${AndIf} $7 != "Cookies-wal"
        ${AndIf} $7 != "Cookies-shm"
          StrCpy $R1 0
        ${EndIf}
      ${EndIf}
      FindNext $6 $7
    ${EndWhile}
    FindClose $6
  ${EndIf}
!macroend

; CREATE_NEW 不覆盖现有标记，也不会跟随同名链接写入目标。
!macro KINSHOKO_RETRY MARKER
  ${If} $R1 = 1
    StrCpy $0 "$R0\subscriptions\${MARKER}"
    System::Call 'kernel32::CreateFileW(w r0, i 0x40000000, i 0, p 0, i 1, i 0x80, p 0) p.r2'
    ${If} $2 <> -1
      System::Call 'kernel32::CloseHandle(p r2)'
    ${Else}
      DetailPrint "Could not create pixiv cleanup marker: $0"
    ${EndIf}
  ${Else}
    !insertmacro KINSHOKO_FILE "subscriptions\${MARKER}"
  ${EndIf}
!macroend

Function ${KINSHOKO_PREFIX}KCredentials
  StrCpy $0 "$R0\subscriptions"
  Call ${KINSHOKO_PREFIX}KCheck
  ${If} $1 <> 16
    Return
  ${EndIf}
  StrCpy $R1 0
  !insertmacro KINSHOKO_FILE subscriptions\pixiv-account.json
  !insertmacro KINSHOKO_RETRY pixiv-account.json.remove
  !insertmacro KINSHOKO_FILE subscriptions\pixiv-account.json.tmp

  StrCpy $R1 0
  !insertmacro KINSHOKO_WEBVIEW subscriptions\pixiv-webview\EBWebView
  !insertmacro KINSHOKO_WEBVIEW subscriptions\pixiv-webview
  ${If} $R1 = 1
    !insertmacro KINSHOKO_CHECK_REMAINDER subscriptions\pixiv-webview Default EBWebView
    !insertmacro KINSHOKO_CHECK_REMAINDER subscriptions\pixiv-webview\Default Network ""
    !insertmacro KINSHOKO_CHECK_REMAINDER subscriptions\pixiv-webview\Default\Network "" ""
    !insertmacro KINSHOKO_CHECK_REMAINDER subscriptions\pixiv-webview\EBWebView Default ""
    !insertmacro KINSHOKO_CHECK_REMAINDER subscriptions\pixiv-webview\EBWebView\Default Network ""
    !insertmacro KINSHOKO_CHECK_REMAINDER subscriptions\pixiv-webview\EBWebView\Default\Network "" ""
  ${EndIf}
  !insertmacro KINSHOKO_RETRY pixiv-webview.remove
FunctionEnd

!macro KINSHOKO_CREDENTIALS ROOT
  StrCpy $R0 "${ROOT}"
  Call ${KINSHOKO_PREFIX}KCredentials
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  StrCpy $0 "$INSTDIR\data.lock"
  Call ${KINSHOKO_PREFIX}KDelete
  ; 真正卸载（含 /S、/P）定点清凭据。更新保留凭据；迁移暂存不参与可选清理。
  ${If} $UpdateMode <> 1
    SetShellVarContext current
    !insertmacro KINSHOKO_CREDENTIALS "$INSTDIR\data"
    !insertmacro KINSHOKO_CREDENTIALS "$INSTDIR\data.migrating"
    !insertmacro KINSHOKO_CREDENTIALS "$APPDATA\dev.kinshoko"
    !insertmacro KINSHOKO_CREDENTIALS "$LOCALAPPDATA\dev.kinshoko"
  ${EndIf}

  ${If} $UpdateMode <> 1
  ${AndIf} $PassiveMode <> 1
  ${AndIfNot} ${Silent}
    StrCpy $0 "$INSTDIR\data"
    Call ${KINSHOKO_PREFIX}KCheck
    ${If} $1 = 16
    ${AndIf} ${Cmd} `MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "同时删除设置与打标模型？（资料库不受影响）$\r$\n$\r$\n$INSTDIR\data" /SD IDNO IDYES`
      !insertmacro KINSHOKO_CLEAN_DATA "$INSTDIR\data"
    ${EndIf}
  ${EndIf}
  RMDir "$INSTDIR"
!macroend
