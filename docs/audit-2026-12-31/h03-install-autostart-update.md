# H03 · Windows 安装、自启与更新生命周期

基线 `origin/main` 的 `c4b4cb0b27ad2cf9302c26cc109f110b93df9025`。第 1 项在 Linux 以真实设置页和模拟 IPC 复现，示例断言记录故障现状。其余为按给定条件可逐分支核对的源码结论，未在 Windows 执行。下文插件路径相对 crates.io 源包，已按 `Cargo.lock:5291-5294,5390-5393,5491-5494,5507-5510` 核对 SHA-256。代码均为建议替换片段。

## 1 · 中 · 设置页把正在下载的正式版进度挂到测试版上

**复现**　在 `src/Update.channel-switch.test.tsx:23-102` 的现有夹具后加入下例，运行 `npm run check -- Update.channel-switch`。实际只领取了 `1.0.0`，但 `2.0.0-beta.1` 所在行显示下载中。旧包验签失败时，新版本旁仍有未标明版本的旧错误。

```tsx
it("记录切换通道时下载进度归属", async () => {
  const app = await noticed({ healthy: true });
  app.openSettings();
  const row = (await screen.findByText("可以更新到 " + OLD)).closest("li")!;
  fireEvent.click(within(row).getByRole("button", { name: "安装并重启" }));
  await waitFor(() => expect(app.installed).toEqual([OLD]));
  await app.switchInSettings();
  const next = (await screen.findByText("可以更新到 " + NEW)).closest("li")!;
  expect(next.textContent).toContain("正在下载更新…");
  expect(app.installed).toEqual([OLD]);
  await app.failInstall("updateSignatureInvalid");
  expect(await screen.findByText(/更新包没有通过验证/)).toBeTruthy();
});
```

**证据**　`src-tauri/src/updater/flow.rs:127-151` 复制安装对象，切换通道只清候选。`src/Update.tsx:90-106,125-153,202-229,233-249` 允许下载中换通道，标题取最新候选，进度只看本地是否正在安装。新通道没有更新时，整个进度行还会消失。用户可能以为即将安装的是刚查到的版本。

**修复**　在 `src/Update.tsx:131` 替换错误计算，保留过期拒绝的原有处理。第 219 行前插入独立进度行，第 223 行改为只在版本匹配时显示进度。新候选仍可见，旧任务结束前不能再次领取。

```tsx
const error = failure === null || expired ? null
  : failure.outdated || offers(status, failure.version) ? errorText(failure.reason)
  : failure.version + " · " + errorText(failure.reason);
```

```tsx
{installingVersion !== null && !offers(status, installingVersion) && (
  <SettingsRow
    icon={<Download size={16} strokeWidth={1.75} trigger="none" />}
    title={t("notice.installing", { version: installingVersion })}
    meta={progressText(progress)}
  />
)}
```

```tsx
meta={installingVersion === status.version ? progressText(progress) : undefined}
```

已用内存替换验证上述片段，TypeScript 无诊断，原 40 例与新增场景共 41 例通过。回归时把上例的进度断言反转，检查 `screen.getByText("正在更新到 " + OLD).closest("li")` 包含进度，失败提示包含 OLD。保留晚到的安装拒绝测试（`src/Update.channel-switch.test.tsx:388-421,446-468`），以免等待拒绝时挡住新候选。

## 2 · 中 · 安装交接在工作线程清理钉图，读不到主线程的待保存事件

**触发**　Windows 有钉图，输入已进入主线程队列但尚未派发，更新下载完成。若在主线程下一次排空前启动安装器并退出，最后一次位置修改无法进入本次保存。

**证据**　普通托盘退出经 `src-tauri/src/desktop/tray.rs:51`、`src-tauri/src/backup.rs:295-305`、`src-tauri/src/lib.rs:170-175` 到 `src-tauri/src/desktop/exit.rs:7-19`。更新则在 `src-tauri/src/updater.rs:145-153,217-224,246-258` 的异步安装线程直接调用同一函数。`tauri-macros-2.7.1/src/command/wrapper.rs:355-383` 与 `tauri-2.12.1/src/ipc/mod.rs:343-375` 将命令投给异步运行时。`tauri-plugin-updater-2.13.1/src/updater.rs:864-870,944-949,965-979` 同步调用回调，启动成功直接退出进程。

`src-tauri/src/desktop/pins/native/host.rs:25-46,112-114,157-163,189-206,247` 的 `INBOX`、`NATIVE`、`EXITING` 都是线程局部变量。工作线程的 `current()` 返回空，跳过 `take_for_exit()`，也取不到主线程渲染器。反而清空了共享的 `SEEN`。`src-tauri/src/desktop/pins/native/inbox.rs:66-78,130-138` 先存事件再投递唤醒，`src-tauri/src/desktop/pins/native/courier.rs:89-102,174-185` 的屏障只能等已发送的任务。若安装器没启动，应用仍在运行，清空的快照要等下一次发布才重建。

