#!/bin/sh
# Installs the WebChat desktop app from the release this script came with (R-081). The release job
# writes the release's address, which ends in its tag, over @BASE@.
#
#   curl -fsSL https://github.com/Hzxon-Organization/webchat/releases/latest/download/install-desktop.sh | sh
#
# The app goes into ~/Applications, so it installs as you, with no password, like the agent (D-166).
set -eu
base=@BASE@
version=${base##*/v}
dir=$HOME/Applications
mkdir -p "$dir"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)
    curl -#fL -o "$tmp/WebChat.tar.xz" "$base/WebChat-$version-arm64.tar.xz"
    # The system's tar reads xz by itself; one from Homebrew ahead of it in the PATH needs an xz program.
    /usr/bin/tar -xf "$tmp/WebChat.tar.xz" -C "$tmp"
    # A copy over an older app would merge the two bundles.
    rm -rf "$dir/WebChat.app"
    # Copied, not moved: the files as tar wrote them hold 12 MB of room they do not use. The system's aa
    # stores the copy compressed, at half the room and no cost to a launch (D-229); a macOS whose aa
    # cannot gets a plain copy.
    { /usr/bin/aa archive -a raw -d "$tmp" -subdir WebChat.app | /usr/bin/aa extract -afsc lzbitmap -afsc-all -d "$dir"; } 2>/dev/null || {
      rm -rf "$dir/WebChat.app"
      cp -R "$tmp/WebChat.app" "$dir/"
    }
    echo "Installed WebChat $version in $dir. Open it from Launchpad or Spotlight."
    ;;
  Linux-x86_64)
    curl -#fL -o "$tmp/WebChat.AppImage" "$base/WebChat-$version.AppImage"
    chmod 755 "$tmp/WebChat.AppImage"
    mv "$tmp/WebChat.AppImage" "$dir/WebChat.AppImage"
    echo "Installed WebChat $version as $dir/WebChat.AppImage."
    ;;
  *)
    echo "This line installs WebChat on a Mac with Apple silicon or on Linux on x64. On Windows, run the PowerShell line in the README." >&2
    exit 1
    ;;
esac
