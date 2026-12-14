#requires -Version 7
<#
.SYNOPSIS
    Starts the whole stack, and stops it again on Ctrl+C.

.DESCRIPTION
    Five processes: the read API, the image mirror, the user service, Next, and
    the edge in front of all four. Each runs from its own directory, because
    each reads the .env beside it and several settings in those files are paths
    relative to it -- Caddy's image roots and the dump directory among them.

    The Go services are built first and run as binaries rather than through
    `go run`, which would put a second process between this script and the
    server and leave the real one behind when the wrapper is killed.

.PARAMETER NoImages
    Draw the site without fetching a single cover or screenshot. For working on
    it away from the machine holding the image mirror, where every image is a
    request that has to time out before the page gives up on it. The boxes are
    still drawn at the size the image would have taken.

.PARAMETER Build
    Build everything first and run what was built: the Go services, and the
    frontend's production build, served by `next start`. Without it the Go
    services run their existing build (a missing one stops the script) and the
    frontend runs the dev server, which reads the source and needs no build.

.PARAMETER BuildBackend
    Build only the Go services; the frontend runs the dev server.

.PARAMETER BuildFrontend
    Build only the frontend, and serve that build.

.PARAMETER NoBrowser
    Do not open the site in the browser once it answers.

.PARAMETER Stop
    Stop what a previous run started, and exit.

.PARAMETER Force
    Take a port that is already in use, killing whatever holds it. Without
    this, a busy port stops the script.

.EXAMPLE
    .\start.ps1 -Build
    .\start.ps1
    .\start.ps1 -BuildBackend
    .\start.ps1 -BuildFrontend
    .\start.ps1 -Stop
