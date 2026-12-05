# Return the release binary from the last successful main build before the wall PRs.
# When GitHub expires the installer, rebuild exactly that revision on the CI runner.
$ErrorActionPreference = 'Stop'
$revision = '7efafa5962836a4c71a4e0fac52858ce9dc5f26c'
$runId = '47517295566'
$name = "kinshoko-setup-$revision"
$root = (Resolve-Path '.wall-run').Path
$artifacts = gh api "repos/$env:GITHUB_REPOSITORY/actions/artifacts?name=$name" | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Could not inspect the historical CI build' }
if ($artifacts.artifacts | Where-Object { !$_.expired }) {
    gh run download $runId -n $name -D "$root/historical-installer" | Out-Host
    if ($LASTEXITCODE) { throw 'Could not download the historical installer' }
    $installer = Get-ChildItem "$root/historical-installer/*-setup.exe" | Select-Object -First 1
    7z x $installer.FullName "-o$root/historical" kinshoko.exe | Out-Host
    if ($LASTEXITCODE) { throw 'Could not extract the historical app' }
    return (Resolve-Path "$root/historical/kinshoko.exe").Path
}
git fetch --depth=1 origin $revision | Out-Host
if ($LASTEXITCODE) { throw 'Could not fetch the historical source' }
git worktree add --detach "$root/historical-source" $revision | Out-Host
if ($LASTEXITCODE) { throw 'Could not check out the historical source' }
Push-Location "$root/historical-source"
try {
    npm ci | Out-Host
    if ($LASTEXITCODE) { throw 'Historical npm install failed' }
    npm run build -- --no-bundle | Out-Host
    if ($LASTEXITCODE) { throw 'Historical release build failed' }
    return (Resolve-Path 'target/release/kinshoko.exe').Path
} finally {
    Pop-Location
}
