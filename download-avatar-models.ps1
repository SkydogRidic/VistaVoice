# Download the official Live2D sample models used by the avatar picker.
# The model files are NOT redistributable with this repository; this script keeps
# them in an ignored local directory. Usage:
#   powershell -ExecutionPolicy Bypass -File .\download-avatar-models.ps1
#   powershell -ExecutionPolicy Bypass -File .\download-avatar-models.ps1 -Force
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AvatarRoot = Join-Path $Root 'frontend\public\avatar\live2d'
$ModelsDir = Join-Path $AvatarRoot 'models'
$PreviewsDir = Join-Path $AvatarRoot 'previews'
$CacheDir = Join-Path $Root '.tmp\avatar-models-cache'
New-Item -ItemType Directory -Force -Path $ModelsDir, $PreviewsDir, $CacheDir | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Models = @(
    @{
        Id = 'haru'
        Url = 'https://cubism.live2d.com/sample-data/bin/haru_greeter/haru_greeter_ja.zip'
        Runtime = 'runtime'
        Model = 'haru_greeter_t05.model3.json'
        PreviewUrl = 'https://www.live2d.com/wp-content/uploads/2026/06/sample-img-haru-greeter.jpg'
    },
    @{
        Id = 'hiyori'
        Url = 'https://cubism.live2d.com/sample-data/bin/hiyori/hiyori_en.zip'
        Runtime = 'hiyori_free/runtime'
        Model = 'hiyori_free_t08.model3.json'
        PreviewUrl = 'https://www.live2d.com/wp-content/uploads/2026/06/sample-img-hiyori.jpg'
    },
    @{
        Id = 'natori'
        Url = 'https://cubism.live2d.com/sample-data/bin/natori/natori_en.zip'
        Runtime = 'runtime'
        Model = 'natori_pro_t06.model3.json'
        PreviewUrl = 'https://www.live2d.com/wp-content/uploads/2026/06/sample-img-jin.jpg'
    },
    @{
        Id = 'mark'
        Url = 'https://cubism.live2d.com/sample-data/bin/mark/mark_en.zip'
        Runtime = 'runtime'
        Model = 'mark_free_t04.model3.json'
        PreviewUrl = 'https://www.live2d.com/wp-content/uploads/2026/06/sample-img-mark.jpg'
    }
)

Write-Host 'Live2D avatar model downloader'
Write-Host 'The models are Live2D Inc. sample data, subject to the Live2D Free Material License'
Write-Host 'Agreement and Sample Data Terms. They are kept locally and must not be committed.'
Write-Host ''

foreach ($Model in $Models) {
    $Target = Join-Path $ModelsDir $Model.Id
    $ModelFile = Join-Path $Target $Model.Model
    $PreviewFile = Join-Path $PreviewsDir ($Model.Id + '.jpg')
    $ZipPath = Join-Path $CacheDir ($Model.Id + '.zip')

    if (-not $Force -and (Test-Path -LiteralPath $ModelFile)) {
        Write-Host ("[SKIP] {0}: runtime model already exists" -f $Model.Id)
    } else {
        if ($Force -or -not (Test-Path -LiteralPath $ZipPath)) {
            Write-Host ("[GET ] {0}: downloading {1}" -f $Model.Id, $Model.Url)
            Invoke-WebRequest -Uri $Model.Url -OutFile $ZipPath -UseBasicParsing -TimeoutSec 600
        } else {
            Write-Host ("[CACHE] {0}: using {1}" -f $Model.Id, $ZipPath)
        }
        if (Test-Path -LiteralPath $Target) { Remove-Item -LiteralPath $Target -Recurse -Force }
        New-Item -ItemType Directory -Force -Path $Target | Out-Null
        $Prefix = $Model.Runtime.TrimEnd('/') + '/'
        $Archive = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
        try {
            foreach ($Entry in $Archive.Entries) {
                if (-not $Entry.FullName.StartsWith($Prefix, [StringComparison]::OrdinalIgnoreCase)) { continue }
                $Relative = $Entry.FullName.Substring($Prefix.Length)
                if (-not $Relative -or $Relative.EndsWith('/')) { continue }
                $Destination = Join-Path $Target ($Relative -replace '/', '\')
                $Parent = Split-Path -Parent $Destination
                if (-not (Test-Path -LiteralPath $Parent)) { New-Item -ItemType Directory -Force -Path $Parent | Out-Null }
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($Entry, $Destination, $true)
            }
        } finally {
            $Archive.Dispose()
        }
        if (-not (Test-Path -LiteralPath $ModelFile)) {
            throw ("Could not find {0} after extracting {1}" -f $ModelFile, $ZipPath)
        }
        Write-Host ("[ OK ] {0}: {1}" -f $Model.Id, $ModelFile)
    }

    if (-not $Force -and (Test-Path -LiteralPath $PreviewFile)) {
        Write-Host ("[SKIP] {0}: preview already exists" -f $Model.Id)
    } else {
        Write-Host ("[GET ] {0}: downloading preview image" -f $Model.Id)
        Invoke-WebRequest -Uri $Model.PreviewUrl -OutFile $PreviewFile -UseBasicParsing -TimeoutSec 120
    }
}

Write-Host ''
Write-Host 'Done. Restart the frontend dev server if it was already running, then refresh /admin/avatar.'
