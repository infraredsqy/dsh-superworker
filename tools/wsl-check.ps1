# wsl-check.ps1 -- Linux precheck for a release: run the full `npm test` inside WSL2 before a release
# tag is pushed. CI is the only other Linux gate and it fires only after the tag has already triggered
# the publish, so posix-only failures must surface here instead.
#
# Usage:  pwsh -NoProfile -File tools/wsl-check.ps1 [-WslDirName <name>] [-NodeDirName <name>]
#
# - WslDirName: name under the WSL user's $HOME of a checkout this script owns. Wiped and re-extracted
#   from HEAD on every run; dependencies reinstall from the shared pnpm store, so repeat runs stay
#   cheap. Names only -- never a path: a Windows-side path crossing into bash lands on /mnt/c, where
#   tar cannot restore mtimes. Pass '' to use an absolute Linux path as-is.
# - NodeDirName: name under the same $HOME of a Linux node install, prepended to PATH so WSL runs the
#   same node major as CI (publish.yml pins node 26). Pass '' to use the distro node.
# - Sync source is `git archive HEAD`: at precheck time the version bump is still uncommitted, and no
#   test pins the version value (tests/package-surface.test.mjs checks its shape only).
# - pnpm (the version pinned by package.json's packageManager field, which CI reads too) is fetched
#   by npm into ~/.cache/wsl-check/pnpm; the
#   distro corepack cannot load it, and a bare `pnpm` on PATH resolves to the /mnt/c Windows shim.
#
# Exit: 0 = tests passed; anything else = stop the release precheck.
param(
    [string]$WslDirName = 'dsh-superworker-wsl',
    [string]$NodeDirName = 'node26'
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$tmp = Join-Path $repo '.tmp'
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

# The one pnpm pin lives in package.json's packageManager field; the payload below installs that
# same version (publish.yml reads the same field).
$manifest = Get-Content -Raw (Join-Path $repo 'package.json') | ConvertFrom-Json
if (-not ("$($manifest.packageManager)" -match '^pnpm@(\S+)$')) { throw "package.json's packageManager field must spell pnpm@<version>, got '$($manifest.packageManager)'" }
$pnpmVersion = $Matches[1]

# Windows path -> /mnt/<drive>/... (drive letter lowercased) for use inside WSL
function Convert-To-WslPath([string]$localPath) {
    $full = [System.IO.Path]::GetFullPath($localPath)
    '/mnt/' + $full.Substring(0, 1).ToLowerInvariant() + $full.Substring(2).Replace('\', '/')
}

$tarFile = Join-Path $tmp "wsl-check.$PID.tar"
git -C $repo archive HEAD --output $tarFile
if ($LASTEXITCODE -ne 0) { throw "git archive failed (exit $LASTEXITCODE)" }

# The bash payload travels as a file: no quoting through wsl.exe, LF endings forced below
$sh = @'
set -eu
# Names only: a Windows-side path crossing into bash lands on /mnt/c, where tar cannot restore
# mtimes. The guards sit in the main shell -- inside $( ) an exit would only leave the subshell.
guard_name() {
  case "$1" in
    ''|/*) ;;
    *[\:~]*) echo "wsl-check: '$1' must be a plain name under \$HOME, not a path" >&2; exit 2;;
  esac
}
guard_name "$1"
guard_name "$2"
case "$1" in ''|/*) WSL_DIR="$1";; *) WSL_DIR="$HOME/$1";; esac
case "$2" in ''|/*) NODE_BIN="$2";; *) NODE_BIN="$HOME/$2";; esac
TARBALL="$3"
case "$WSL_DIR" in
  ''|/|"$HOME") echo "wsl-check: refusing to wipe '$WSL_DIR'"; exit 2;;
esac
case "$WSL_DIR" in
  /mnt/*) echo "wsl-check: '$WSL_DIR' sits on a Windows drive; tar cannot restore mtimes there"; exit 2;;
esac
# One run at a time: the checkout is wiped and rebuilt, so a second run must not step on the first
mkdir -p "$HOME/.cache/wsl-check"
exec 9>"$HOME/.cache/wsl-check/lock"
flock -n 9 || { echo "wsl-check: another run already holds $WSL_DIR"; exit 2; }
if [ -n "$NODE_BIN" ]; then export PATH="$NODE_BIN/bin:$PATH"; fi
echo "== wsl-check: checkout $WSL_DIR"
rm -rf "$WSL_DIR"
mkdir -p "$WSL_DIR"
tar -xf "$TARBALL" -C "$WSL_DIR"
cd "$WSL_DIR"
# corepack on this distro cannot load pnpm 11 (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING); npm fetches
# the version pinned by package.json's packageManager field into a cache of its own instead
PNPM_HOME="$HOME/.cache/wsl-check/pnpm"
if [ ! -x "$PNPM_HOME/node_modules/.bin/pnpm" ]; then
  npm install --prefix "$PNPM_HOME" pnpm@__PNPM_VERSION__ --no-audit --no-fund >/dev/null
fi
PNPM="$PNPM_HOME/node_modules/.bin/pnpm"
echo "== wsl-check: node $(node -v) / npm $(npm -v) / pnpm $("$PNPM" --version)"
"$PNPM" install --frozen-lockfile
npm test
'@

$shFile = Join-Path $tmp "wsl-check.$PID.sh"
$sh.Replace("`r`n", "`n").Replace('__PNPM_VERSION__', $pnpmVersion) | Set-Content -NoNewline -Encoding utf8NoBOM -Path $shFile

try {
    wsl.exe -e bash -l (Convert-To-WslPath $shFile) $WslDirName $NodeDirName (Convert-To-WslPath $tarFile)
    $code = $LASTEXITCODE
}
finally {
    Remove-Item -LiteralPath $shFile, $tarFile -Force -ErrorAction SilentlyContinue
}
exit $code
