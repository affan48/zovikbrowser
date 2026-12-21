#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('\AZovik\.Tor\.[0-9a-f]{32}\z')]
    [string] $Profile,
    [Parameter(Mandatory)]
    [ValidateRange(1024, 65535)]
    [int] $SocksPort,
    [Parameter(Mandatory)]
    [ValidatePattern('\A[0-9a-fA-F]{64}\z')]
    [string] $SourceSha256
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$leaseRoot = Join-Path $project '.runtime/tor-wfp'
New-Item -ItemType Directory -Path $leaseRoot -Force | Out-Null
$leaseDirectory = Join-Path $leaseRoot $Profile
New-Item -ItemType Directory -Path $leaseDirectory | Out-Null
$stopFile = Join-Path $leaseDirectory 'stop'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$source = Join-Path $project 'native/tor-isolation/WfpTorPolicy.cs'
$sourceBytes = [IO.File]::ReadAllBytes($source)
$sha = [Security.Cryptography.SHA256]::Create()
try { $digest = [BitConverter]::ToString($sha.ComputeHash($sourceBytes)).Replace('-', '') }
finally { $sha.Dispose() }
if ($digest -ne $SourceSha256) { throw 'The reviewed WFP source digest changed.' }

$systemTemp = (Resolve-Path -LiteralPath (Join-Path $env:SystemRoot 'Temp')).Path
$protectedBuild = Join-Path $systemTemp ('ZovikWfp-' + [Guid]::NewGuid().ToString('N'))
$security = New-Object Security.AccessControl.DirectorySecurity
$security.SetAccessRuleProtection($true, $false)
$admins = New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'
$system = New-Object Security.Principal.SecurityIdentifier 'S-1-5-18'
$security.SetOwner($admins)
foreach ($principal in @($admins, $system)) {
    $rule = New-Object Security.AccessControl.FileSystemAccessRule(
        $principal, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $security.AddAccessRule($rule)
}
[IO.Directory]::CreateDirectory($protectedBuild, $security) | Out-Null
try {
    $snapshot = Join-Path $protectedBuild 'Policy.cs'
    $binary = Join-Path $protectedBuild 'WfpTorPolicy.exe'
    [IO.File]::WriteAllBytes($snapshot, $sourceBytes)
    & $compiler /nologo /target:exe /platform:x64 ('/out:' + $binary) $snapshot
    if ($LASTEXITCODE -ne 0) { throw 'The WFP helper failed to compile.' }

    Write-Output 'Starting a five-minute blocking lease for one ZOVIK AppContainer package SID.'
    Write-Output 'The lease blocks IPv6, non-TCP, and IPv4 TCP addresses or ports outside the selected endpoint.'
    Write-Output 'It adds no persistent rule, loopback exemption, or capability. The rules disappear when the WFP session closes.'
    & $binary $Profile ([string] $SocksPort) $stopFile
    if ($LASTEXITCODE -ne 0) { throw ('The WFP helper exited with code ' + $LASTEXITCODE + '.') }
}
finally {
    $checked = (Resolve-Path -LiteralPath $protectedBuild).Path
    if ($checked -eq $protectedBuild -and (Split-Path -Parent $checked) -eq $systemTemp) {
        Remove-Item -LiteralPath $checked -Recurse -Force
    }
}
