<#
.SYNOPSIS
  One-click Windows standalone NSIS installer build script for NotebookAssistant.
  Bundles Python FastAPI engine (PyInstaller --onedir) + React/Vite frontend + Tauri 2.0 Rust shell.
#>
param(
    [string]$PythonExe = "",
    [switch]$SkipBackendBuild
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RepoRoot "src\backend"
$FrontendDir = Join-Path $RepoRoot "src\frontend"
$TauriDir = Join-Path $FrontendDir "src-tauri"
$LegacyEngineStageDir = Join-Path $TauriDir "resources\engine"
$RuntimeStageDir = Join-Path $TauriDir "resources\runtime"
$OutDir = Join-Path $RepoRoot "release_artifacts"

if (-not $PythonExe) {
    if (Test-Path "E:\Anaconda\envs\NAenv\python.exe") {
        $PythonExe = "E:\Anaconda\envs\NAenv\python.exe"
    } elseif ($env:CONDA_PREFIX -and (Test-Path (Join-Path $env:CONDA_PREFIX "python.exe"))) {
        $PythonExe = Join-Path $env:CONDA_PREFIX "python.exe"
    } else {
        $PythonExe = (Get-Command python -ErrorAction Stop).Source
    }
}

Write-Host "[1/4] Using Python: $PythonExe" -ForegroundColor Cyan

if (-not $SkipBackendBuild) {
    Write-Host "[2/4] Building standalone Python backend engine (na-backend.exe)..." -ForegroundColor Cyan
    Push-Location $BackendDir
    try {
        & $PythonExe -m PyInstaller --clean --noconfirm na-backend.spec
        if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
}

$PyInstallerDist = Join-Path $BackendDir "dist\na-backend"
if (-not (Test-Path (Join-Path $PyInstallerDist "na-backend.exe"))) {
    throw "Missing PyInstaller output at $PyInstallerDist\na-backend.exe"
}

Write-Host "[3/4] Staging runtime into $RuntimeStageDir ..." -ForegroundColor Cyan
if (Test-Path $LegacyEngineStageDir) {
    Remove-Item -Recurse -Force $LegacyEngineStageDir
}
if (Test-Path $RuntimeStageDir) {
    Get-ChildItem -Path $RuntimeStageDir -Force | Where-Object { $_.Name -ne ".gitkeep" } | Remove-Item -Recurse -Force
} else {
    New-Item -ItemType Directory -Force -Path $RuntimeStageDir | Out-Null
}
Copy-Item -Path (Join-Path $PyInstallerDist "*") -Destination $RuntimeStageDir -Recurse -Force

# Trim unused PyMuPDF dev headers/libs & ONNX layout models (~55 MB bloat)
$TrimDirs = @(
    (Join-Path $RuntimeStageDir "lib\pymupdf\layout"),
    (Join-Path $RuntimeStageDir "lib\pymupdf\mupdf-devel"),
    (Join-Path $RuntimeStageDir "_internal\pymupdf\layout"),
    (Join-Path $RuntimeStageDir "_internal\pymupdf\mupdf-devel")
)
foreach ($d in $TrimDirs) {
    if (Test-Path $d) {
        Remove-Item -Recurse -Force $d
    }
}

Write-Host "[4/4] Building Tauri 2.0 NSIS Windows Installer..." -ForegroundColor Cyan
Push-Location $FrontendDir
try {
    $env:VITE_USE_MOCK = "0"
    npm run tauri build -- --bundles nsis
    if ($LASTEXITCODE -ne 0) { throw "tauri build failed with exit code $LASTEXITCODE" }
} finally {
    Pop-Location
}

$NsisOut = Join-Path $TauriDir "target\release\bundle\nsis"
$SetupExe = Get-ChildItem -Path $NsisOut -Filter "*-setup.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $SetupExe) {
    throw "NSIS installer not found in $NsisOut"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$FinalExe = Join-Path $OutDir $SetupExe.Name
Copy-Item -Path $SetupExe.FullName -Destination $FinalExe -Force

$Hash = (Get-FileHash -Path $FinalExe -Algorithm SHA256).Hash.ToLowerInvariant()
$SizeMb = [Math]::Round($SetupExe.Length / 1MB, 2)

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "Build succeeded!" -ForegroundColor Green
Write-Host "Installer : $FinalExe"
Write-Host "Size      : $SizeMb MB"
Write-Host "SHA256    : $Hash"
Write-Host "============================================================" -ForegroundColor Green
