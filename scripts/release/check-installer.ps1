# 静默安装 NSIS 安装包到临时目录，确认应用 exe 与 DirectML.dll 都装上了；再用假凭据检查：
# 安装器发起的更新卸载保留凭据、自动更新保留凭据、真正卸载定点删掉当前根/迁移暂存/旧根里的凭据（#70、#1044）。
# 用法：pwsh scripts/release/check-installer.ps1 target/release/bundle/nsis/Kinshoko_0.1.0_x64-setup.exe
# 安装包按用户安装（currentUser），不需要管理员权限；这里不检查 UAC，只检查装出来的文件。
param(
    [Parameter(Mandatory = $true)][string]$Installer
)
$ErrorActionPreference = 'Stop'

function Invoke-NsisProcess {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][string[]]$Arguments
    )
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $Path
    foreach ($argument in $Arguments) { $start.ArgumentList.Add($argument) }
    $start.UseShellExecute = $false
    $process = [System.Diagnostics.Process]::Start($start)
    $process.WaitForExit()
    return $process.ExitCode
}

function Install-Kinshoko {
    param([Parameter(Mandatory = $true)][string]$Dir)
    $code = Invoke-NsisProcess -Path (Resolve-Path $Installer) -Arguments @('/S', "/D=$Dir")
    if ($code -ne 0) { throw "安装程序退出码 $code" }
}

# 不打开维护页 GUI，但编译并执行与生产模板同一组宏：手动升级选择必须传 /UPDATE，
# 同版本“卸载应用”必须是不带 /UPDATE 的真正卸载。假卸载器只记录命令行。
function Test-MaintenanceUninstallArguments {
    $makensis = Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe'
    if (-not (Test-Path $makensis)) { throw "找不到 makensis：$makensis" }
    $release = Split-Path $PSScriptRoot -Parent
    $hooks = [System.IO.Path]::GetFullPath((Join-Path $release '..\src-tauri\installer-hooks.nsh'))
    $harnessScript = Join-Path $PSScriptRoot 'maintenance-harness.nsi'
    $fakeScript = Join-Path $PSScriptRoot 'fake-uninstaller.nsi'
    $work = Join-Path ([System.IO.Path]::GetTempPath()) ("kinshoko-maintenance-harness-" + [guid]::NewGuid())
    New-Item -ItemType Directory $work | Out-Null
    Push-Location $work
    try {
        & $makensis /V1 /NOCD /INPUTCHARSET UTF8 $fakeScript | Out-Null
        if ($LASTEXITCODE -ne 0) { throw '假卸载器编译失败' }
        $cases = @(
            @{ Name = '手动升级'; Version = 1; Radio = 1; Passive = 0; Action = '1'; ExpectUpdate = $true; ExpectContinue = $true },
            @{ Name = '同版本卸载'; Version = 0; Radio = 0; Passive = 0; Action = '2'; ExpectUpdate = $false; ExpectContinue = $false },
            @{ Name = '被动同版本重装'; Version = 0; Radio = 0; Passive = 1; Action = '1'; ExpectUpdate = $true; ExpectContinue = $true }
        )
        foreach ($case in $cases) {
            & $makensis /V1 /NOCD /INPUTCHARSET UTF8 "/DKINSHOKO_HOOKS=$hooks" "/DVERSION_COMPARE=$($case.Version)" "/DRADIO_STATE=$($case.Radio)" "/DPASSIVE_MODE=$($case.Passive)" $harnessScript | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "维护页参数 harness 编译失败：$($case.Name)" }
            Remove-Item 'uninstaller-args.txt', 'maintenance-action.txt', 'maintenance-continued.txt' -ErrorAction SilentlyContinue
            $code = Invoke-NsisProcess -Path (Join-Path $work 'maintenance-harness.exe') -Arguments @()
            if ($code -ne 0) { throw "维护页参数 harness 退出码 $code：$($case.Name)" }
            $action = (Get-Content 'maintenance-action.txt' -Raw).Trim()
            if ($action -ne $case.Action) { throw "维护页动作不符：$($case.Name) 期望 $($case.Action)，实际 $action" }
            $continued = Test-Path 'maintenance-continued.txt'
            if ($continued -ne $case.ExpectContinue) {
                throw "维护页安装继续状态不符：$($case.Name) 期望继续=$($case.ExpectContinue)，实际继续=$continued"
            }
            $arguments = Get-Content 'uninstaller-args.txt' -Raw
            $hasUpdate = $arguments -match '(^|\s)/UPDATE(\s|$)'
            if ($hasUpdate -ne $case.ExpectUpdate) {
                throw "维护页卸载参数不符：$($case.Name) 期望 /UPDATE=$($case.ExpectUpdate)，实际命令行：$arguments"
            }
        }
    }
    finally {
        Pop-Location
        Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\KinshokoInstallerArgsTest' -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item 'HKCU:\Software\KinshokoInstallerArgsTest' -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Write-FakePixivCredentials {
    param([Parameter(Mandatory = $true)][string]$Root)
    $subscriptions = Join-Path $Root 'subscriptions'
    $profile = Join-Path $subscriptions 'pixiv-webview\Default'
    New-Item -ItemType Directory -Force -Path $profile | Out-Null
    Set-Content -Path (Join-Path $Root '.kinshoko-installer-check') -Value $script:checkToken
    Set-Content -Path (Join-Path $subscriptions 'pixiv-account.json') -Value 'fake protected account'
    Set-Content -Path (Join-Path $subscriptions 'pixiv-account.json.tmp') -Value 'fake plaintext temporary copy'
    Set-Content -Path (Join-Path $profile 'Cookies') -Value 'fake login cookie'
    Set-Content -Path (Join-Path $subscriptions 'keep.txt') -Value 'not a credential'
}

