# Extract the requested main revision's installer, or build those exact sources on the CI runner.
param([string]$Revision, [ValidateSet('base','original')] [string]$Label, [long]$RunId = 0)
$ErrorActionPreference = 'Stop'
$name = "kinshoko-setup-$Revision"
$root = (Resolve-Path '.wall-run').Path
if (!$RunId) {
    $runs = gh run list --workflow ci --branch main --event push --commit $Revision --status success --limit 1 --json databaseId | ConvertFrom-Json
    if ($LASTEXITCODE) { throw "Could not inspect the CI build of $Revision" }
    if ($runs) { $RunId = $runs[0].databaseId }
}
if ($RunId) {
    $artifacts = gh api "repos/$env:GITHUB_REPOSITORY/actions/runs/$RunId/artifacts?name=$name" | ConvertFrom-Json
    if ($LASTEXITCODE) { throw "Could not inspect the installer from $RunId" }
    if ($artifacts.artifacts | Where-Object { !$_.expired }) {
        gh run download $RunId -n $name -D "$root/$Label-installer" | Out-Host
        if ($LASTEXITCODE) { throw "Could not download $name" }
        $installer = Get-ChildItem "$root/$Label-installer/*-setup.exe" | Select-Object -First 1
        7z x $installer.FullName "-o$root/$Label-bin" kinshoko.exe | Out-Host
        if ($LASTEXITCODE) { throw "Could not extract $name" }
        return (Resolve-Path "$root/$Label-bin/kinshoko.exe").Path
    }
}
git fetch --depth=1 origin $Revision | Out-Host
if ($LASTEXITCODE) { throw "Could not fetch $Revision" }
git worktree add --detach "$root/$Label-source" $Revision | Out-Host
if ($LASTEXITCODE) { throw "Could not check out $Revision" }
Push-Location "$root/$Label-source"
try {
    npm ci | Out-Host
    if ($LASTEXITCODE) { throw "npm install failed for $Revision" }
    npm run build -- --no-bundle | Out-Host
    if ($LASTEXITCODE) { throw "Release build failed for $Revision" }
    return (Resolve-Path 'target/release/kinshoko.exe').Path
} finally {
    Pop-Location
}
