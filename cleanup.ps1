<#
  Removes the files that only existed for Supabase (or for helpers that nothing uses any more).
  Put this file in the Flutter project folder (the one with pubspec.yaml) and run:
      powershell -ExecutionPolicy Bypass -File .\cleanup.ps1
  It first shows the list and only deletes after you type y.
  Add -IncludeExtras to also remove files that are probably not needed for this app:
      powershell -ExecutionPolicy Bypass -File .\cleanup.ps1 -IncludeExtras
#>
param([switch]$IncludeExtras)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Test-Path -LiteralPath 'pubspec.yaml')) {
  throw 'Run this from the Flutter project folder (the one that contains pubspec.yaml).'
}

# Nothing in the app uses these any more.
$dead = @(
  'lib\core\constants\supabase_config.dart',   # the Supabase address and key (nothing reads it any more)
  'lib\data\repositories\likes_helper.dart'    # imports the Supabase package, so it must go with it
)

# Probably not needed for this app. Only with -IncludeExtras.
$extras = @(
  'extract_docx.py',      # a helper script that reads Word files
  '.github\modernize'     # leftovers of a Java upgrade tool
)

$targets = @($dead)
if ($IncludeExtras) { $targets += $extras }

$found = @($targets | Where-Object { Test-Path -LiteralPath $_ })
if ($found.Count -eq 0) {
  Write-Host 'Nothing to delete. The project is already clean.' -ForegroundColor Green
  return
}

Write-Host 'These will be deleted:' -ForegroundColor Yellow
$found | ForEach-Object { Write-Host "  $_" }
$answer = Read-Host 'Delete them? Type y and press Enter (anything else cancels)'
if ($answer -ne 'y') {
  Write-Host 'Cancelled. Nothing was deleted.'
  return
}

foreach ($path in $found) {
  Remove-Item -LiteralPath $path -Recurse -Force
  Write-Host "  deleted $path"
}
Write-Host "`nDone. Now run:  flutter pub get   then   flutter analyze" -ForegroundColor Green
