#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('\A[0-9a-f]{32}\z')][string] $Deployment,
    [Parameter(Mandatory)][ValidateRange(1024, 65534)][int] $SocksPort,
    [Parameter(Mandatory)][ValidatePattern('\A[0-9a-fA-F]{64}\z')][string] $NativeSourceSha256,
    [Parameter(Mandatory)][ValidatePattern('\AS-1-5-21-(?:[0-9]+-){3}[0-9]+\z')][string] $ReaderSid,
    [switch] $ManagedDaemon,
    [ValidatePattern('\A[0-9a-fA-F]{64}\z')][string] $LoopbackSourceSha256
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$control = (Resolve-Path -LiteralPath (Join-Path $project ".runtime/tor-ale-tests/$Deployment")).Path
$expected = Join-Path $project ".runtime\tor-ale-tests\$Deployment"
if ($control -ne $expected -or ((Get-Item -LiteralPath $control).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Unexpected trial directory.'
}
$packet = Join-Path $env:SystemRoot 'System32/pktmon.exe'
$stagingRoot = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'ZovikTorWorkers'
$directory = Join-Path $stagingRoot $Deployment
if (Test-Path -LiteralPath $directory) { throw 'This trial requires a fresh dedicated worker identity.' }
if ($ManagedDaemon -and $LoopbackSourceSha256) { throw 'Use the controlled canaries for loopback capture.' }
$filterNames = @(('ZovikT' + $Deployment.Substring(0,8)), ('Zovik4' + $Deployment.Substring(0,8)), ('Zovik6' + $Deployment.Substring(0,8)))
$capture = $false
$filters = $false
$successful = $false
$cleanup = $false
$message = ''
function Packet([string[]] $Arguments) {
    $output = & $packet @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) { throw ($output | Out-String) }
    return ($output | Out-String).Trim()
}
function Flag([string] $File) {
    [IO.File]::WriteAllText((Join-Path $control $File), '1')
}
function Wait-Flag([string] $File, [int] $Seconds = 70) {
    $until = [DateTime]::UtcNow.AddSeconds($Seconds)
    while (-not (Test-Path -LiteralPath (Join-Path $control $File))) {
        if ([DateTime]::UtcNow -gt $until -or (Test-Path -LiteralPath (Join-Path $control 'abort'))) {
            throw ('Coordinator did not complete ' + $File)
        }
        Start-Sleep -Milliseconds 200
    }
}

