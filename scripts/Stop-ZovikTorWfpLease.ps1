#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('\AZovik\.Tor\.[0-9a-f]{32}\z')]
    [string] $Profile
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$leaseDirectory = Join-Path (Join-Path $project '.runtime/tor-wfp') $Profile
if (-not (Test-Path -LiteralPath $leaseDirectory -PathType Container)) { throw 'The named ZOVIK lease directory was not found.' }
$directory = Get-Item -LiteralPath $leaseDirectory
if (($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'The lease directory must not be a reparse point.' }
$stop = Join-Path $leaseDirectory 'stop'
if (-not (Test-Path -LiteralPath $stop)) {
    $handle = [IO.File]::Open($stop, [IO.FileMode]::CreateNew)
    $handle.Dispose()
}
Write-Output 'Requested closure of the named dynamic lease.'
