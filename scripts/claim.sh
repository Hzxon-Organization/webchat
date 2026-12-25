#!/bin/sh
set -eu

usage='usage: scripts/claim.sh -c "<what you checked>" [-t "<files you expect to change>"] <K-12|R-005|Q-1> "<pull request title>"'
checked=
touches=
while getopts c:t: opt; do
  case "$opt" in
    c) checked=$OPTARG ;;
    t) touches=$OPTARG ;;
    *) echo "$usage" >&2; exit 1 ;;
  esac
done
shift $((OPTIND - 1))
item=${1:?$usage}
title=${2:?$usage}
if [ $# -gt 2 ]; then
  echo "A claim takes no decision number. Add the decision to docs/decisions.md with the next free number (D-163)." >&2
  exit 1
fi
if [ -z "$checked" ]; then
  echo "Say with -c what you checked: that the item is still open on main, that no decision since settles it, and that no other entry or pull request covers it (D-107)." >&2
  exit 1
fi
case "$item" in
  [KRQ]-[0-9]|[KRQ]-[0-9][0-9]|[KRQ]-[0-9][0-9][0-9]) ;;
  *) echo "The item is a roadmap id such as K-12, R-005 or Q-1." >&2; exit 1 ;;
esac
entry=docs/roadmap.md
if ! grep -q "^### $item:" "$entry"; then
  echo "$item has no entry in $entry. Add one first, or pick an item that exists." >&2
  exit 1
fi
status=$(sed -n "/^### $item:/,/^### /p" "$entry" | grep -m1 '^Status:' || true)
case "$status" in
  "Status: Done"*|"Status: Fixed"*|"Status: Dropped"*)
    echo "$item is finished: \"$status\". Pick another item." >&2; exit 1 ;;
esac
if grep -q "^| $item\b" docs/roadmap-done.md; then
  echo "$item is in the Done table of docs/roadmap-done.md. Pick another item." >&2
  exit 1
fi
echo "$item: $status"
echo "Named by these decisions and entries; make sure none settles or covers it (D-107):"
grep -n "\b$item\b" docs/decisions.md docs/roadmap.md docs/roadmap-done.md | grep -v "^$entry:[0-9]*:### $item:" || echo "  none"
branch=$(git rev-parse --abbrev-ref HEAD)
slug=$(printf '%s' "$item" | tr 'A-Z' 'a-z' | sed 's/-/-\\{0,1\\}/')

case "$branch" in
  main) echo "Cut a branch from main first; main is never pushed to directly." >&2; exit 1 ;;
esac
if ! printf '%s' "$branch" | grep -qi -- "$slug"; then
  echo "Name the branch after the item, for example claude/$(printf '%s' "$item" | tr 'A-Z' 'a-z' | tr -d -)-short-title, so other claims can find it." >&2
  exit 1
fi

if [ -z "$touches" ]; then
  echo "Warning: no -t, so CI's overlap check cannot see this draft's files until it has a diff." >&2
fi
git fetch -q origin
# `gh pr` asks GraphQL, which a Claude Code cloud session refuses. REST lists at most 100 pull requests a page.
claimed_by_open_pr() {
  for page in 1 2; do
    gh api "repos/{owner}/{repo}/pulls?state=open&per_page=100&page=$page" \
      --jq ".[] | select((.title | test(\"\\\\b$1\\\\b\"; \"i\")) or (.body // \"\" | test(\"\\\\bClaims ([KRQ]-[0-9]+(,| and|, and) )*$1\\\\b\"; \"i\"))) | \"#\\(.number) \\(.title)\"" || return
  done
}
taken=$(claimed_by_open_pr "$item")
if [ -n "$taken" ]; then
  echo "$item is already claimed by an open pull request:" >&2
  echo "$taken" >&2
  echo "Pick another item, or ask its owner." >&2
  exit 1
fi
# Pushing a tag that already names the commit succeeds, so the tag names a commit of this claim's own.
key=$(printf '%s' "$item" | sed 's/-0*\([0-9]\)/-\1/')
mark=$(git commit-tree "HEAD^{tree}" -p HEAD -m "Claim $key for $branch")
if ! git push -q origin "$mark:refs/tags/claim/$key"; then
  first=$(git fetch -q origin "refs/tags/claim/$key" && git log -1 --format=%s FETCH_HEAD || true)
  echo "$item is already claimed: ${first:-the tag claim/$key exists}. Pick another item, or ask its owner." >&2
  exit 1
fi
trap 'git push -q origin ":refs/tags/claim/$key" || true' EXIT
others=$(git ls-remote --heads origin | awk '{print $2}' | sed 's#^refs/heads/##' | grep -i -- "$slug" | grep -vx -- "$branch" || true)
if [ -n "$others" ]; then
  echo "Warning: these remote branches also name $item, with no open pull request. Make sure they are abandoned:" >&2
  echo "$others" >&2
fi

body="Claims $item. Checked $(date +%Y-%m-%d): $checked"
body="$body Work in progress: the diff comes with later commits."
[ -n "$touches" ] && body="$body

Touches: $touches"
git commit -q --allow-empty -m "chore: Claim $item"
git push -q -u origin "$branch"
gh api "repos/{owner}/{repo}/pulls" -F draft=true -f base=main -f head="$branch" -f title="$title" -f body="$body" --jq .html_url
trap - EXIT
