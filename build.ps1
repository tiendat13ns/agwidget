# Build the release version into app\widgets.exe and restart it. Add -Clean to delete the temporary build files (a few GB).
param([switch]$Clean)
# pick up a Rust install in a custom folder, even if this shell started before it was set
foreach ($n in 'CARGO_HOME', 'RUSTUP_HOME') {
  $v = [Environment]::GetEnvironmentVariable($n, 'User')
  if ($v) { Set-Item "env:$n" $v }
}
if ($env:CARGO_HOME) { $env:Path = "$env:CARGO_HOME\bin;$env:Path" }
Set-Location $PSScriptRoot
# stay out of the way: half the cores, low priority
$env:CARGO_BUILD_JOBS = [math]::Max(1, [int]([Environment]::ProcessorCount / 2))
$me = Get-Process -Id $PID; $me.PriorityClass = 'BelowNormal'
npx tauri build --no-bundle
if ($LASTEXITCODE) { exit 1 }
$me.PriorityClass = 'Normal'
$exe = Join-Path $PSScriptRoot 'app\widgets.exe'
Get-Process widgets -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process
Start-Sleep 1
New-Item -ItemType Directory -Force app | Out-Null
Copy-Item src-tauri\target\release\widgets.exe $exe -Force -ErrorAction Stop
if ($Clean) { Remove-Item src-tauri\target -Recurse -Force }
Start-Process $exe
