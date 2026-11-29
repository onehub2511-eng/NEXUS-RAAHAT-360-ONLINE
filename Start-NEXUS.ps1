$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

try {
    $nodeVersionText = (& node -p "process.versions.node").Trim()
} catch {
    throw 'Node.js is not installed or is not on PATH. Install Node.js 24 LTS (or Node.js 22.13.0+) and reopen PowerShell.'
}

try {
    $nodeVersion = [Version]$nodeVersionText
} catch {
    throw "Could not read the installed Node.js version: $nodeVersionText"
}
if ($nodeVersion -lt [Version]'22.13.0') {
    throw "NEXUS RAAHAT 360 requires Node.js 22.13.0 or later. Detected $nodeVersionText."
}

if (-not (Test-Path '.env')) {
    Copy-Item '.env.example' '.env'
    Write-Host 'Created .env from .env.example. Replace the placeholder reviewer credentials and session secret.' -ForegroundColor Yellow
}

$configText = Get-Content '.env' -Raw
$adminMatch = [regex]::Match($configText, '(?m)^ADMIN_USERNAME=(.*)$')
$passwordMatch = [regex]::Match($configText, '(?m)^ADMIN_PASSWORD=(.*)$')
$secretMatch = [regex]::Match($configText, '(?m)^SESSION_SECRET=(.*)$')
$adminName = if ($adminMatch.Success) { $adminMatch.Groups[1].Value.Trim().Trim('"') } else { '' }
$adminPassword = if ($passwordMatch.Success) { $passwordMatch.Groups[1].Value.Trim().Trim('"') } else { '' }
$sessionSecret = if ($secretMatch.Success) { $secretMatch.Groups[1].Value.Trim().Trim('"') } else { '' }

if ($adminName -match '^reviewer$' -or $adminPassword -match '^replace-' -or $sessionSecret -match '^replace-') {
    Write-Host 'Please replace the example credentials and session secret in .env. Notepad will open now.' -ForegroundColor Yellow
    Start-Process notepad.exe -ArgumentList (Join-Path $PSScriptRoot '.env') -Wait
    $configText = Get-Content '.env' -Raw
    $adminMatch = [regex]::Match($configText, '(?m)^ADMIN_USERNAME=(.*)$')
    $passwordMatch = [regex]::Match($configText, '(?m)^ADMIN_PASSWORD=(.*)$')
    $secretMatch = [regex]::Match($configText, '(?m)^SESSION_SECRET=(.*)$')
    $adminName = if ($adminMatch.Success) { $adminMatch.Groups[1].Value.Trim().Trim('"') } else { '' }
    $adminPassword = if ($passwordMatch.Success) { $passwordMatch.Groups[1].Value.Trim().Trim('"') } else { '' }
    $sessionSecret = if ($secretMatch.Success) { $secretMatch.Groups[1].Value.Trim().Trim('"') } else { '' }
}

if ([string]::IsNullOrWhiteSpace($adminName) -or $adminName -eq 'reviewer') {
    throw 'Set a unique ADMIN_USERNAME in .env before starting.'
}
if ($adminPassword.Length -lt 12 -or $adminPassword -match '^replace-') {
    throw 'Set a unique ADMIN_PASSWORD with at least 12 characters in .env before starting.'
}
if ($sessionSecret.Length -lt 48 -or $sessionSecret -match '^replace-') {
    throw 'Set a random SESSION_SECRET with at least 48 characters in .env before starting.'
}

if (-not (Test-Path 'node_modules')) {
    Write-Host 'Installing project dependencies...' -ForegroundColor Cyan
    & npm install
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed. Check your internet connection and retry.' }
}

Write-Host 'Running syntax and source checks...' -ForegroundColor Cyan
& npm run check
if ($LASTEXITCODE -ne 0) { throw 'A source check failed. Review the output before starting.' }

Write-Host 'Running unit and integration tests...' -ForegroundColor Cyan
& npm test
if ($LASTEXITCODE -ne 0) { throw 'Tests failed. Review the output before starting.' }

Write-Host 'Starting NEXUS RAAHAT 360 at http://localhost:3000' -ForegroundColor Green
& npm start
if ($LASTEXITCODE -ne 0) { throw 'The application process exited with an error.' }