function Run-LoopbackCapture {
    $source = Join-Path $directory 'NpcapLoopbackProbe.cs'
    $exe = Join-Path $directory 'NpcapLoopbackProbe.exe'
    Copy-Item -LiteralPath (Join-Path $project 'tests/fixtures/NpcapLoopbackProbe.cs') -Destination $source
    if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ne $LoopbackSourceSha256) {
        throw 'The loopback capture source did not match its reviewed digest.'
    }
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    & $compiler /nologo /target:exe ("/out:$exe") $source
    if ($LASTEXITCODE -ne 0) { throw 'The loopback capture helper did not compile.' }
    foreach ($phase in @('control','worker')) {
        $output = Join-Path $control "$phase-capture.txt"
        $errorLog = Join-Path $control "$phase-capture.err"
        $done = Join-Path $control "$phase-done"
        $run = Start-Process -FilePath $exe -ArgumentList @([string]$SocksPort, ('"' + $done + '"')) `
            -RedirectStandardOutput $output -RedirectStandardError $errorLog -WindowStyle Hidden -PassThru
        try {
            $until = [DateTime]::UtcNow.AddSeconds(12)
            while (-not (Select-String -LiteralPath $output -Pattern '^READY$' -Quiet)) {
                if ($run.HasExited -or [DateTime]::UtcNow -ge $until) { throw 'The loopback capture failed to start.' }
                Start-Sleep -Milliseconds 100
            }
            Flag "$phase-ready"
            Wait-Flag "$phase-done" 60
            if (-not $run.WaitForExit(5000) -or $run.ExitCode -ne 0) { throw 'The scoped loopback capture failed.' }
        } finally {
            if (-not $run.HasExited) { $run.Kill(); $run.WaitForExit() }
            $run.Dispose()
        }
    }
}

try {
    if ($ManagedDaemon) {
        [IO.File]::WriteAllLines((Join-Path $control 'packet-monitor-status.txt'), @(
            (Packet @('status')), (Packet @('filter','list'))
        ))
    }
    if (-not $ManagedDaemon -and -not $LoopbackSourceSha256 -and ((Packet @('status')) -notmatch 'Packet Monitor is not running' -or
        (Packet @('filter','list')) -notmatch '\APacket Filters:\s+None\s*\z')) {
        throw 'Packet Monitor already has a capture or configured filters.'
    }
    & (Join-Path $PSScriptRoot 'Install-ZovikTorAleWorker.ps1') -Deployment $Deployment -SocksPort $SocksPort -NativeSourceSha256 $NativeSourceSha256 -ReaderSid $ReaderSid *>&1 |
        Out-File -LiteralPath (Join-Path $control 'setup.log') -Encoding UTF8
    if ($ManagedDaemon) {
        Flag 'worker-ready'
        Wait-Flag 'worker-done' 155
    } elseif ($LoopbackSourceSha256) {
        Run-LoopbackCapture
    } else {
        $filters = $true
        Packet @('filter','add',$filterNames[0],'-i','127.0.0.1','-p',[string]$SocksPort) | Out-Null
        Packet @('filter','add',$filterNames[1],'-i','127.0.0.1','-p',[string]($SocksPort + 1)) | Out-Null
        Packet @('filter','add',$filterNames[2],'-i','::1','-p',[string]($SocksPort + 1)) | Out-Null
        foreach ($phase in @('control','worker')) {
            $etl = Join-Path $control "$phase.etl"
            Packet @('start','--capture','--pkt-size','128','--file-size','16','--file-name',$etl) | Out-Null
            $capture = $true
            Flag "$phase-ready"
            Wait-Flag "$phase-done"
            Packet @('stop') | Out-Null
            $capture = $false
            Packet @('etl2pcap',$etl,'--out',(Join-Path $control "$phase.pcapng")) | Out-Null
            Packet @('etl2pcap',$etl,'--drop-only','--out',(Join-Path $control "$phase-dropped.pcapng")) | Out-Null
        }
        # Read the existing WFP buffer for this exact image. Global collection is untouched.
        $netsh = Join-Path $env:SystemRoot 'System32/netsh.exe'
        $image = Join-Path $directory 'ZovikTorWorker.exe'
        & $netsh wfp show netevents ('file=' + (Join-Path $control 'worker-wfp-events.xml')) ('appid=' + $image) *>&1 |
            Out-File -LiteralPath (Join-Path $control 'netevents.log') -Encoding UTF8
    }
    $successful = $true
}
catch {
    $message = $_.Exception.Message
}
finally {
    try {
        if (Test-Path -LiteralPath $directory) {
            & (Join-Path $PSScriptRoot 'Remove-ZovikTorAleWorker.ps1') -Deployment $Deployment -SocksPort $SocksPort
        }
        if (Test-Path -LiteralPath $directory) { throw 'The protected worker staging directory still exists.' }
        if ($ManagedDaemon -and -not (Test-Path -LiteralPath (Join-Path $control 'keep-existing-root')) -and (Test-Path -LiteralPath $stagingRoot)) {
            $rootInfo = Get-Item -LiteralPath $stagingRoot
            $rootAcl = Get-Acl -LiteralPath $stagingRoot
            if ($rootInfo.FullName -ne $stagingRoot -or ($rootInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
                $rootAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne 'S-1-5-32-544' -or
                -not $rootAcl.AreAccessRulesProtected) { throw 'Unexpected ZOVIK staging root ownership or permissions.' }
            if ($rootInfo.GetFileSystemInfos().Length -eq 0) { [IO.Directory]::Delete($stagingRoot, $false) }
        }
        $cleanup = $true
    } catch { $message += ' Rollback: ' + $_.Exception.Message }
    try {
        if ($capture) { Packet @('stop') | Out-Null }
        if ($filters) {
            $current = Packet @('filter','list')
            $actual = @([regex]::Matches($current, '(?m)^[ \t]*\d+[ \t]+(Zovik[46T][0-9a-f]{8})[ \t]+(?:127\.0\.0\.1|::1)[ \t]+\d+[ \t]*\r?$') |
                ForEach-Object { $_.Groups[1].Value })
            if ($current -match '\APacket Filters:\s+None\s*\z' -or
                ($actual.Count -gt 0 -and [regex]::Matches($current, '(?m)^\s*\d+[:.]?\s+').Count -eq $actual.Count -and
                 @($actual | Where-Object { $_ -cnotin $filterNames }).Count -eq 0)) {
                Packet @('filter','remove') | Out-Null
                if ((Packet @('filter','list')) -notmatch '\APacket Filters:\s+None\s*\z') {
                    throw 'The temporary packet filters remain installed.'
                }
            } else { throw 'Packet capture filter ownership could not be verified. Existing filters were preserved.' }
        }
    } catch { $cleanup = $false; $message += ' Packet cleanup: ' + $_.Exception.Message }
    $report = @{ Successful = $successful; Cleanup = $cleanup; Message = $message }
    [IO.File]::WriteAllText((Join-Path $control 'elevated-result.json'), ($report | ConvertTo-Json -Compress))
}
if (-not ($successful -and $cleanup)) { exit 1 }