#>
[CmdletBinding()]
param(
    [switch]$Build,
    [switch]$BuildBackend,
    [switch]$BuildFrontend,
    [switch]$NoBrowser,
    [switch]$NoImages,
    [switch]$Stop,
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# The readiness checks below poll with Invoke-WebRequest, whose progress bar
# paints over this script's own output and leaves pieces of itself behind.
$ProgressPreference = 'SilentlyContinue'

$root = $PSScriptRoot
$pidFile = Join-Path $root '.running.json'

# Settings the edge must agree with -- the three services' ports and the image
# directory -- are read from the services' .env files rather than repeated
# here, so changing one there cannot leave this script or the edge on the old
# value. Each falls back to the default the service itself would use. Next and
# the edge have no .env of their own: NEOVNDB_WEB_PORT and NEOVNDB_EDGE_PORT
# move them, and otherwise they keep 17034 and 17030.
#
# A real environment variable outranks the file, as it does in the services
# themselves -- otherwise a port set in the environment would move the service
# while this script and the edge kept looking for it on the old one.
function Get-EnvValue {
    param([string]$Dir, [string]$Key, [string]$Fallback)
    $fromEnv = [Environment]::GetEnvironmentVariable($Key)
    if ($fromEnv) { return $fromEnv }
    $file = Join-Path $Dir '.env'
    if (Test-Path $file) {
        $line = Select-String -Path $file -Pattern "^\s*(?:export\s+)?$Key\s*=\s*(.*)$" -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($line) {
            $raw = $line.Matches[0].Groups[1].Value.Trim()
            if ($raw -match '^"([^"]*)"(?:\s*#.*)?$' -or $raw -match "^'([^']*)'(?:\s*#.*)?$") {
                $val = $Matches[1]
                if ($val -ne '') { return $val }
                return $Fallback
            }
            # Unquoted values may carry an inline comment (at start or after whitespace).
            $raw = ($raw -replace '(?:^|\s+)#.*$', '').Trim()
            if ($raw -ne '') { return $raw }
        }
    }
    return $Fallback
}

function Get-EnvPort {
    param([string]$Dir, [string]$Key, [int]$Fallback)
    return [int](Get-EnvValue $Dir $Key $Fallback)
}

# A directory setting is relative to the service that reads it.
function Get-EnvDir {
    param([string]$Dir, [string]$Key, [string]$Fallback)
    $path = Get-EnvValue $Dir $Key $Fallback
    if (-not [System.IO.Path]::IsPathRooted($path)) { $path = Join-Path $Dir $path }
    return [System.IO.Path]::GetFullPath($path)
}

$vndbDir  = Join-Path $root 'backend/vndb'
$usersDir = Join-Path $root 'backend/users'
$webDir   = Join-Path $root 'frontend'
$edgeDir  = Join-Path $root 'edge'
# Each service logs beside itself unless $env:NEOVNDB_LOG_DIR gathers them in one
# folder; a relative path is relative to this folder.
$logDir = if ($env:NEOVNDB_LOG_DIR) { [IO.Path]::GetFullPath($env:NEOVNDB_LOG_DIR, $root) }

$ports = @{
    api    = Get-EnvPort $vndbDir  'NEOVNDB_PORT'        17031
    img    = Get-EnvPort $vndbDir  'NEOVNDB_IMAGE_PORT'  17032
    users  = Get-EnvPort $usersDir 'NEOVNDB_USERS_PORT'  17033
    web    = Get-EnvPort $webDir   'NEOVNDB_WEB_PORT'    17034
    edge   = Get-EnvPort $edgeDir  'NEOVNDB_EDGE_PORT'   17030
}

# The outbound proxy, by the rule in D:\Program\Code\AGENTS.md: HTTPS_PROXY,
# then HTTP_PROXY, else the proxy Windows is set to use (which Clash
# switches), else none. The Go services resolve it themselves on every
# request; Next does not -- next/font fetches Google Fonts at build time and
# in `next dev`, and reads only the environment -- so the frontend is handed
# this. NeoVNDB has no proxy setting of its own.
function Get-OutboundProxy {
    foreach ($value in $env:HTTPS_PROXY, $env:https_proxy, $env:HTTP_PROXY, $env:http_proxy) {
        if ($value) { return $value }
    }
    $settings = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
    if (-not $settings) { return $null }
    $enable = $settings.PSObject.Properties['ProxyEnable']
    $server = $settings.PSObject.Properties['ProxyServer']
    if (-not $enable -or $enable.Value -ne 1 -or -not $server -or -not $server.Value) { return $null }
    # Either "host:port" for every scheme, or "http=host:port;https=host:port;...".
    $address = $server.Value
    if ($address -match '(?:^|;)https=([^;]+)') { $address = $Matches[1] }
    elseif ($address -match '(?:^|;)http=([^;]+)') { $address = $Matches[1] }
    elseif ($address -match '=') { return $null }
    if ($address -notmatch '://') { $address = "http://$address" }
    return $address
}

# Runs $Action with the proxy in HTTPS_PROXY, for the frontend only: left in
# this script's environment it would reach the Go services too, where a set
# variable outranks the system proxy and switching Clash would no longer move
# them.
function Invoke-WithProxy {
    param([scriptblock]$Action)
    $before = $env:HTTPS_PROXY
    $env:HTTPS_PROXY = Get-OutboundProxy
    try { & $Action } finally { $env:HTTPS_PROXY = $before }
}

function Write-Step { param([string]$Text) Write-Host "  $Text" -ForegroundColor DarkGray }
function Write-Good { param([string]$Text) Write-Host "  $Text" -ForegroundColor Green }
function Write-Bad  { param([string]$Text) Write-Host "  $Text" -ForegroundColor Red }

function Get-Listener {
    param([int]$Port)
    $c = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($c) { return $c.OwningProcess }
    return $null
}

function Stop-Tree {
    param([int]$ProcessId)
    try { Stop-Process -Id $ProcessId -Force -ErrorAction Stop } catch { }
}

function Parse-RecordedTime {
    param($Value)
    if ($null -eq $Value) { return $null }
    if ($Value -is [DateTimeOffset]) { return $Value }
    if ($Value -is [DateTime]) { return [DateTimeOffset]$Value }
    $parsed = [DateTimeOffset]::MinValue
    if ([DateTimeOffset]::TryParse(
            [string]$Value,
            [System.Globalization.CultureInfo]::InvariantCulture,
            [System.Globalization.DateTimeStyles]::RoundtripKind,
            [ref]$parsed)) {
        return $parsed
    }
    return $null
}

function Stop-Everything {
    param([switch]$IncludeListeners)
    $stopped = 0
    $hadRun = Test-Path $pidFile
    if ($hadRun) {
        $entries = @()
        try {
            $raw = Get-Content $pidFile -Raw -ErrorAction Stop
            if ($raw -and $raw.Trim()) {
                $entries = @($raw | ConvertFrom-Json -ErrorAction Stop)
            }
        } catch {
            Write-Step "ignoring unreadable $pidFile"
        }
        foreach ($entry in $entries) {
            if ($null -eq $entry) { continue }
            $pidProp = $entry.PSObject.Properties['ProcessId']
            if (-not $pidProp -or -not $pidProp.Value) { continue }
            $entryPid = 0
            try { $entryPid = [int]$pidProp.Value } catch { continue }
            $p = Get-Process -Id $entryPid -ErrorAction SilentlyContinue
            # A pid is reused freely once its process is gone, so the recorded
            # start time is what says this is still the process we launched.
            # Compare UTC ticks via DateTimeOffset because PowerShell 7's
            # ConvertFrom-Json parses ISO-8601 strings directly into DateTime.
            $startProp = $entry.PSObject.Properties['StartTime']
            $recorded = if ($startProp) { Parse-RecordedTime $startProp.Value } else { $null }
            $live = if ($p) { try { [DateTimeOffset]$p.StartTime } catch { $null } } else { $null }
            if ($p -and $recorded -and $live -and $live.ToUniversalTime().Ticks -eq $recorded.ToUniversalTime().Ticks) {
                Stop-Tree $entryPid
                $stopped++
            }
        }
        Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    }
    # Next spawns a child worker that outlives its launcher process, so when a
    # run was recorded (or explicitly forced) also clear any lingering listener.
    if ($hadRun -or $IncludeListeners) {
        foreach ($port in $ports.Values) {
            $owner = Get-Listener $port
            if ($owner) { Stop-Tree $owner; $stopped++ }
        }
    }
    return $stopped
}

if ($Stop) {
    $n = Stop-Everything -IncludeListeners:$Force
    if ($n -gt 0) { Write-Good "stopped $n process(es)" } else { Write-Step 'nothing was running' }
    return
}

# --- Prerequisites --------------------------------------------------------

Write-Host "`nNeoVNDB" -ForegroundColor Cyan
foreach ($tool in 'go', 'node', 'pnpm', 'caddy') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        Write-Bad "$tool is not on PATH"
        return
    }
}
if (-not (Test-Path (Join-Path $webDir 'node_modules'))) {
    Write-Bad 'frontend dependencies are not installed; run `pnpm install` in frontend/'
    return
}