**修复**　更新时排空主线程队列并等写回，保留可继续使用的窗口。普通退出仍调用原来的 `shutdown`。在 `src-tauri/src/desktop/pins/native/host.rs` 加下段，经 `src-tauri/src/desktop/pins/native/mod.rs:43`、`src-tauri/src/desktop/pins.rs:47` 与 `shutdown` 一起重导出。将 `src-tauri/src/desktop/pins/native/courier.rs:91` 的可见性改为 `pub(in crate::desktop)` 并在两层同样重导出 `drain_for_exit`（在 `src-tauri/src/desktop/pins/native/mod.rs` 从 `courier` 导出）。

```rust
pub(in crate::desktop) fn snapshot_for_install(app: &AppHandle) -> Result<(), String> {
    let Some(inbox) = current() else { return Ok(()) };
    with(app, false, |o| {
        dispatch(o, inbox.take_for_exit());
        Ok(())
    })
}
```

在 `src-tauri/src/desktop/exit.rs` 的 `impl super::DesktopState` 增加下段，`src-tauri/src/updater.rs:148` 改调 `DesktopState::flush_for_install(&exiting)`。超时记日志，沿用原有有界等待。禁止在主线程等待自身，也不要在可失败的交接前把主线程的 `EXITING` 永久置位。

```rust
pub(crate) fn flush_for_install(app: &AppHandle) {
    #[cfg(windows)]
    {
        let (tx, rx) = mpsc::channel();
        let ui = app.clone();
        if let Err(e) = app.run_on_main_thread(move || {
            let _ = tx.send(super::pins::snapshot_for_install(&ui));
        }) {
            crate::run_log::warn("pin snapshot", e);
        } else {
            match rx.recv_timeout(Duration::from_secs(2)) {
                Ok(Ok(())) => {}
                Ok(Err(e)) => crate::run_log::warn("pin snapshot", e),
                Err(e) => crate::run_log::warn("pin snapshot", e),
            }
        }
        super::pins::drain_for_exit();
    }
    flush_pins(app);
}
```

回归时在 `src-tauri/src/desktop/pins/native/host/tests.rs:108-130` 的原生窗口夹具中，从工作线程触发快照并让 UI 线程处理投递。断言保存发生在写回屏障之前，模拟启动失败后仍可移动钉图。

## 3 · 中 · 下载中关闭到托盘，安装失败后没有补跑本次到期备份

**触发**　今天备份已到期且目标可用。更新正在下载，关闭主窗口，等关闭回调执行完再让下载失败。保持用户活跃，不点托盘退出。此时缺少本次关窗应生成的快照，直到下一次空闲、关窗或退出才有机会补做。

**证据**　`src-tauri/src/lib.rs:162-169,210-223` 保留进程并触发关窗备份。`src-tauri/src/updater.rs:223-224` 和 `src-tauri/src/backup.rs:155-160` 整段下载持有 Install。`src-tauri/src/backup.rs:277-292,335-356,437-442` 立即尝试领取 Backup，忙时返回的 Installing 落入 `_ => {}`。`src-tauri/src/backup/operation.rs:161-175,198-205,245-253` 归还许可只唤醒等待者，关窗线程已返回。空闲检查另见 `src-tauri/src/backup.rs:258-263`。

**修复**　替换 `src-tauri/src/backup.rs:291`。在已有后台线程上等待，之后重新读取计划，等待期间不持有计划锁。托盘退出仍由独占预约处理。此改动覆盖安装返回失败的路径，成功交接直接退出时不能依赖这个线程。

```rust
std::thread::spawn(move || {
    app.state::<BackupState>().slot.wait_idle();
    run_if_due(&app, None);
});
```

回归时用 `OperationKind::Install` 占位，关窗后释放，断言未触发空闲检查也只生成一次备份。再用同日已完成的计划断言不会重复备份。

## 4 · 中 · 第二次启动传入相对路径时，主实例从自己的目录打开文件

**复现**　在两个不同目录 A 和 B 各放一份内容不同的有效 `sample.ksk`。在 A 启动主实例，保持其工作目录不变，再从 B 启动同一程序。第二条命令请求 B 的文件，主实例却预览 A 的文件。A 中没有同名文件时打开失败。资源管理器传绝对路径不受影响。

```powershell
$exe = (Get-Command kinshoko.exe).Source  # 或填安装后的绝对路径
Start-Process -FilePath $exe -WorkingDirectory C:\A
# 等主窗口就绪
Start-Process -FilePath $exe -WorkingDirectory C:\B -ArgumentList '.\sample.ksk'
```

