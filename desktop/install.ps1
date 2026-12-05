# Installs the WebChat desktop app from the release this script came with (R-081). The release job
# writes the release's address, which ends in its tag, over @BASE@.
#
#   irm https://github.com/Hzxon-Organization/webchat/releases/latest/download/install-desktop.ps1 | iex
#
# The installer runs silently and installs for you alone, with no administrator prompt.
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
