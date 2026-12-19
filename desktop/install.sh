#!/bin/sh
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
