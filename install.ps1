# Installs Liska on Windows, for you only: no administrator rights needed.
#
#   irm https://liska-dev.github.io/install.ps1 | iex
#
# Run it again to update. With options:
#   & ([scriptblock]::Create((irm https://liska-dev.github.io/install.ps1))) -Uninstall
#   -Uninstall           remove Liska and its PATH entry; your settings and sessions stay
#   -Purge               remove Liska and your settings and sessions too
#   -Version v0.1.0      a given release instead of the latest one
#   -InstallDir PATH     where to put it (default %LOCALAPPDATA%\Programs\liska)
#
# It downloads liska-windows-x64.zip from github.com/liska-dev/liska and checks it
# against the release's SHA256SUMS before anything is installed.
param(
    [switch]$Uninstall,
    [switch]$Purge,
    [string]$Version = $(if ($env:LISKA_VERSION) { $env:LISKA_VERSION } else { "latest" }),
    [string]$InstallDir = $(if ($env:LISKA_INSTALL_DIR) { $env:LISKA_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "Programs\liska" }),
    # For tests: leave the user's PATH alone.
    [switch]$KeepPath = [bool]$env:LISKA_KEEP_PATH
)
# `irm ... | iex` runs this in the terminal itself. In a scope of its own, so that no
# setting or function of the script stays there.
& {
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"  # Windows PowerShell downloads slowly while it draws progress
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$Releases = if ($env:LISKA_DOWNLOAD_URL) { $env:LISKA_DOWNLOAD_URL } else { "https://github.com/liska-dev/liska/releases" }
$Asset = "liska-windows-x64.zip"

function Fail([string]$message) { throw "Liska installer: $message" }

# The user's own PATH, from the registry, without expanding %VARIABLES% in it.
function Get-UserPath {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment")
    $value = $key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $key.Close()
    return [string]$value
}
function Same-Folder([string]$a, [string]$b) {
    return [Environment]::ExpandEnvironmentVariables($a).TrimEnd("\") -ieq $b.TrimEnd("\")
}
function Set-UserPath([string[]]$entries) {
    # Keep the value's type: an expandable PATH stays expandable, so that entries
    # like %USERPROFILE%\bin keep working.
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
    $kind = [Microsoft.Win32.RegistryValueKind]::ExpandString
    if ($key.GetValueNames() -contains "Path") { $kind = $key.GetValueKind("Path") }
    $key.SetValue("Path", ($entries -join ";"), $kind)
    $key.Close()
    # Tell Windows, so that terminals opened from now on see the change.
    if (-not ("Liska.Settings" -as [type])) {
        Add-Type -Namespace Liska -Name Settings -MemberDefinition @"
[DllImport("user32.dll", CharSet = CharSet.Unicode)]
public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);
"@
    }
    $result = [UIntPtr]::Zero
    [void][Liska.Settings]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, "Environment", 2, 5000, [ref]$result)
}

# A program that runs cannot be deleted, but it can be moved, into a folder of its own.
function Remove-OrSetAside([string]$path, [string]$folder) {
    try { Remove-Item $path -Force -ErrorAction Stop } catch {
        New-Item $folder -ItemType Directory -Force | Out-Null
        $name = "{0}.old-{1}" -f ((Split-Path $path -Leaf) -replace "\.old-.*$", ""), [Guid]::NewGuid().ToString("N")
        [IO.File]::Move($path, (Join-Path $folder $name))
    }
}

# A running Liska keeps its sessions; stop it before its files go away.
function Stop-Liska {
    $exe = Join-Path $InstallDir "liska.exe"
    if (Test-Path $exe) { try { & $exe server stop *> $null } catch {} }
}

