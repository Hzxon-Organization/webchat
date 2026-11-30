### K: A run's progress still counts as unread and rings Bark

Status: Idea. Found on 2026-11-30 in a code review. The page's half is fixed in #324.

An agent sends each progress line of a card's run as an ordinary sealed message in its owner's
direct chat, up to 240 a run. It sends how each question ended and each setup answer the same way.
The page no longer sounds, toasts or notifies for them. The server cannot read what they are, so
it counts each one as unread and pushes it. The tab title and the app badge climb while a run
works, and an iPhone with Bark rings every 30 seconds while its owner is away from the page.

Fix: the agent sends these as messages of kind `sync`, as it sends its board traffic (D-139). The
server neither counts nor pushes those. Cost: the server then sees which messages are an agent's
notes to its owner's pane, which D-020's list and the README section "What it does not protect
against" must name. Done when a running card leaves the unread counts, the app badge and Bark alone.
