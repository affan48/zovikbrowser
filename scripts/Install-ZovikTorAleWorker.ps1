#Requires -Version 5.1
#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('\A[0-9a-f]{32}\z')]
    [string] $Deployment,
    [Parameter(Mandatory)]
    [ValidateRange(1024, 65535)]
    [int] $SocksPort,
    [Parameter(Mandatory)]
    [ValidatePattern('\A[0-9a-fA-F]{64}\z')]
    [string] $NativeSourceSha256,
    [Parameter(Mandatory)]
    [ValidatePattern('\AS-1-5-21-(?:[0-9]+-){3}[0-9]+\z')]
    [string] $ReaderSid,
    [ValidatePattern('\A[0-9a-fA-F]{64}\z')]
    [string] $PagePayloadSha256
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$programData = [Environment]::GetFolderPath('CommonApplicationData')
$root = Join-Path $programData 'ZovikTorWorkers'
$directory = Join-Path $root $Deployment
$compiler = Join-Path ([Environment]::GetFolderPath('Windows')) 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$sources = @('WfpTorPolicy.cs', 'AleApplicationPolicy.cs', 'AppContainerHost.cs', 'AleWorkerHost.cs')
$snapshots = @{}
$sha = [Security.Cryptography.SHA256]::Create()
try {
    $fileDigests = foreach ($name in $sources) {
        $snapshots[$name] = [IO.File]::ReadAllBytes((Join-Path $project "native/tor-isolation/$name"))
        [BitConverter]::ToString($sha.ComputeHash($snapshots[$name])).Replace('-', '')
    }
    $digest = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes(($fileDigests -join ':')))).Replace('-', '')
}
finally { $sha.Dispose() }
if ($digest -ne $NativeSourceSha256) { throw 'The reviewed native source digest changed.' }