if ($Uninstall -or $Purge) {
    Stop-Liska
    if (Test-Path $InstallDir) { Remove-Item $InstallDir -Recurse -Force }
    if (-not $KeepPath) {
        Set-UserPath @((Get-UserPath) -split ";" | Where-Object { $_ -and -not (Same-Folder $_ $InstallDir) })
    }
    Write-Host "Removed Liska from $InstallDir."
    if ($Purge) {
        foreach ($folder in (Join-Path $env:APPDATA "liska"), (Join-Path $env:LOCALAPPDATA "liska")) {
            if (Test-Path $folder) { Remove-Item $folder -Recurse -Force }
        }
        Write-Host "Removed your settings and sessions."
    } else {
        Write-Host "Your settings and sessions are still in $(Join-Path $env:APPDATA 'liska')."
    }
    return
}

if (-not [Environment]::Is64BitOperatingSystem) { Fail "Liska needs 64-bit Windows" }
$base = if ($Version -eq "latest") { "$Releases/latest/download" } else { "$Releases/download/$Version" }
$work = Join-Path ([IO.Path]::GetTempPath()) ("liska-install-" + [Guid]::NewGuid().ToString("N"))
New-Item $work -ItemType Directory | Out-Null
try {
    Write-Host "Downloading $Asset ($Version)..."
    try {
        Invoke-WebRequest "$base/$Asset" -OutFile (Join-Path $work $Asset) -UseBasicParsing
        Invoke-WebRequest "$base/SHA256SUMS" -OutFile (Join-Path $work "SHA256SUMS") -UseBasicParsing
    } catch { Fail "could not download from ${base}: $($_.Exception.Message)" }
    $expected = $null
    foreach ($line in Get-Content (Join-Path $work "SHA256SUMS")) {
        $parts = $line -split "\s+", 2
        if ($parts.Count -eq 2 -and $parts[1].TrimStart("*") -eq $Asset) { $expected = $parts[0] }
    }
    if (-not $expected) { Fail "SHA256SUMS does not list $Asset" }
    $actual = (Get-FileHash (Join-Path $work $Asset) -Algorithm SHA256).Hash
    if ($actual -ine $expected) { Fail "$Asset does not match its checksum; nothing was installed" }

    $unpacked = Join-Path $work "unpacked"
    Expand-Archive (Join-Path $work $Asset) -DestinationPath $unpacked
    New-Item $InstallDir -ItemType Directory -Force | Out-Null
    # What an update found running and set aside, now that it may have stopped.
    $aside = Join-Path $InstallDir "old"
    Get-ChildItem $aside -File -ErrorAction SilentlyContinue | ForEach-Object {
        try { Remove-Item $_.FullName -Force } catch {}
    }
    # An earlier version of this script left such files where they were. Liska accepts
    # no other file next to its ConPTY, and could open no window any more.
    Get-ChildItem $InstallDir -Recurse -File -Filter "*.old-*" -ErrorAction SilentlyContinue |
        Where-Object { $_.DirectoryName -ne $aside } | ForEach-Object { Remove-OrSetAside $_.FullName $aside }
    foreach ($file in Get-ChildItem $unpacked -Recurse -File) {
        $target = Join-Path $InstallDir $file.FullName.Substring($unpacked.Length + 1)
        New-Item (Split-Path $target) -ItemType Directory -Force | Out-Null
        if (Test-Path $target) { Remove-OrSetAside $target $aside }
        Copy-Item $file.FullName $target
    }
    if ((Test-Path $aside) -and -not (Get-ChildItem $aside)) { Remove-Item $aside -Force }
} finally {
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}

if (-not $KeepPath) {
    $entries = @((Get-UserPath) -split ";" | Where-Object { $_ })
    if (-not ($entries | Where-Object { Same-Folder $_ $InstallDir })) { Set-UserPath (@($InstallDir) + $entries) }
    if (-not (($env:Path -split ";") | Where-Object { $_ -and (Same-Folder $_ $InstallDir) })) { $env:Path = "$InstallDir;$env:Path" }
}
$installed = "Liska"
try { $installed = (& (Join-Path $InstallDir "liska.exe") --version | Out-String).Trim() } catch {}
Write-Host "Installed $installed in $InstallDir."
Write-Host "Start it with: liska    (in a new terminal, if this one does not find it)"
Write-Host "If Liska was running, the new version starts after: liska server stop"
}
