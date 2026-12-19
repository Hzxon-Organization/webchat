$ErrorActionPreference = 'Stop'
# Windows PowerShell 5 downloads many times slower while it draws a progress bar.
$ProgressPreference = 'SilentlyContinue'
$base = '@BASE@'
$version = $base -replace '.*/v', ''
$setup = Join-Path $env:TEMP "WebChat-Setup-$version.exe"
Invoke-WebRequest "$base/WebChat.Setup.$version.exe" -OutFile $setup -UseBasicParsing
Start-Process $setup -ArgumentList '/S' -Wait
Remove-Item $setup
Write-Host "Installed WebChat $version. Open it from the Start menu."