**证据**　`tauri-plugin-single-instance-2.5.2/src/platform_impl/windows.rs:88-93,163-166` 发送并还原 cwd。`src-tauri/src/lib.rs:47-53,69-73` 丢掉 `_cwd`。`src-tauri/src/backup/opened_files.rs:18-38` 原样复制相对路径，`src/backup/kinshokoFile.ts:203-211` 入队，`src-tauri/src/backup/package.rs:145-148` 直接按主进程路径预览。

**修复**　在 `src-tauri/src/lib.rs:70` 接收 `mut args, cwd`，保留实验分支，只替换普通分支。只拼接普通相对路径，保留 argv[0]、开关和绝对路径，不改进程工作目录。

```rust
None => {
    use std::path::{Component, Path};
    let base = Path::new(&cwd);
    for arg in args.iter_mut().skip(1) {
        let path = Path::new(arg.as_str());
        if base.is_absolute() && !arg.starts_with('-')
            && path.extension().is_some_and(|x| x.eq_ignore_ascii_case("ksk"))
            && matches!(path.components().next(),
                Some(Component::CurDir | Component::ParentDir | Component::Normal(_)))
        {
            *arg = base.join(path).to_string_lossy().into_owned();
        }
    }
    forward_launch(app, &args, shell::open_main_window)
}
```

## 5 · 中 · 显式启用自启时第二次写入失败，Run 已经改变

**触发**　在隔离测试注册表中令 `StartupApproved\Run` 为禁用，`Run` 原值缺失或指向旧路径。显式开启，允许写 Run，但让审批项写入返回错误。失败后对比两项和已保存偏好。

**证据**　`src-tauri/src/shell/windows_autostart.rs:60-77,90-110` 先覆盖 Run，才打开并写审批项。`src-tauri/src/commands.rs:54-73` 只回滚偏好。Run 仍指向新路径，禁用标记仍在，当下不会自动启动。之后若在 Windows 中单独解除禁用，生效的是这次报错操作留下的新命令。`src-tauri/src/shell/windows_autostart.rs:258-281` 已覆盖禁用时 Run 缺失和旧路径两种初态。

**修复**　替换 `src-tauri/src/shell/windows_autostart.rs:98-109`。写前取得审批项写句柄，再保存 Run 的原始类型和数据。补偿失败单独记录，仍把首个错误交给设置层。以下使用 `windows-registry-0.6.1/src/key.rs:112,128` 的原值接口。

```rust
let approved = vetoed.then(|| self.root.options().write().open(APPROVED))
    .transpose().map_err(CommandError::system)?;
let run = self.root.create(RUN).map_err(CommandError::system)?;
let before = optional(run.get_value(self.name)).map_err(CommandError::system)?;
run.set_string(self.name, command).map_err(CommandError::system)?;
if let Some(key) = approved
    && let Err(e) = key.set_bytes(self.name, Type::Bytes, &ENABLED)
{
    let restored = match before {
        Some(old) => run.set_value(self.name, &old),
        None => run.remove_value(self.name),
    };
    if let Err(rollback) = restored {
        crate::run_log::warn("restore Run value", rollback);
    }
    return Err(CommandError::system(e));
}
```

## 6 · 低 · 自启命令缺少后台参数时，同步仍判为已启用

**复现**　在 `src-tauri/src/shell/windows_autostart.rs:239-255` 的 TestHive 夹具中，将初值换成仅含带引号的 EXE 路径。执行 `startup.update(true, false).unwrap()`，断言 `run.get_string(NAME).unwrap() == COMMAND` 会失败。下次登录会打开主窗口。

**证据**　`src-tauri/src/shell/windows_autostart.rs:78-86,127-141,204-210` 只比较路径，现有测试明确接受无参数命令。`src-tauri/src/shell.rs:136-138,189-209,221-231` 看到开关一致就不重写。`src-tauri/src/lib.rs:122-130` 仅在有 `--autostart` 时跳过前台启动。

**修复**　保留 `targets` 的归属判断，避免关掉自启时漏删缺参数的本程序项。在 `Registration` 加 `NeedsArgs`，将第 83–87 行和第 36 行分别改为下列逻辑。禁用审批的早返回不变。

```rust
// Startup::read
Ok(match command {
    Some(cmd) if targets(&cmd, &self.exe) => {
        let canonical = format!(r#""{}" {AUTOSTART_ARG}"#, self.exe);
        if cmd.trim() == canonical { Registration::Enabled }
        else { Registration::NeedsArgs }
    }
    _ => Registration::Missing,
})
```

```rust
// Registration::update
if matches!(self, Self::NeedsArgs) {
    return if on { enable() } else { disable() };
}
apply_autostart_change(self.enabled(), on, enable, disable)
```