$busy = @()
foreach ($name in $ports.Keys) {
    $owner = Get-Listener $ports[$name]
    if ($owner) { $busy += [pscustomobject]@{ Name = $name; Port = $ports[$name]; ProcessId = $owner } }
}
if ($busy) {
    if ($Force) {
        foreach ($b in $busy) {
            Write-Step "taking port $($b.Port) from pid $($b.ProcessId)"
            Stop-Tree $b.ProcessId
        }
        Start-Sleep -Milliseconds 800
    } else {
        foreach ($b in $busy) { Write-Bad "port $($b.Port) ($($b.Name)) is in use by pid $($b.ProcessId)" }
        Write-Step 'pass -Force to take them, or -Stop to clear a previous run'
        return
    }
}

# A frontend built in this run is the one served; otherwise the dev server.
$builtWeb = $Build -or $BuildFrontend

# Passed to the frontend, and read by it at build time: the build below, or in
# `next dev` the dev server's own environment, so setting it here is enough.
# Always assigned, so that leaving the switch off actually turns images back on.
$env:NEXT_PUBLIC_NO_IMAGES = if ($NoImages) { '1' } else { '' }

# The edge is told where everything is, so a port changed in an .env moves
# the edge's upstream with it instead of leaving it pointing at the default.
$env:NEOVNDB_BIND       = ":$($ports.edge)"
$env:VNDBSERVE_UPSTREAM = "127.0.0.1:$($ports.api)"
$env:IMGSERVE_UPSTREAM  = "127.0.0.1:$($ports.img)"
$env:USERSERVE_UPSTREAM = "127.0.0.1:$($ports.users)"
$env:NEXT_UPSTREAM      = "127.0.0.1:$($ports.web)"
# The edge serves stored images straight off disk, from where the mirror puts them.
$env:NEOVNDB_IMAGE_DIR         = Get-EnvDir $vndbDir 'NEOVNDB_IMAGE_DIR' '../../data/images'
# Server-rendered pages reach the read API through the edge started below, so
# they follow it when it moves -- unless the environment already names another.
if (-not $env:NEOVNDB_API_BASE) {
    $env:NEOVNDB_API_BASE = "http://127.0.0.1:$($ports.edge)/vndbserve"
}

