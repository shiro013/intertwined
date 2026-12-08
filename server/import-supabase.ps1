<#
  Copies the data of your Supabase database into the local PostgreSQL database.
  Run it AFTER setup.ps1 has created the tables:

      powershell -ExecutionPolicy Bypass -File .\import-supabase.ps1

  You need the Supabase "Session pooler" connection string:
    Supabase dashboard > your project > Connect > Session pooler > copy the URI.
  It looks like  postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-0-....pooler.supabase.com:5432/postgres
  Paste it as it is. The script then asks for your Supabase DATABASE password (Settings > Database;
  use "Reset database password" there if you do not remember it).
  Supabase is only READ. Nothing is changed or deleted there.
#>
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

try {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js was not found.' }
  if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'node_modules\pg'))) {
    throw 'Packages are not installed. Run setup.ps1 first.'
  }
  if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot '.env'))) {
    throw 'There is no .env file. Run setup.ps1 first.'
  }

  $uri = (Read-Host 'Paste the Supabase Session pooler connection string').Trim().Trim('"')
  if ($uri -notmatch '^postgres(ql)?://') { throw 'That does not look like a connection string (it must start with postgresql://).' }

  # Common slip: the real password typed inside the brackets, like  :[MyPassword]@
  # The brackets are not part of the password, so they are removed here.
  $m = [regex]::Match($uri, '^(postgres(?:ql)?://[^:/@]+:)\[(.+)\](@.+)$')
  if ($m.Success -and -not $uri.Contains('[YOUR-PASSWORD]')) {
    $uri = $m.Groups[1].Value + [Uri]::EscapeDataString($m.Groups[2].Value) + $m.Groups[3].Value
    Write-Host '    Removed the [ ] around the password.' -ForegroundColor Yellow
  }

  if ($uri.Contains('[YOUR-PASSWORD]')) {
    $secure = Read-Host 'Supabase database password' -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    if ([string]::IsNullOrEmpty($plain)) { throw 'The password cannot be empty.' }
    $uri = $uri.Replace('[YOUR-PASSWORD]', [Uri]::EscapeDataString($plain))
  }

  $env:SUPABASE_DB_URL = $uri    # only for this window, never written to a file
  & node scripts/import-supabase.js
  if ($LASTEXITCODE -ne 0) { throw "The import did not finish (exit code $LASTEXITCODE)." }
}
catch {
  Write-Host "`nSTOPPED: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
finally {
  Remove-Item Env:\SUPABASE_DB_URL -ErrorAction SilentlyContinue
}
