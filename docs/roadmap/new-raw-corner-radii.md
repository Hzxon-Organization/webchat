### K: 46 corners use raw pixels instead of `--radius`

Status: Idea. Found on 2026-11-30 in a review of main at 760f0ee.

Why: `.claude/rules/client.md` says every corner uses `--radius` (D-083). But 46 `border-radius`
values under `client/src/styles/` are raw pixels, against 68 that use the token. Board lanes take
12px, cards 10px and chips 11px (`board.css`), and `github.css`, `agents.css`, `chat.css`,
`layout.css`, `docs.css`, `encryption.css` and `late.css` hold the rest. A change to `--radius`
(6px, in `base.css`) leaves all of them as they are, so the rule describes a page the CSS does not
build.

What: the owner decides which gives way. The rule could allow a second token for large surfaces,
or the CSS could move to the token. Also, `.pulls-open:hover` in `github.css` sits outside
`@media (hover: hover)`, against the line before it in client.md, though it only sets the color
the link already has.

Done when: every corner uses a radius token from `base.css`, or client.md and D-083 name the
corners that may differ and why.
