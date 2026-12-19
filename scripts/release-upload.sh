#!/bin/sh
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
