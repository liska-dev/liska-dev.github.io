#!/bin/sh
# Installs Liska on Linux and macOS, for you only: no administrator rights needed.
#
#   curl -fsSL https://liska-dev.github.io/install.sh | sh
#
# Run it again to update. Options go after `sh -s --`:
#   --uninstall          remove Liska; your settings and sessions stay
#   --purge              remove Liska and your settings and sessions too
#   --version v0.1.0     a given release instead of the latest one
#   --dir PATH           where to put it (default ~/.local/bin)
#
# It downloads the release for your system from github.com/liska-dev/liska and
# checks it against the release's SHA256SUMS before anything is installed.
set -eu

RELEASES="${LISKA_DOWNLOAD_URL:-https://github.com/liska-dev/liska/releases}"
DIR="${LISKA_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${LISKA_VERSION:-latest}"
REMOVE=""

say() { printf '%s\n' "$*"; }
usage() {
    cat <<'HELP'
Installs Liska for you only. Run it again to update.
  --uninstall          remove Liska; your settings and sessions stay
  --purge              remove Liska and your settings and sessions too
  --version v0.1.0     a given release instead of the latest one
  --dir PATH           where to put it (default ~/.local/bin)
HELP
}
fail() { printf 'Liska installer: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
    case "$1" in
        --uninstall) REMOVE="${REMOVE:-keep}" ;;
        --purge) REMOVE=purge ;;
        --version) [ $# -ge 2 ] || fail "--version needs a release, like v0.1.0"; VERSION="$2"; shift ;;
        --dir) [ $# -ge 2 ] || fail "--dir needs a folder"; DIR="$2"; shift ;;
        -h|--help) usage; exit 0 ;;
        *) fail "unknown option $1 (try --help)" ;;
    esac
    shift
done

# A running Liska keeps its sessions; stop it before its files go away.
stop_liska() {
    [ -x "$DIR/liska" ] && "$DIR/liska" server stop > /dev/null 2>&1 || true
}

if [ -n "$REMOVE" ]; then
    stop_liska
    rm -f "$DIR/liska" "$DIR/liska-tools"
    say "Removed Liska from $DIR."
    if [ "$REMOVE" = purge ]; then
        rm -rf "${XDG_CONFIG_HOME:-$HOME/.config}/liska" "${XDG_STATE_HOME:-$HOME/.local/state}/liska"
        say "Removed your settings and sessions."
    else
        say "Your settings and sessions are still in ${XDG_CONFIG_HOME:-$HOME/.config}/liska."
    fi
    exit 0
fi

case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=macos ;;
    *) fail "this script is for Linux and macOS; on Windows use install.ps1 (see https://liska-dev.github.io)" ;;
esac
case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) fail "there is no Liska for $(uname -m) yet" ;;
esac
# A shell started under Rosetta says x86_64 on an Apple Silicon Mac.
if [ "$os" = macos ] && [ "$arch" = x64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then
    arch=arm64
fi
asset="liska-$os-$arch.tar.gz"
if [ "$VERSION" = latest ]; then
    url="$RELEASES/latest/download"
else
    url="$RELEASES/download/$VERSION"
fi

if command -v curl > /dev/null; then
    fetch() { curl -fsSL --retry 3 -o "$2" "$1"; }
elif command -v wget > /dev/null; then
    fetch() { wget -q -O "$2" "$1"; }
else
    fail "curl or wget is needed"
fi
if command -v sha256sum > /dev/null; then
    digest() { sha256sum "$1" | cut -d ' ' -f 1; }
elif command -v shasum > /dev/null; then
    digest() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
else
    fail "sha256sum or shasum is needed"
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT INT TERM
say "Downloading $asset ($VERSION)..."
fetch "$url/$asset" "$work/$asset" || fail "could not download $url/$asset"
fetch "$url/SHA256SUMS" "$work/SHA256SUMS" || fail "could not download $url/SHA256SUMS"
expected="$(awk -v name="$asset" '$2 == name || $2 == "*" name { print $1 }' "$work/SHA256SUMS")"
[ -n "$expected" ] || fail "SHA256SUMS does not list $asset"
[ "$(digest "$work/$asset")" = "$expected" ] || fail "$asset does not match its checksum; nothing was installed"

mkdir -p "$work/unpacked" "$DIR"
tar -xzf "$work/$asset" -C "$work/unpacked" liska liska-tools
# Copied next to the old one and then renamed over it, so that a running Liska
# keeps its file and the new one is complete before it appears.
for program in liska liska-tools; do
    cp "$work/unpacked/$program" "$DIR/.$program.new"
    chmod 755 "$DIR/.$program.new"
    mv -f "$DIR/.$program.new" "$DIR/$program"
done

say "Installed $("$DIR/liska" --version 2>/dev/null || echo Liska) in $DIR."
case ":$PATH:" in
    *":$DIR:"*) say "Start it with: liska" ;;
    *) say "$DIR is not on your PATH yet. Add it, for example:"
       say "  echo 'export PATH=\"$DIR:\$PATH\"' >> ~/.profile"
       say "then open a new terminal and start Liska with: liska" ;;
esac
say "If Liska was running, the new version starts after: liska server stop"
