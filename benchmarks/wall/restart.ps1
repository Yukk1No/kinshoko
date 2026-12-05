# CI only. Both versions use the same SQLite files at the same registered paths.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path '.wall-run').Path
$source = Join-Path $root 'core-base'
$fixture = Join-Path $root 'fixture'
$results = Join-Path $root 'native-results'
git worktree add --detach $source $env:WALL_BASE
if ($LASTEXITCODE) { throw 'Could not check out the comparison revision' }
Copy-Item 'crates/kinshoko-core/examples/wall_restart.rs' "$source/crates/kinshoko-core/examples/wall_restart.rs"
$env:CARGO_TARGET_DIR = (Resolve-Path target).Path
$stamps = @()
foreach ($label in @('base', 'head')) {
    if ((Resolve-Path $fixture).Path -ne (Join-Path $root 'fixture')) { throw 'Unexpected fixture path' }
    Move-Item -LiteralPath $fixture -Destination (Join-Path $root "used-before-core-$label")
    Copy-Item -LiteralPath (Join-Path $results 'original') -Destination $fixture -Recurse
    $manifest = if ($label -eq 'base') { "$source/Cargo.toml" } else { 'Cargo.toml' }
    $lines = cargo run --locked --release --manifest-path $manifest -p kinshoko-core --example wall_restart -- $fixture
    if ($LASTEXITCODE) { throw "Release restart benchmark failed for $label" }
    $lines | Set-Content -LiteralPath (Join-Path $results "core-$label.txt")
    $lines | Out-Host
    $hashes = @($lines | Select-String -Pattern 'page_sha256=([a-f0-9]{64})')
    if ($hashes.Count -ne 4) { throw "Missing first-page checksums for $label" }
    foreach ($line in $hashes) { $stamps += $line.Matches[0].Groups[1].Value }
}
if (@($stamps | Select-Object -Unique).Count -ne 1) { throw 'The original and indexed pages differ' }
