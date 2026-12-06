<#
  Intertwined - one-command setup for the API server + PostgreSQL database (Windows).

  Run it from VS Code's terminal, inside the "server" folder:
      powershell -ExecutionPolicy Bypass -File .\setup.ps1

  What it does, in order:
    1. checks Node.js (18+)
    2. checks that PostgreSQL is running on localhost:5432
    3. creates server\.env (asks for your PostgreSQL password once, makes the JWT secret for you)
    4. npm install
    5. npm run db:create   (creates the "intertwined" database)
    6. npm run db:init     (creates all tables, triggers and functions)
    7. starts the server   (npm run dev)

  Options:
      -Reset      write a new .env even if one already exists
      -NoStart    do everything except starting the server
      -PgPort 5433, -PgHost localhost, -PgUser postgres, -DbName intertwined
#>
param(
  [switch]$Reset,
  [switch]$NoStart,
  [string]$PgHost = 'localhost',
  [int]$PgPort = 5432,
  [string]$PgUser = 'postgres',
  [string]$DbName = 'intertwined'
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Ok($text)   { Write-Host "    $text" -ForegroundColor Green }

function Read-PlainPassword([string]$prompt) {
  $secure = Read-Host $prompt -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

# Runs a command and stops the script with a clear message if it fails.
function Run([string]$label, [scriptblock]$command) {
  & $command
  if ($LASTEXITCODE -ne 0) {
    throw "$label failed (exit code $LASTEXITCODE). Read the message printed above."
  }
}

try {
  # ------------------------------------------------------------------ 1. Node.js
  Step '1/7  Checking Node.js'
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js was not found. Install the LTS version from https://nodejs.org, then close and reopen VS Code.'
  }
  $nodeVersion = (& node -v).Trim()
  $major = [int]($nodeVersion.TrimStart('v').Split('.')[0])
  if ($major -lt 18) { throw "Node $nodeVersion is too old. Install Node 18 or newer." }
  Ok "Node $nodeVersion"

  # ------------------------------------------------------------------ 2. PostgreSQL running?
  Step "2/7  Checking PostgreSQL on ${PgHost}:${PgPort}"
  $tcp = New-Object System.Net.Sockets.TcpClient
  $reachable = $false
  try { $tcp.Connect($PgHost, $PgPort); $reachable = $true } catch { } finally { $tcp.Close() }
  if (-not $reachable) {
    $services = Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue
    if ($services) {
      $services | ForEach-Object { Write-Host "    service: $($_.Name) = $($_.Status)" }
      throw "PostgreSQL is installed but not answering on port $PgPort. Start the service above (Win+R > services.msc > right-click it > Start), or pass -PgPort if you chose another port."
    }
    throw "Nothing is listening on ${PgHost}:${PgPort}. Install PostgreSQL from https://www.postgresql.org/download/windows/ and keep port 5432."
  }
  Ok 'PostgreSQL is reachable'

  # ------------------------------------------------------------------ 3. .env
  Step '3/7  Preparing .env'
  $envPath = Join-Path $PSScriptRoot '.env'
  if ((Test-Path -LiteralPath $envPath) -and -not $Reset) {
    Ok '.env already exists - keeping it (use -Reset to rewrite it)'
    # An existing DATABASE_URL like postgres://postgres@localhost:5432/intertwined has no password
    # and PostgreSQL will refuse it. Add the password to that one line, keep everything else.
    $raw = Get-Content -LiteralPath $envPath -Raw
    $m = [regex]::Match($raw, '(?m)^DATABASE_URL\s*=\s*"?(\w+)://([^:/@\s"]+)@([^\s"]*)"?\s*$')
    if ($m.Success) {
      Write-Host '    DATABASE_URL in .env has no password yet.' -ForegroundColor Yellow
      $plain = Read-PlainPassword "PostgreSQL password for user '$($m.Groups[2].Value)'"
      if ([string]::IsNullOrEmpty($plain)) { throw 'The password cannot be empty.' }
      $newUrl = "$($m.Groups[1].Value)://$($m.Groups[2].Value):$([Uri]::EscapeDataString($plain))@$($m.Groups[3].Value)"
      $fixed = [regex]::Replace($raw, '(?m)^DATABASE_URL\s*=.*$', [System.Text.RegularExpressions.MatchEvaluator]{ param($x) "DATABASE_URL=$newUrl" })
      [IO.File]::WriteAllText($envPath, $fixed, (New-Object System.Text.UTF8Encoding($false)))
      Ok 'Password added to DATABASE_URL'
    }
  } else {
    $plain = Read-PlainPassword "PostgreSQL password for user '$PgUser' (the one you chose when installing)"
    if ([string]::IsNullOrEmpty($plain)) { throw 'The password cannot be empty.' }

    # Symbols such as @ # / in the password must be percent-encoded inside the URL.
    $encoded = [Uri]::EscapeDataString($plain)

    $bytes = New-Object byte[] 48
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $jwtSecret = -join ($bytes | ForEach-Object { $_.ToString('x2') })   # 96 hex characters

    $lines = @(
      'PORT=3000',
      "DATABASE_URL=postgresql://${PgUser}:${encoded}@${PgHost}:${PgPort}/${DbName}",
      "JWT_SECRET=$jwtSecret",
      'SMTP_HOST=smtp.gmail.com',
      'SMTP_PORT=587',
      'SMTP_USER=',
      'SMTP_PASS=',
      'MAIL_FROM="Intertwined <no-reply@intertwined.local>"',
      'DEV_EXPOSE_CODES=true',
      'GOOGLE_BOOKS_API_KEY='
    )
    # UTF-8 without BOM (a BOM would corrupt the first key for dotenv).
    [IO.File]::WriteAllText($envPath, ($lines -join "`n") + "`n", (New-Object System.Text.UTF8Encoding($false)))
    Ok '.env written (password and JWT secret are stored only in that file)'
  }

  # Keep secrets and downloaded packages out of git.
  $gitignore = Join-Path (Split-Path $PSScriptRoot -Parent) '.gitignore'
  if (Test-Path -LiteralPath $gitignore) {
    $current = Get-Content -LiteralPath $gitignore -ErrorAction SilentlyContinue
    $missing = @('server/.env', 'server/node_modules/') | Where-Object { $current -notcontains $_ }
    if ($missing) {
      Add-Content -LiteralPath $gitignore -Value (@('', '# Intertwined API server') + $missing)
      Ok ".gitignore updated: $($missing -join ', ')"
    }
  }

  # ------------------------------------------------------------------ 4. npm install
  Step '4/7  Installing packages (npm install)'
  Run 'npm install' { npm.cmd install }

  # ------------------------------------------------------------------ 5. create database
  Step "5/7  Creating the '$DbName' database (npm run db:create)"
  Run 'db:create' { npm.cmd run db:create }

  # ------------------------------------------------------------------ 6. create tables
  Step '6/7  Creating the tables (npm run db:init)'
  Run 'db:init' { npm.cmd run db:init }

  # ------------------------------------------------------------------ 7. start
  Write-Host "`nDatabase ready." -ForegroundColor Green
  if ($NoStart) {
    Write-Host 'Start the server later with:  npm run dev'
  } else {
    Step '7/7  Starting the server (press Ctrl+C to stop it)'
    Write-Host '    Health check: http://localhost:3000/api/health'
    Write-Host '    Sign-up codes appear below in lines starting with [mail:dev]'
    Run 'npm run dev' { npm.cmd run dev }
  }
}
catch {
  Write-Host "`nSETUP STOPPED: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
