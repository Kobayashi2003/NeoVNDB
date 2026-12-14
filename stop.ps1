# Stops what .\start.ps1 started, from any window. Pass -Force to clear
# leftover listeners on 17030-17034 even when .running.json is absent.
param([switch]$Force)
& (Join-Path $PSScriptRoot 'start.ps1') -Stop -Force:$Force
