param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$InstallArgs
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$bun = $null

foreach ($candidate in @(
  (Join-Path $env:USERPROFILE '.bun\bin\bun.exe'),
  (Join-Path $env:LOCALAPPDATA 'Programs\bun\bin\bun.exe')
)) {
  if (Test-Path $candidate) { $bun = $candidate; break }
}
if (-not $bun) {
  $command = Get-Command bun -ErrorAction SilentlyContinue
  if ($command) { $bun = $command.Source }
}

if (-not $bun -or -not (Test-Path $bun)) {
  Write-Host 'Bun est requis. Installation de Bun...'
  Invoke-Expression (Invoke-RestMethod -Uri 'https://bun.sh/install.ps1')
  $fallback = Join-Path $env:USERPROFILE '.bun\bin\bun.exe'
  if (Test-Path $fallback) { $bun = $fallback }
}
if (-not $bun -or -not (Test-Path $bun)) {
  $command = Get-Command bun -ErrorAction SilentlyContinue
  if ($command) { $bun = $command.Source }
}
if (-not $bun -or -not (Test-Path $bun)) {
  throw 'Bun est introuvable après installation.'
}

$installScript = Join-Path $root 'scripts\install.ts'
if ($InstallArgs) {
  & $bun run $installScript @InstallArgs
} else {
  & $bun run $installScript
}
exit $LASTEXITCODE
