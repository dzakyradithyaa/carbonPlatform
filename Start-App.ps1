param([switch]$Install, [switch]$NoDemo)
$ErrorActionPreference = 'Stop'
$appRoot = $PSScriptRoot
$backendRoot = Join-Path $appRoot 'backend'
$frontendRoot = Join-Path $appRoot 'frontend'
$pythonExe = Join-Path $backendRoot '.venv/Scripts/python.exe'
Push-Location $appRoot
try {
    if (Test-Path -LiteralPath (Join-Path $appRoot '.env')) {
        foreach ($line in Get-Content -LiteralPath (Join-Path $appRoot '.env')) {
            if ($line -match '^([A-Z][A-Z0-9_]*)=(.*)$') {
                [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim(), 'Process')
            }
        }
    }
    if ($NoDemo) { $env:DEMO_SEED = 'false' }
    & docker compose up -d --wait
    if ($LASTEXITCODE -ne 0) { throw 'PostGIS did not start. Ensure Docker Desktop is running.' }
    if ($Install -or !(Test-Path -LiteralPath $pythonExe)) {
        if (!(Test-Path -LiteralPath $pythonExe)) { & uv venv --python 3.13 (Join-Path $backendRoot '.venv') }
        & uv pip sync --python $pythonExe (Join-Path $backendRoot 'requirements.lock.txt')
        if ($LASTEXITCODE -ne 0) { throw 'Backend dependency installation failed.' }
        Push-Location $frontendRoot
        try { & npm ci; if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed.' } }
        finally { Pop-Location }
    }
    Push-Location $frontendRoot
    try { & npm run build; if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' } }
    finally { Pop-Location }
    Push-Location $backendRoot
    try {
        Write-Host 'PRIME SteP is available at http://127.0.0.1:8000 . Press Ctrl+C to stop.'
        & $pythonExe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
    } finally { Pop-Location }
} finally { Pop-Location }