# --- Build ----------------------------------------------------------------
# Before anything starts: on Windows a running binary cannot be overwritten,
# so building afterwards would fail on the second run of the day.

if ($Build -or $BuildBackend) {
    Write-Step 'building backend/vndb'
    & go -C $vndbDir build -o bin/neovndb.exe ./cmd/neovndb
    if ($LASTEXITCODE -ne 0) { Write-Bad 'build failed'; return }

    Write-Step 'building backend/users'
    & go -C $usersDir build -o bin/users.exe ./cmd/users
    if ($LASTEXITCODE -ne 0) { Write-Bad 'build failed'; return }
}

if ($builtWeb) {
    Write-Step 'building frontend (production)'
    Push-Location $webDir
    try { $log = Invoke-WithProxy { pnpm build 2>&1 } } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) {
        $log | Select-Object -Last 20 | ForEach-Object { Write-Host "    $_" -ForegroundColor DarkGray }
        Write-Bad 'next build failed'
        return
    }
}

$missing = @(
    (Join-Path $vndbDir 'bin/neovndb.exe'),
    (Join-Path $usersDir 'bin/users.exe')
) | Where-Object { -not (Test-Path $_) }
if ($missing) {
    foreach ($m in $missing) { Write-Bad "not built: $m" }
    Write-Step 'run again with -Build or -BuildBackend'
    return
}

# --- Start ----------------------------------------------------------------

$started = [System.Collections.Generic.List[object]]::new()

function Start-Child {
    param(
        [string]$Name,
        [string]$Dir,
        [string]$File,
        [string[]]$Arguments,
        [string]$LogStem
    )
    $logAt = $logDir ?? $Dir
    New-Item -ItemType Directory -Force -Path $logAt | Out-Null
    $proc = Start-Process -FilePath $File -ArgumentList $Arguments `
        -WorkingDirectory $Dir -PassThru -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logAt "$LogStem.out.log") `
        -RedirectStandardError  (Join-Path $logAt "$LogStem.err.log")
    $when = try { $proc.StartTime.ToString('o') } catch { '' }
    $started.Add([pscustomobject]@{
        Name      = $Name
        ProcessId = $proc.Id
        StartTime = $when
        Log       = Join-Path $logAt "$LogStem.err.log"
    })
    return $proc
}