function Assert-PixivCredentialsPresent {
    param([Parameter(Mandatory = $true)][string]$Root)
    $subscriptions = Join-Path $Root 'subscriptions'
    foreach ($relative in @('pixiv-account.json', 'pixiv-account.json.tmp', 'pixiv-webview\Default\Cookies')) {
        if (-not (Test-Path (Join-Path $subscriptions $relative))) {
            throw "更新路径误删了凭据：$subscriptions\$relative"
        }
    }
}

function Assert-PixivCredentialsRemoved {
    param(
        [Parameter(Mandatory = $true)][string]$Root,
        [switch]$ExpectLockedProfile,
        [switch]$ExpectLockedAccount
    )
    $subscriptions = Join-Path $Root 'subscriptions'
    $account = Join-Path $subscriptions 'pixiv-account.json'
    if ($ExpectLockedAccount) {
        if (-not (Test-Path $account)) {
            throw "测试前提没成立：被锁定的账号主文件被删掉了"
        }
        if (-not (Test-Path "$account.remove")) {
            throw "账号主文件被占用时丢掉了待删标记：$account.remove"
        }
    } elseif (Test-Path $account) {
        throw "真正卸载留下了凭据文件：$account"
    }
    if (Test-Path (Join-Path $subscriptions 'pixiv-account.json.tmp')) {
        throw "真正卸载留下了凭据文件：$subscriptions\pixiv-account.json.tmp"
    }
    if ($ExpectLockedProfile) {
        if (-not (Test-Path (Join-Path $subscriptions 'pixiv-webview\Default\Cookies'))) {
            throw "测试前提没成立：被锁定的 cookie 文件被删掉了"
        }
        if (-not (Test-Path (Join-Path $subscriptions 'pixiv-webview.remove'))) {
            throw "profile 被占用时丢掉了重试标记：$subscriptions\pixiv-webview.remove"
        }
    } else {
        if (Test-Path (Join-Path $subscriptions 'pixiv-webview')) {
            throw "真正卸载留下了登录 profile：$subscriptions\pixiv-webview"
        }
        if (Test-Path (Join-Path $subscriptions 'pixiv-webview.remove')) {
            throw "profile 删除成功后留下了过期重试标记：$subscriptions\pixiv-webview.remove"
        }
    }
    if (-not (Test-Path (Join-Path $subscriptions 'keep.txt'))) {
        throw "凭据清理误删了订阅目录里的非凭据文件：$subscriptions\keep.txt"
    }
}

