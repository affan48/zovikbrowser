#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('\A[0-9a-f]{32}\z')]
    [string] $Deployment,
    [Parameter(Mandatory)]
    [ValidateRange(1024, 65535)]
    [int] $SocksPort
)

$ErrorActionPreference = 'Stop'
$root = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'ZovikTorWorkers'
$directory = Join-Path $root $Deployment
$resolved = (Resolve-Path -LiteralPath $directory).Path
if ((Split-Path -Parent $resolved) -ne $root -or $resolved -ne $directory) { throw 'Unexpected worker directory.' }
$policy = Join-Path $directory 'AleApplicationPolicy.exe'
$portFile = Join-Path $directory 'policy.port'
$items = @($root, $directory)
if (Test-Path -LiteralPath $policy) { $items += $policy }
if (Test-Path -LiteralPath $portFile) { $items += $portFile }
foreach ($path in $items) {
    $item = Get-Item -LiteralPath $path
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Reparse points are forbidden.' }
    $acl = Get-Acl -LiteralPath $path
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne 'S-1-5-32-544') {
        throw 'The installed worker or its parent has unexpected ownership.'
    }
}
if (Test-Path -LiteralPath $portFile) {
    if ([IO.File]::ReadAllText($portFile) -ne [string]$SocksPort) { throw 'Rollback SOCKS port does not match the installed policy.' }
    if (-not (Test-Path -LiteralPath $policy)) { throw 'The policy helper is missing. The staged worker was preserved.' }
    & $policy remove $Deployment $SocksPort
    if ($LASTEXITCODE -ne 0) { throw 'Rollback did not verify the exact policy or the worker is still active. No files were removed.' }
}
# Drop the reviewed executable identity only after the exact filters have been deleted.
# A Chromium child can briefly retain the executable after the job closes.
$entries = @(Get-ChildItem -LiteralPath $resolved -Force -Recurse | Sort-Object { $_.FullName.Length } -Descending)
foreach ($entry in $entries) {
    if (-not $entry.FullName.StartsWith($resolved + '\', [StringComparison]::OrdinalIgnoreCase) -or
        ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unexpected deployment entry.' }
}
foreach ($entry in $entries) {
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
            if ($entry.PSIsContainer) { [IO.Directory]::Delete($entry.FullName, $false) }
            else { Remove-Item -LiteralPath $entry.FullName -Force -ErrorAction Stop }
            break
        } catch {
            if ($attempt -eq 19) { throw }
            Start-Sleep -Milliseconds 500
        }
    }
}
[IO.Directory]::Delete($resolved, $false)
