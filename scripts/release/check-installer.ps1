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
        [Parameter(Mandatory = $true)][string[]]$Arguments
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

function Write-FakePixivCredentials {
    param([Parameter(Mandatory = $true)][string]$Root)
    $subscriptions = Join-Path $Root 'subscriptions'
    $profile = Join-Path $subscriptions 'pixiv-webview\Default'
    New-Item -ItemType Directory -Force -Path $profile | Out-Null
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
        [switch]$ExpectLockedProfile
    )
    $subscriptions = Join-Path $Root 'subscriptions'
    foreach ($relative in @('pixiv-account.json', 'pixiv-account.json.tmp')) {
        if (Test-Path (Join-Path $subscriptions $relative)) {
            throw "真正卸载留下了凭据文件：$subscriptions\$relative"
        }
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

$dir = Join-Path ([System.IO.Path]::GetTempPath()) ("kinshoko-installer-check-" + [guid]::NewGuid())
$roamingLegacy = Join-Path $env:APPDATA 'dev.kinshoko'
$localLegacy = Join-Path $env:LOCALAPPDATA 'dev.kinshoko'
# NSIS 的 $APPDATA/$LOCALAPPDATA 是当前用户的 shell 目录，不是能靠子进程环境变量安全改写的值。
# 这里只能在真实 shell 目录下放假数据；已有 dev.kinshoko 就可能是画师或本机旧版的真实数据，绝不碰。
foreach ($legacy in @($roamingLegacy, $localLegacy)) {
    if (Test-Path $legacy) { throw "安装包检查拒绝运行：$legacy 已存在，不能判断是不是真实旧数据" }
}
$uninstaller = Join-Path $dir 'uninstall.exe'
try {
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
    $lockedCookie = Join-Path $currentRoot 'subscriptions\pixiv-webview\Default\Cookies'
    $lock = [System.IO.File]::Open($lockedCookie, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    try {
        $code = Invoke-NsisProcess -Path $uninstaller -Arguments @('/S', "_?=$dir")
    } finally {
        $lock.Dispose()
    }
    if ($code -ne 0) { throw "真正卸载退出码 $code" }

    Assert-PixivCredentialsRemoved -Root $currentRoot -ExpectLockedProfile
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
        if (Test-Path $legacy) { Remove-Item $legacy -Recurse -Force -ErrorAction SilentlyContinue }
    }
}