$script:checkToken = [guid]::NewGuid().ToString('N')
$dir = Join-Path ([System.IO.Path]::GetTempPath()) ("kinshoko-installer-check-" + $script:checkToken)
$roamingShell = [Environment]::GetFolderPath([Environment+SpecialFolder]::ApplicationData)
$localShell = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
foreach ($pair in @(@($env:APPDATA, $roamingShell, 'APPDATA'), @($env:LOCALAPPDATA, $localShell, 'LOCALAPPDATA'))) {
    if ([string]::IsNullOrWhiteSpace($pair[0]) -or
        [System.IO.Path]::GetFullPath($pair[0]) -ine [System.IO.Path]::GetFullPath($pair[1])) {
        throw "安装包检查拒绝运行：$($pair[2]) 环境变量与 Windows Shell 文件夹不一致；卸载器使用 Shell 文件夹，环境重定向不能隔离旧根"
    }
}
$roamingLegacy = Join-Path $roamingShell 'dev.kinshoko'
$localLegacy = Join-Path $localShell 'dev.kinshoko'
# NSIS 的 $APPDATA/$LOCALAPPDATA 是当前用户的 shell 目录。这里只能用同一组 Shell 路径放假数据；
# 已有 dev.kinshoko 就可能是画师或本机旧版的真实数据，绝不碰。
foreach ($legacy in @($roamingLegacy, $localLegacy)) {
    if (Test-Path $legacy) { throw "安装包检查拒绝运行：$legacy 已存在，不能判断是不是真实旧数据" }
}
$uninstaller = Join-Path $dir 'uninstall.exe'
try {
    # 先检查维护页两条入口，失败时不安装、不运行卸载器，也就不会碰任何凭据。
    Test-MaintenanceUninstallArguments
    Install-Kinshoko -Dir $dir

    $missing = @('kinshoko.exe', 'DirectML.dll', 'uninstall.exe') |
        Where-Object { -not (Test-Path (Join-Path $dir $_)) }
    if ($missing) {
        Get-ChildItem $dir | Format-Table Name, Length | Out-String | Write-Host
        throw "安装目录缺少：$($missing -join '、')"
    }

    # 安装器发起升级卸载时传给卸载器的正是这种调用：凭据必须留给随后的新版本。
    Write-FakePixivCredentials -Root (Join-Path $dir 'data')
    $code = Invoke-NsisProcess -Path $uninstaller -Arguments @('/S', '/UPDATE', "_?=$dir")
    if ($code -ne 0) { throw "更新卸载退出码 $code" }
    Assert-PixivCredentialsPresent -Root (Join-Path $dir 'data')

    # 自动更新不再调用旧卸载器，而是覆盖安装；凭据也必须还在。
    Install-Kinshoko -Dir $dir
    Write-FakePixivCredentials -Root (Join-Path $dir 'data')
    $code = Invoke-NsisProcess -Path (Resolve-Path $Installer) -Arguments @('/S', '/UPDATE', "/D=$dir")
    if ($code -ne 0) { throw "自动更新安装退出码 $code" }
    Assert-PixivCredentialsPresent -Root (Join-Path $dir 'data')

    # 真正卸载：当前数据根、属于本安装的迁移暂存、两个受支持的旧数据根都要定点清理。
    # 两个旧根是本测试在真实 shell 目录下新建的假目录；上面的预检保证它们原本不存在。
    $currentRoot = Join-Path $dir 'data'
    $roots = @(
        $currentRoot,
        (Join-Path $dir 'data.migrating'),
        $roamingLegacy,
        $localLegacy
    )
    foreach ($root in $roots) { Write-FakePixivCredentials -Root $root }
    Set-Content -Path (Join-Path $currentRoot 'settings.json') -Value 'user data that stays by default'
    $lockedAccount = Join-Path $currentRoot 'subscriptions\pixiv-account.json'
    $lockedCookie = Join-Path $currentRoot 'subscriptions\pixiv-webview\Default\Cookies'
    $accountLock = [System.IO.File]::Open($lockedAccount, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    $cookieLock = [System.IO.File]::Open($lockedCookie, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    try {
        $code = Invoke-NsisProcess -Path $uninstaller -Arguments @('/S', "_?=$dir")
    } finally {
        $cookieLock.Dispose()
        $accountLock.Dispose()
    }
    if ($code -ne 0) { throw "真正卸载退出码 $code" }

    Assert-PixivCredentialsRemoved -Root $currentRoot -ExpectLockedProfile -ExpectLockedAccount
    foreach ($root in $roots[1..3]) { Assert-PixivCredentialsRemoved -Root $root }
    if (-not (Test-Path (Join-Path $currentRoot 'settings.json'))) {
        throw '静默真正卸载误删了默认应保留的数据根'
    }
    Write-Host '安装包检查通过：安装、更新保留凭据、真正卸载定点清理凭据都符合预期。'
}
finally {
    if (Test-Path $uninstaller) {
        # _?= 让卸载程序在原地运行并等它结束；失败路径也把凭据清掉，测试目录再由下面删除。
        Invoke-NsisProcess -Path $uninstaller -Arguments @('/S', "_?=$dir") | Out-Null
        # data/ 按设计保留；安装到根目录的可执行文件与库应当都卸掉。
        $left = Get-ChildItem $dir -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -ne 'uninstall.exe' }
        if ($left) { Write-Warning "卸载后仍有程序文件：$($left.Name -join '、')" }
    }
    Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($legacy in @($roamingLegacy, $localLegacy)) {
        $marker = Join-Path $legacy '.kinshoko-installer-check'
        $createdByThisRun = (Test-Path $marker) -and ((Get-Content $marker -Raw -ErrorAction SilentlyContinue).Trim() -eq $script:checkToken)
        if ($createdByThisRun) { Remove-Item $legacy -Recurse -Force -ErrorAction SilentlyContinue }
    }
}
