#!/bin/sh
# Claims a roadmap item before any code is written, so two sessions never fix
# the same one. See D-062 and "How to work here" in AGENTS.md.
#
# Usage, on a new branch cut from main whose name carries the item:
#   scripts/claim.sh -c "<what you checked>" K-12 "fix(push): Drop a subscription with bad keys"
#   scripts/claim.sh -c "<what you checked>" -t "server/push.ts, client/src/push/" K-12 "fix(push): ..."
#
# -t lists the files and folders (ending in /) you expect to change. They go into the draft as a
# "Touches:" line, which CI's overlap check reads while the draft has no diff, to fail a pull request
# that changes a file an earlier open one also changes (docs/decisions/new-overlap-blocks.md).
# -c says, in a line, why the item still holds: what was read on main and in
# decisions.md, and what overlap was looked for (D-107). It goes into the draft.
# The script refuses an item with no entry, one whose status says Done, Fixed
# or Dropped, or one in the Done table, and prints the decisions and entries
# that name the item, for the check. It refuses when an open pull request names
# the item, warns about a remote branch that names the item, then pushes an
# empty commit and opens a draft pull request. Later commits go to the same
# branch. See D-062 and D-107.
#
# Before the draft it also takes the tag claim/K-12, with the number unpadded, which the remote
# creates only once, so two claims seconds apart cannot both get the item: the second fails and
# names the first. The claim-tag workflow deletes the tag when the pull request merges or closes.
# The script deletes it itself if the claim fails after taking it.
#
# The entry is read from docs/roadmap.md, the board's copy, or from
# docs/roadmap/<id>.md, which comes first (R-040). The board gives every
# decision number, so a claim reserves none (D-117).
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
  echo "A claim takes no decision number: the board gives every number. Propose the decision as a file under docs/decisions/ (D-117)." >&2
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
# A file docs/roadmap/<id>.md comes before the copy: it is the newer text, such as a status the
# copy does not show yet (R-040).
entry=$(grep -l "^### $item:" "docs/roadmap/$item.md" docs/roadmap.md 2>/dev/null | head -1 || true)
if [ -z "$entry" ]; then
  echo "$item has no entry in docs/roadmap.md or docs/roadmap/$item.md. Add one first, or pick an item that exists." >&2
  exit 1
fi
status=$(sed -n "/^### $item:/,/^### /p" "$entry" | grep -m1 '^Status:' || true)
case "$status" in
  "Status: Done"*|"Status: Fixed"*|"Status: Dropped"*)
    echo "$item is finished: \"$status\". Pick another item." >&2; exit 1 ;;
esac
if grep -q "^| $item\b" docs/roadmap.md; then
  echo "$item is in the Done table of docs/roadmap.md. Pick another item." >&2
  exit 1
fi
echo "$item: $status"
echo "Named by these decisions and entries; make sure none settles or covers it (D-107):"
grep -n "\b$item\b" docs/decisions.md docs/roadmap.md docs/roadmap/*.md 2>/dev/null | grep -v "^$entry:[0-9]*:### $item:" || echo "  none"
branch=$(git rev-parse --abbrev-ref HEAD)
# K-12 matches branch names such as claude/k12-bad-push-keys and claude/k-12-keys.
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
# Open pull requests whose title or body names the id, as a whole word. gh lists only the newest 30
# unless asked for more, so it asks for as many as the overlap check reads.
named_by_open_pr() {
  gh pr list --state open --limit 200 --json number,title,body \
    --jq ".[] | select((.title + \" \" + (.body // \"\")) | test(\"\\\\b$1\\\\b\"; \"i\")) | \"#\\(.number) \\(.title)\""
}
taken=$(named_by_open_pr "$item")
if [ -n "$taken" ]; then
  echo "$item is already claimed by an open pull request:" >&2
  echo "$taken" >&2
  echo "Pick another item, or ask its owner." >&2
  exit 1
fi
# The check above races a claim made seconds earlier, whose pull request it cannot see yet. The remote
# refuses to create a tag that exists. The tag names a commit of this claim's own, since pushing the
# commit that a tag already names succeeds, and its subject names the branch, for the second claim.
key=$(printf '%s' "$item" | sed 's/-0*\([0-9]\)/-\1/')
mark=$(git commit-tree "HEAD^{tree}" -p HEAD -m "Claim $key for $branch")
if ! git push -q origin "$mark:refs/tags/claim/$key"; then
  first=$(git fetch -q origin "refs/tags/claim/$key" && git log -1 --format=%s FETCH_HEAD || true)
  echo "$item is already claimed: ${first:-the tag claim/$key exists}. Pick another item, or ask its owner." >&2
  exit 1
fi
# From here a claim that fails frees the item again.
trap 'git push -q origin ":refs/tags/claim/$key" || true' EXIT
others=$(git ls-remote --heads origin | awk '{print $2}' | sed 's#^refs/heads/##' | grep -i -- "$slug" | grep -vx -- "$branch" || true)
if [ -n "$others" ]; then
  echo "Warning: these remote branches also name $item, with no open pull request. Make sure they are abandoned:" >&2
  echo "$others" >&2
fi

# WebChat's agent reads open pull requests for this start, "Claims K-12", and sets the card Running (R-040).
body="Claims $item. Checked $(date +%Y-%m-%d): $checked"
body="$body Work in progress: the diff comes with later commits."
# Its own line, after the one the agent reads, which stays as it is.
[ -n "$touches" ] && body="$body

Touches: $touches"
git commit -q --allow-empty -m "chore: Claim $item"
git push -q -u origin "$branch"
gh pr create --draft --title "$title" --body "$body"
trap - EXIT