在 `enabled()` 中同时匹配 `Self::Enabled | Self::NeedsArgs`，使系统状态仍反映会启动的事实。回归覆盖开启修正、关闭删除、Windows 禁用不动三条路径。

## 7 · 低 · 部分验签失败被报告为一般下载或安装失败

**触发**　使用本地更新夹具 `src-tauri/src/updater/tests.rs:32-39,67-85,155-165`，在独立用例中将第 36–38 行换为 `respond(&mut stream, "complete");`，第 82 行签名设为 `"!"`，避免提前走断流分支。检查更新后断言 `matches!(install(&app), ErrorKind::UpdateSignatureInvalid)`。现代码给出 `updateInstallFailed`，用户无法区分校验失败和传输故障。安装仍被拒绝。

**证据**　`src-tauri/tauri.conf.json:64-72` 配置公钥及被动安装。`tauri-plugin-updater-2.13.1/src/updater.rs:837-845,1642-1655,1692-1695,1710-1715` 的 Base64 解码错误和签名版本不一致分别对应 `tauri-plugin-updater-2.13.1/src/error.rs:55-63,110-120` 的独立错误。`src-tauri/src/updater.rs:261-271` 只识别 Minisign 和 SignatureUtf8，`src-tauri/src/command_error.rs:155` 再投影为专用错误码。版本缺失错误仅在插件要求签入版本时产生。

**修复**　替换第 265–271 行的匹配，保留其他传输及系统错误的原分类。

```rust
use tauri_plugin_updater::Error as E;
Err(match e {
    E::Minisign(_) | E::SignatureUtf8(_) | E::Base64(_)
    | E::SignedVersionMismatch { .. } | E::MissingSignedVersion =>
        UpdateRejection::SignatureInvalid,
    _ => UpdateRejection::InstallFailed,
})
```

## 8 · 低 · WebView2 引导程序在安装返回后留在固定临时路径

**触发**　在缺少 WebView2 的 Windows 测试机上运行 NSIS 包。下载成功，令引导程序返回非零且不自行删除文件。退出安装后执行 `Test-Path "$env:TEMP\MicrosoftEdgeWebview2Setup.exe"`。前一次下载结果保留到外部清理或下次进入同一分支。

**证据**　`src-tauri/tauri.conf.json:31-35,50-59` 选择 NSIS 与 downloadBootstrapper。`src-tauri/installer-template.nsi:547-561,582-588,610-611` 仅下载前删除，执行后没有清理。`src-tauri/installer-hooks.nsh:31-63` 复查失败后可直接退出。

**修复**　将模板第 550–560 行中固定临时路径的下载改到本次 NSIS 的插件目录，保留第 561 行跳转。NSIS 退出时清理该目录。第 587 行后再显式删除本次下载，保留退出码。

```nsis
InitPluginsDir
StrCpy $6 "$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe"
DetailPrint "$(webview2Downloading)"
NSISdl::download "https://go.microsoft.com/fwlink/p/?LinkId=2124703" "$6"
Pop $0
${If} $0 == "success"
  DetailPrint "$(webview2DownloadSuccess)"
${Else}
  Delete "$6"
  DetailPrint "$(webview2DownloadError)"
  Return
${EndIf}
```

```nsis
!if "${INSTALLWEBVIEW2MODE}" == "downloadBootstrapper"
  Delete "$6"
  ClearErrors
!endif
```

## 9 · 低 · 更新包写盘或启动失败后，每次重试多留一个目录

**触发**　Windows 直接 EXE 包已通过验证。写临时文件失败，或文件写完后启动安装器失败。反复重试，比较 `Get-ChildItem $env:TEMP -Directory -Filter '*-updater-*'` 的新增项。正常析构可删临时 EXE，父目录仍保留。

**证据**　`src-tauri/src/updater.rs:246-271` 将临时文件交给插件。`tauri-plugin-updater-2.13.1/src/updater.rs:1059-1066,1091-1095,1103-1123` 对父目录调用 `keep()`，只为文件保留 TempPath。`tauri-plugin-updater-2.13.1/src/updater.rs:965-979` 启动失败直接返回错误。这里仅计失败路径的目录残留。

**修复**　在锁定插件的 Windows 实现上提交补丁。直接 EXE 和 MSI 分支无需专用子目录，在 `write_to_temp` 删去第 1110 行，将 1111–1118 行改为下段。保留后续写入和 TempPath 返回逻辑。不要对成功交接中的文件做提前清理。

```rust
let mut temp_file = tempfile::Builder::new()
    .prefix(&format!("{}-{}-installer-", self.context.app_name, self.version))
    .suffix(ext)
    .tempfile()?;
```

回归时让写入或启动连续失败两次，断言两轮都不增加目录，成功启动时安装器仍能读取文件。该片段不改变 ZIP 解压分支。
