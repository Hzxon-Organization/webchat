#!/bin/sh
# Uploads files to a GitHub release, and tries again when an upload fails. Release 0.19.0 lost its
# Mac app when the one upload from the Mac runner timed out on a slow network (HTTP 408). It
# replaces a file of the same name, so a second try also replaces what a failed one left half sent.
#
#   scripts/release-upload.sh <tag> <file>...
set -eu
tag=$1
shift
try=1
until gh release upload "$tag" --clobber "$@"; do
  if [ "$try" -ge 4 ]; then
    echo "The upload to $tag failed $try times." >&2
    exit 1
  fi
  try=$((try + 1))
  sleep "${RELEASE_UPLOAD_WAIT:-30}"
done
