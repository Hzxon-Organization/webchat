### K: Astryx screens still lay out with raw `<div>` elements

Status: Idea. Found on 2026-11-30 in a review of main at 760f0ee.

Why: the Astryx block in AGENTS.md says "No <div>", since components handle layout and spacing,
and no raw hex colors. R-053 moved every screen to Astryx. Yet 20 of the 33 components that import
Astryx still render raw `<div>` elements, 138 in all, most in `AgentsView.tsx` (20) and
`AgentThread.tsx` (16). `MembersDialog.tsx` wraps its header and body in `<div className=…>` inside
an Astryx `Dialog`, and `HarnessLogo` fills Claude Code's mark with `#D97757`. A session that
follows the block's self-check on a small change must then rewrite the whole screen, or leave the
rule broken.

What: D-129 keeps message bubbles, the reaction tray, board cards and doc sections in their own
markup, so those stay. The rest moves to Astryx layout components and tokens, one area per pull
request, as R-053 went.

Done when: outside the markup D-129 keeps, no component that imports Astryx renders a raw `<div>`
or a hex color, and each area moved is checked at desktop width and 375 pixels in light and dark
mode.