function New-ProtectedDirectory([string] $Path) {
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true, $false)
    $acl.SetOwner((New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'))
    foreach ($entry in @(
        @{ Sid = 'S-1-5-32-544'; Access = 'FullControl' },
        @{ Sid = 'S-1-5-18'; Access = 'FullControl' },
        @{ Sid = 'S-1-5-32-545'; Access = 'ReadAndExecute' },
        @{ Sid = 'S-1-15-2-1'; Access = 'ReadAndExecute' }
    )) {
        $sid = New-Object Security.Principal.SecurityIdentifier $entry.Sid
        $rule = New-Object Security.AccessControl.FileSystemAccessRule(
            $sid, $entry.Access, 'ContainerInherit,ObjectInherit', 'None', 'Allow')
        $acl.AddAccessRule($rule)
    }
    [IO.Directory]::CreateDirectory($Path, $acl) | Out-Null
}

if (-not (Test-Path -LiteralPath $root)) { New-ProtectedDirectory $root }
$rootInfo = Get-Item -LiteralPath $root
$rootAcl = Get-Acl -LiteralPath $root
if (($rootInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
    $rootAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne 'S-1-5-32-544' -or
    -not $rootAcl.AreAccessRulesProtected) { throw 'Unexpected ZOVIK staging root ownership or permissions.' }
$writeMask = [Security.AccessControl.FileSystemRights]'Write,Delete,ChangePermissions,TakeOwnership,DeleteSubdirectoriesAndFiles'
foreach ($entry in $rootAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    if ($entry.AccessControlType -eq 'Allow' -and ($entry.FileSystemRights -band $writeMask) -ne 0 -and
        $entry.IdentityReference.Value -notin @('S-1-5-32-544', 'S-1-5-18')) {
        throw 'The worker staging root permits writes from an unexpected principal.'
    }
}
if ($PagePayloadSha256 -and $SocksPort -eq 65535) { throw 'Invalid reserved page relay port.' }
if (Test-Path -LiteralPath $directory) { throw 'Deployment already exists. Use a fresh deployment ID.' }
New-ProtectedDirectory $directory
try {
    $electron = (Resolve-Path -LiteralPath (Join-Path $project 'node_modules/electron/dist')).Path
    foreach ($item in (Get-ChildItem -LiteralPath $electron -Force -Recurse)) {
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'The Electron distribution contains a reparse point.' }
    }
    foreach ($item in (Get-ChildItem -LiteralPath $electron -Force)) {
        if ($item.Name -eq 'debug.log') { continue }
        Copy-Item -LiteralPath $item.FullName -Destination $directory -Recurse
    }
    Move-Item -LiteralPath (Join-Path $directory 'electron.exe') -Destination (Join-Path $directory 'ZovikTorWorker.exe')
    $wer = Join-Path $directory 'electron_wer.dll'
    if (Test-Path -LiteralPath $wer) { Move-Item -LiteralPath $wer -Destination (Join-Path $directory 'ZovikTorWorker_wer.dll') }
    $app = New-Item -ItemType Directory -Path (Join-Path $directory 'worker-app')
    foreach ($file in @('tor-isolated-worker.js', 'tor-worker-channel.js', 'tor-view.js', 'tor-address.js', 'security.js', 'downloads.js', 'navigation.js', 'tor-release.js')) {
        Copy-Item -LiteralPath (Join-Path $project "dist-electron/main/$file") -Destination $app.FullName
    }
    $shaModule = New-Item -ItemType Directory -Path (Join-Path $app.FullName 'node_modules/js-sha3') -Force
    Copy-Item -LiteralPath (Join-Path $project 'node_modules/js-sha3/src/sha3.js') -Destination (Join-Path $shaModule.FullName 'index.js')
    [IO.File]::WriteAllText((Join-Path $app.FullName 'package.json'),
        '{"name":"zovik-tor-worker","version":"0.0.0","main":"tor-isolated-worker.js"}')
    if ($PagePayloadSha256) {
        # Pin the copied Electron distribution and all worker code, including dependencies.
        $files = Get-ChildItem -LiteralPath $directory -File -Force -Recurse
        $entries = foreach ($file in $files) {
            $relative = $file.FullName.Substring($directory.Length + 1).Replace('\', '/')
            $relative + ':' + (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
        }
        [Array]::Sort($entries, [StringComparer]::Ordinal)
        $sha = [Security.Cryptography.SHA256]::Create()
        try {
            $payload = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes(($entries -join [char]10)))).Replace('-', '')
        } finally { $sha.Dispose() }
        if ($payload -ne $PagePayloadSha256) { throw 'Page worker payload mismatch. No filters applied.' }
    }
    New-Item -ItemType File -Path (Join-Path $directory 'launch.guard') | Out-Null
    $protectedSources = foreach ($name in $sources) {
        $destination = Join-Path $directory $name
        [IO.File]::WriteAllBytes($destination, $snapshots[$name])
        $destination
    }
    foreach ($target in @('AleApplicationPolicy', 'AleWorkerHost')) {
        & $compiler /nologo /target:exe /platform:x64 "/main:$target" ('/out:' + (Join-Path $directory "$target.exe")) $protectedSources
        if ($LASTEXITCODE -ne 0) { throw "Could not compile $target." }
        $binary = Join-Path $directory "$target.exe"
        $binaryAcl = Get-Acl -LiteralPath $binary
        $binaryAcl.SetOwner((New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'))
        Set-Acl -LiteralPath $binary -AclObject $binaryAcl
    }
    Write-Output "Applying persistent deny filters to deployment $Deployment. Permitted tuple: IPv4 TCP 127.0.0.1:$SocksPort."
    [IO.File]::WriteAllText((Join-Path $directory 'policy.port'), [string]$SocksPort)
    $portAcl = Get-Acl -LiteralPath (Join-Path $directory 'policy.port')
    $portAcl.SetOwner((New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544'))
    Set-Acl -LiteralPath (Join-Path $directory 'policy.port') -AclObject $portAcl
    & (Join-Path $directory 'AleApplicationPolicy.exe') install $Deployment $SocksPort $ReaderSid
    if ($LASTEXITCODE -ne 0) { throw 'WFP read-back failed. Preserve the staged identity and use the matching rollback.' }
    if ($PagePayloadSha256) {
        # Publish only after the WFP transaction and its read-back succeed.
        $record = [ordered]@{ id = $Deployment; relay = $SocksPort; native = $digest; payload = $payload }
        [IO.File]::WriteAllText((Join-Path $directory 'page-v1.json'), ($record | ConvertTo-Json -Compress))
    }
}
catch {
    Write-Warning "The protected directory is retained at $directory for scoped rollback. No worker was started by this script."
    throw
}