# Next runs straight through node rather than a pnpm shim, so Stop-Tree reaches
# the server itself.
$nextBin = Join-Path $webDir 'node_modules/next/dist/bin/next'
# On the loopback: only the edge faces outward, and Next's default is every
# address.
$webArgs = @($nextBin, ($builtWeb ? 'start' : 'dev'), '-H', '127.0.0.1', '-p', "$($ports.web)")

Start-Child 'api'   $vndbDir  (Join-Path $vndbDir  'bin/neovndb.exe') @('serve')  'api'    | Out-Null
Start-Child 'img'   $vndbDir  (Join-Path $vndbDir  'bin/neovndb.exe') @('images') 'img'    | Out-Null
Start-Child 'users' $usersDir (Join-Path $usersDir 'bin/users.exe')   @()         'users'  | Out-Null
Invoke-WithProxy { Start-Child 'web' $webDir 'node' $webArgs 'next' } | Out-Null
Start-Child 'edge'  $edgeDir  'caddy'                                @('run')    'caddy'  | Out-Null

$started | ConvertTo-Json -AsArray | Set-Content $pidFile -Encoding utf8

# --- Wait for each to answer ---------------------------------------------

function Wait-Ready {
    param([string]$Url, [int]$Seconds)
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        try {
            Invoke-WebRequest -Uri $Url -TimeoutSec 3 -UseBasicParsing | Out-Null
            return $true
        } catch {
            # A 4xx still means something is listening and routing; anything
            # else means nothing is there yet.
            if ($_.Exception -is [System.Net.Http.HttpRequestException] -and
                $null -ne $_.Exception.StatusCode) { return $true }
        }
        Start-Sleep -Milliseconds 400
    }
    return $false
}

$checks = @(
    @{ Name = 'api';   Url = "http://127.0.0.1:$($ports.api)/health";   Seconds = 20 },
    @{ Name = 'img';   Url = "http://127.0.0.1:$($ports.img)/health";   Seconds = 20 },
    @{ Name = 'users'; Url = "http://127.0.0.1:$($ports.users)/health"; Seconds = 20 },
    # The dev server compiles the first page on demand, which is the slowest
    # thing here by a wide margin.
    @{ Name = 'web';   Url = "http://127.0.0.1:$($ports.web)/";         Seconds = 120 },
    @{ Name = 'edge';  Url = "http://127.0.0.1:$($ports.edge)/";        Seconds = 30 }
)

Write-Host ''
$failed = @()
foreach ($check in $checks) {
    Write-Host ("  {0,-6}" -f $check.Name) -NoNewline
    if (Wait-Ready $check.Url $check.Seconds) {
        Write-Host 'ok' -ForegroundColor Green
    } else {
        Write-Host 'no answer' -ForegroundColor Red
        $failed += $check.Name
    }
}

if ($failed) {
    Write-Host ''
    foreach ($name in $failed) {
        $entry = $started | Where-Object Name -eq $name
        Write-Bad "$name never answered -- see $($entry.Log)"
        $tail = Get-Content $entry.Log -Tail 3 -ErrorAction SilentlyContinue
        foreach ($line in $tail) { Write-Host "    $line" -ForegroundColor DarkGray }
    }
    Write-Host ''
    $n = Stop-Everything -IncludeListeners
    Write-Step "stopped $n process(es)"
    return
}

Write-Host ''
Write-Good "http://127.0.0.1:$($ports.edge)"
if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$($ports.edge)" }
if ($NoImages) { Write-Step 'images off' }
Write-Step 'Ctrl+C stops everything'
Write-Host ''

# --- Hold, and clean up on the way out ------------------------------------

try {
    while ($true) {
        Start-Sleep -Seconds 2
        $gone = $started | Where-Object { -not (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue) }
        if ($gone) {
            foreach ($g in $gone) { Write-Bad "$($g.Name) exited -- see $($g.Log)" }
            break
        }
    }
} finally {
    Write-Host ''
    $n = Stop-Everything
    Write-Step "stopped $n process(es)"
}
