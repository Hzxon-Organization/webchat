# Done

Finished roadmap items, one row each, in id order: by letter, then by number. A pull request that
finishes an item adds its row (D-237).

| Work | Where |
| --- | --- |
| D-220: A release job stuck in the queue gets its run cancelled and rerun by a watchdog job and `unstick.yml` | #537 |
| K-1: The iOS 16.4 banner hides once a Bark phone is linked | #228 |
| K-5: GitHub alerts arrive with every tab closed, through Supabase Cron (D-057) | #29 |
| K-6: The pane names an organization that hides its pull requests (D-060) | #34 |
| K-7: A sync answer that breaks off no longer poisons the cursor (D-056) | #27 |
| K-8: Message content is padded, so a ciphertext's length no longer shows a reaction (D-059) | #33 |
| K-9: A retried send is stored once (D-061) | #35 |
| K-10: `sslmode=disable` in `DATABASE_URL` turns TLS off | #46 |
| K-11: The New channel dialog and the server share one name rule (D-065) | #51 |
| K-12: A subscription with bad keys is refused or dropped, and no longer breaks pushes | #43 |
| K-13: The first key of a group checks its members under the group's lock | #50 |
| K-14: Only failed sign-ins use up the limit for an address (D-068) | #52 |
| K-15: A late sync answer no longer closes a chat just created (D-069) | #44 |
| K-16: A reaction push no longer shows or replaces a message notification (D-070) | #45 |
| K-17: Open pages pick up a push subscription the service worker replaced | #49 |
| K-18: An expired session ends the browser's push subscription (D-072) | #47 |
| K-19: The push test searches the whole payload for the message | #41 |
| K-20: Drafts and unsent messages survive a closed tab (D-051) | #19 |
| K-21: An urgent message missed while every tab was closed rings when a page opens (D-078) | #65 |
| K-22: The chat header stays in view over the iPhone keyboard (D-053) | #21 |
| K-23: The banner says notifications need iOS 16.4 on older iPhones | #48 |
| K-24: A chat's messages are sent one at a time, in the order they were written (D-075) | #53 |
| K-25: The page no longer slides as the iPhone keyboard opens (D-053) | #22 |
| K-26: Messages from a checked security code open without a reload | #42 |
| K-27: The IPv6 loopback address gets no TLS | #63 |
| K-28: The New channel dialog wraps a long name at 375 pixels | #59 |
| K-29: The bell dialog hides "Turn on notifications" on iOS before 16.4 | #57 |
| K-30: A session found expired at load forgets the keys on the device | #56 |
| K-31: `sameIds` refuses duplicates in both lists | #62 |
| K-32: Requests time out, so a send that never ends no longer blocks a chat (D-077) | #61 |
| K-33: The service worker deletes the push endpoint it replaced | #60 |
| K-34: `shared/types.ts` says what it holds | #64 |
| K-35: The map of the code lists `client/src/queue.ts` | #58 |
| K-36: A deploy reloads a tab only when the page changes | #66 |
| K-37: Long names in dialog titles wrap on a phone | #67 |
| K-38: The map of the code lists every module | #68 |
| K-39: A long message no longer lets the chat slide sideways on a phone | #70 |
| K-40: The keyring logic exists twice, in the page and in the agent | #147, #85 |
| K-41: An account from before the agent flag never becomes an agent | #91 |
| K-42: The agent's allow list trusts the username the server sends (D-089) | #95 |
| K-43: A chat key's wrap does not name its chat | #150, #146 |
| K-44: A reply or reaction follows the message id, which no signature covers | #144 |
| K-45: Your own agent refuses a card a teammate wrote (D-089) | #95 |
| K-46: A card run hangs with no end when its daemon stops | #96 |
| K-47: The agent refuses a replayed request and a plain-HTTP server (D-093) | #100 |
| K-48: The agent takes a plain http address under .localhost | #106 |
| K-49: Only a session that hears the doorbell takes runs (D-095) | #108 |
| K-50: Only a session started for WebChat takes part (D-098) | #113 |
| K-51: A second request for a running card is refused (D-099) | #115 |
| K-52: A card shows its latest run, and Run waits while it goes (D-100) | #116 |
| K-53: The plugin refuses runs until the sandbox denies the keychain and session-env and fails if unavailable; the guard resolves links as the kernel does | #118 |
| K-57: The agent never pins a teammate's new keys, so Start fails on a board with their text | #145, #122 |
| K-58: The plugin unwatches a draft from before D-105 that the pane cannot show | #127 |
| K-59: Two agents can run one card at once | #143 |
| K-60: A deploy reload closes an open board | #135 |
| K-61: The pairing poll stops for good on the first failed request | #136 |
| K-62: A reload leaves the sidebar on Chats while a board or doc is open | #140 |
| K-63: A reload closes the editor of a board card or doc section | #141 |
| K-64: A running card on the board has no Stop | #151 |
| K-65: A chat key copy from before D-111 can still be moved to another chat | #152, #150 |
| K-66: The agent has no off switch, and a hidden window takes over | #153 |
| K-67: An owner can hand a project or group to an agent | #154 |
| K-68: A new card on the board cannot be cancelled | #163 |
| K-69: An agent's board messages buzz the owner's phone and count as unread | #198, #167 |
| K-70: The pane says "No copy yet" for a repository the agent works in | #223 |
| K-71: A backlog of proposal files hits the send limit, and a new install sends them all again | #224 |
| K-72: The board does not show the proposals that wait for it | #222 |
| K-73: The owner is asked about shell commands the sandbox already holds | #233 |
| K-74: An agent's card draft loses everything past 4,000 characters | Fixed |
| K-75: Two claims seconds apart both get the item | #271 |
| K-76: Older copies of a proposal wait on the board for good | #280 |
| K-78: A proposal draft older than the newest 50 messages never reaches the board | #283 |
| K-79: An agent's draft can give a card two status lines | #171 |
| K-80: The owner's agent keeps a run's merged pull request for 90 days and looks every 10 minutes for a merged pull request that reverts it; the owner's page then sets the card to `Open: reverted by repo#N` (D-218) | #513 |
| K-81: A scratch copy's `.git` is made anew before each move, with hooks and fsmonitor off, so nothing the model wrote there runs | #321 |
| K-82: The flipped-ciphertext test fails about once in 4,000 runs | #194 |
| K-83: A linked repository's copy shows a status that does not stand | #195 |
| K-84: A card stays In review after its run's draft is closed unmerged | #171 |
| K-85: A hand edit of a card can drop or revive a review line | #197 |
| K-86: An editor in the board's hidden tab loses its lock unseen | #196 |
| K-87: A removed agent's keyholder restarts until no pairing can sign in | #301 |
| K-88: Doctor blames macOS and forgets the server when the keyholder is stopped | #303 |
| K-89: Setup loses the answer to its second question | #306 |
| K-90: The agent's overlap gate counts a renamed file's old path and reads a list of 100 files again (D-128) | #510 |
| K-92: Two tests read the board's copies, which a docs-only change never tests: D-191 removed them | #412 |
| K-93: Every decision entry fits D-090's 12 lines, counted with its status line | #465 |
| K-94: Every corner uses `--radius`, `--radius-lg`, a `calc` on one, or a circle or pill; `.pulls-open:hover` sits behind the hover query (D-083) | #509 |
| K-96: A run's progress, how a question ended and a setup answer are quiet sync messages: no unread count, badge or Bark ring (D-139, D-020) | #511 |
| K-97: A send can slip past a removal's new key | #347 |
| K-98: The agent picks a random pipe name and key at each start on Windows, and its clients heed only a keyholder that proves the key; a second local account cannot block or reach it, checked on Windows (D-215) | #507 |
| K-100: The pane no longer offers Put to sleep (D-113) | #399 |
| K-101: The usage chip says in the log when Claude Code stops sending its windows, and a test checks the installed release (D-190) | #508 |
| K-102: The pull requests poll sends one search per request, so GitHub no longer times it out | #410 |
| K-103: A slow All search no longer fails the pull requests poll: the last All list stays | #414 |
| K-104: An agent's draft stays watched after someone else pushes, so its merge still finishes the card (D-200) | #454 |
| K-105: Pull requests merged behind main through the admin bypass: CI on GitHub's runners, a merge queue, no bypass (D-137, D-204) | #466, #467, #468 |
| K-106: `test/agent.test.ts` loads every `test/agent*.ts` with a default export, sorted by name, each in a suite of its own, and sets up the shared accounts before them, so a new module edits no list and any one runs alone | #493 |
| K-107: Both flakes were fixed before the claim: the K-66 test catches its windows' late `serve()` rejection, which failed the whole file, not the 15 s limit (#171), and the e2ee test flips a ciphertext character that always carries data (#194). No ci.yml run on main has failed since | #171, #194, #490 |
| K-108: D-076 says what main's ruleset does: the id check in ci.yml and the merge queue (D-204); a review of the roadmap and decisions against main | #474 |
| K-109: `claim-tag` failed when the last claim tag was another branch's: the test is an `if`, so only a failed push fails | #470 |
| K-110: The owner's Mac was still a runner that nothing ran on: the owner removed it, and only `ci-runner-lxd` is registered (D-137) | #469 |
| K-111: A hung release build held its runner for six hours: each release and desktop job sets `timeout-minutes`, but the call of `desktop.yml`, which cannot | #470 |
| K-112: Only review kept actions pinned to a commit: the owner turned on `sha_pinning_required` | #471 |
| K-113: A run's worktree lives in the agent's home, outside the checkout, and each rule file loads only for its area's files | #478 |
| K-114: The client typechecks against `es2022` plus `findLast` and `findLastIndex`, so `toSorted` and the other array methods iOS before 16 lacks fail typecheck (D-052) | #494 |
| K-115: Rules 2, 4 and 5 have tests. Rule 2 changes each signed field of a sealed message and doc. Rule 4 checks the stream's bytes and, after each chat test, that a change in a bootstrap changed the stamp. Rule 5 adds a key copy for one person too many and too few to the chat tests | #495 |
| K-116: auto-queue starts again under an Actions event policy, and its App key lives in a main-only environment (D-205) | #480 |
| K-117: Release Please opens its pull request with the queue App's token, so the queue's checks run on it (D-055) | #482 |
| K-118: A release stays a draft until its files are on it, and Check for Updates shows the real error (D-209) | #483 |
| K-119: A session resumed from a terminal gets a first brief's rules on its first turn here, once (R-101) | #501 |
| K-120: A run's check says a card is open unless Done, Fixed or Dropped, so an open Idea that covers it makes it stale | #489 |
| K-121: The new card form gets a draft for a duplicate too, with its verdict and the card that covers it | #489 |
| K-122: A compacted talk gets the rules and the board again on its next reply, once, when Claude Code's stream marks the compaction (D-217). R-098's test set was not run: it forces no compaction, and measuring fade takes a talk of hundreds of thousands of tokens | #512 |
| K-123: The new card form says a check comes first, offers Check card, and keeps Done unavailable until a clear check holds for the fields as they stand (D-194) | #525 |
| K-124: A team that links no repository is told its check reads the board alone; the owner gets Link a repository, others are told to ask the owner (D-050, D-191) | #528 |
| K-125: A folder picked in New project stays out of the list until Create names the project, and the ask box hides a folder chip that matches the project's name (D-193) | #533 |
| K-126: The harness list is asked for again once a just-paired agent comes online, so the ask box shows its model button from the first ask | #527 |
| K-127: The mode chip shows the mode the page asked for while a reply runs, until the agent's report replaces it (D-162) | #530 |
| K-128: Pairing's last step says the agent is starting until its first check-in, then connected | #532 |
| K-129: A disabled Send fades to the same 0.45 in a channel and in the agents' box, so an empty box never looks pressable (D-159) | #526 |
| K-130: The desktop title bar names the open agent session, through the breadcrumb's `threadTitle` | #529 |
| K-131: The Pull requests page refreshes at once when a run reports that its draft opened, merged, closed or was reverted. The refresh on a GitHub card ended with the cards (D-264) | #545 |
| K-132: `test/keep.test.ts` turns git's auto maintenance off, so no detached repack writes into its folder while the test removes it | #553 |
| K-133: A run's report reaches its owner whole, in the pane and on the chat's run card, in as many messages as it takes, and a message box keeps a text that is too long and says so instead of cutting it (D-223) | #554 |
| K-134: A device refuses a direct chat that lists anyone but its two people or asks for a new key, and a channel that lists someone outside its team, so an account the server adds gets no key from a page and none it made is opened (D-277). Groups and whole teams are K-173 | #729 |
| K-135: An upload writes only while its file's row exists, and each sweep deletes a file in `FILES_DIR` that no row names once it is 10 minutes old, so a file, chat or account deleted before the upload leaves nothing on disk (D-276) | #728 |
| K-136: Crafted Markdown no longer holds the page. A table's rule is read cell by cell, a text draws at most 10,000 table cells, an inline span ends after 500 characters, and `diff` builds no table past 1,000,000 cells (D-278) | #730 |
| K-137: The install line pipes the pairing code into `sh` and the script passes it on in the environment, so `ps` shows it to no other account on the machine (D-280) | #738 |
| K-138: Only a signed message counts as urgent. The server rings none without an envelope, a push the device cannot check shows as an ordinary one, and an older GitHub card marked urgent shows and alerts as a normal one (D-017, D-078, D-079) | #744 |
| K-139: Only an admin or maintainer of a repository on GitHub can link it, and docs/security.md says that a link outlives its maker's access (D-050) | #734 |
| K-140: Setup moves the Web Push keys from the database to `/etc/webchat.env` and keeps the ones a server has, so a leaked dump no longer pushes to every browser. A click on a notification opens only WebChat or github.com (D-284). Bark phones are K-191 | #745 |
| K-141: `sslmode=verify-full` and `verify-ca` in `DATABASE_URL` check the server's certificate, `require` encrypts on localhost too, and an unverified connection to another host logs a warning (D-279) | #740 |
| K-142: A session of a deleted account signs nobody in, so a sign-in the deletion overtook opens nothing. A pairing approved while its owner's account goes leaves no agent behind (D-088, D-093) | #735 |
| K-143: A clone makes its own folder and removes only that one. A folder that appears during the fetch, such as the owner's or a second clone's, stays as it is, and the owner is told it holds something else (D-108) | #736 |
| K-144: A draft that changes a card counts only when it names the card's doc and section by their ids, the page changes only a card its board holds, and `api.ts` encodes each id in an address, so a crafted proposal no longer sends a request of its own | #737 |
| K-145: D-088 says that a deleted account keeps its public keys. Each job of a release holds only the permissions it uses, and a run of `desktop.yml` by hand can only read (D-088, D-282) | #741 |
| K-146: No request carries a password any more. The one-time upgrade of accounts from before encryption is gone from the page and the server, so a changed `auth_version` in the database no longer makes the next sign-in send the password. The server refuses such an account (D-019) | #801 |
| K-147: The IV of an encrypted Bark alert holds 72 random bits instead of 48, in the 12 characters that Bark asks for, so two alerts under one key share an IV far less often (D-054) | #781 |
| K-148: Sign-in and pairing limits count an IPv6 client by its /64, not by each of its addresses. A name also takes at most 50 failed sign-ins in 15 minutes, from all networks together. A browser that signed in to the account before has 50 of its own, so strangers on other networks cannot lock a person out there (D-306) | #797 |
| K-149: `checks` runs every test that loads the agent's code a second time on Electron as Node, the Node a packaged desktop app gives its agent (D-224) | #568 |
| K-150: In a browser the page's audio context rests between sounds too. The first click still unlocks it, and a click starts it again after a call or another app broke it (D-226) | #782 |
| K-151: On Windows the desktop app opens no console window and ships no second Node: its agent runs on the app's own Electron and hides every program it starts. The installer is 113 MB, not 141 MB, and an installed app updates in place (D-342) | #834 |
| K-152: A packaged desktop app ignores the switches of Chromium and Node that open a debugging port or pipe, and the desktop job starts the app it built with each one (D-317) | #807 |
| K-153: An agent starts when a crash left its `claude.json` empty or cut short, and writes the file anew. The agent now replaces that file whole, and a file that does not parse never lets a command skip its owner (D-121) | #861 |
| K-154: The Linux desktop app starts without `libfuse2`. It packs with zstd on AppImage's static runtime, so its download is 116 MB, not 124 MB, and its window shows in half the time (D-327) | #819 |
| K-155: A page that refuses the unload clears the desktop app's `quitting` flag, so a window closed after a quit that a sending message held back only hides (D-234) | #569 |
| K-156: The list of chats draws 6 pairs of font size and weight, not 12. Each pair of the Mac's system font holds about 1 MB in Chromium, so the page holds 6 MB less in Chrome and 5 MB less in the desktop app. Safari's engine holds 0.2 MB a pair, so it gains nothing (D-340) | #831 |
| K-157: The installed desktop app shows a banner while its window is closed. On 2026-12-25 the owner closed the window of version 0.35.20 on macOS 27.3.1, a second account sent a message, and a banner showed its text. No code changed (D-179, D-234) | #780 |
| K-158: The Done table is its own file, `docs/roadmap-done.md`, with its rows in id order and the union merge driver, so two pull requests that finish different items rarely conflict there on GitHub, and never in a merge of main (D-237) | #579 |
| K-159: The merge box says when a check failed or still runs that GitHub does not require, and that GitHub would still merge. It reads GitHub's word on every check, so one past the first 50 counts too | #825 |
| K-160: An agent's answer shows once: a thinking block before the StructuredOutput call that Claude Code asks for no longer turns the answer's text into a step | #603 |
| K-161: On a new device the Bots page shows every bot after its first two requests, however long the chat with the agent is, since the agent repeats what it saved about each bot (D-368). With 10,000 bot messages at 100 ms and 10 Mbit/s that takes 0.6 seconds, not 15 | #859 |
| K-162: A stop or a request for a card run the agent no longer holds gets an `ended` report, so its row leaves Working, and a Working card run has the Settle button (D-253) | #673 |
| K-163: A Codex that never answers while it starts ends at once on Stop, and after 60 seconds with a reason its owner can read, and its process ends in both cases. Before, the turn ran for good (D-275) | #731 |
| K-164: A Codex session shows each command with its output, each tool with what it was given, each search and what Codex thought, as Claude Code's does. The working line names the command that runs now (D-222) | #739 |
| K-165: What an MCP server of Codex asks reaches its owner, and so does Codex's own approval of an MCP tool, which was always refused before. A yes or no and one of a few choices show as a card, and the answer goes back in the same turn. A request the card cannot hold is declined, with a line that names the server and what it asked (D-283) | #742 |
| K-166: A card run whose turn ends with no form, or a wrong one, is reminded in the same session, at most twice a turn. Still wrong, the run pauses with its commits pushed, its draft open and the agent's last words, and the owner's reply goes on (D-118, D-136) | #708 |
| K-167: An agent's answer in its owner's chat that comes as plain text, with no form, is the reply, whole, and no longer shows as "I could not answer". Text the agent writes after a reminder of the form does not replace it. A mention, a wrong form, an error and an empty text still fail (D-269) | #713 |
| K-168: A paused card run waits for its owner at the top of Done with the warning icon, whether it paused by itself or its owner stopped it, and says Paused everywhere it said Stopped (D-247, D-136) | #712 |
| K-169: A card run that paused by itself says so in its reminder after a day, and no longer says it was stopped. A run its owner stopped keeps its words, and so does one that paused before the update, since its saved state does not say which it was (D-136) | #862 |
| K-170: When a turn that Claude Code started on its own fails in a group, the group reads only "I could not answer this time.", as after a failed mention. The reason goes to the owner's direct chat (D-248) | #869 |
| K-171: A permission request that Hermes or Antigravity has open when its turn ends is cancelled at once. Before, the agent heard nothing, and a turn that had its answer waited out two limits, about 20 seconds. A yes that comes after the end allows nothing (D-120) | #863 |
| K-172: When a session ends, what it started with `&` and left running ends too, such as a dev server, which ran on until the laptop restarted (D-271) | #721 |
| K-173: A page makes a group's or a team's next key by itself only when it remembers a member who left, so an account the server adds gets none while nobody left. Else the chat shows its members and a Make a new key button, and a line names who a new key came from (D-285). A chat with no key or an old one is K-200 | #759 |
| K-174: Ending a session, as a hand over does, also ends a Codex that is still starting. Before, one that never answered stayed for up to 60 seconds with its turn, and a slow one ran the whole turn in the ended session and stayed after it (D-275) | #868 |
| K-175: The report of `npm test`, and of the agent tests on Electron, names every test. Node's `--test-force-exit` ended a file while the end of its report still waited to be written, so a failing last test could go unnamed | #792 |
| K-176: The TLS choice for `DATABASE_URL` follows the host that node-postgres connects to, so a remote `host` in the query gets TLS and the warning, and a Unix socket stays plain. An `ssl` in the query no longer undoes `sslmode` (D-279) | #791 |
| K-177: A toast shows the whole reason why a message was not sent, and a longer one stays longer. A preview of what someone wrote, and a GitHub notice, stay on one line | #826 |
| K-178: A team's owner who is not an admin or maintainer of a repository the app is on reads in the repositories dialog why it cannot be linked and the two ways on. One whose listing is empty still reads to install the app (D-050) | #784 |
| K-179: A new chat or team, someone added to one and a GitHub sign-in leave nothing for an account deleted meanwhile, whichever commits first. The page says "Person not found", and a new group or team that commits first stops its owner's deletion (D-088) | #757 |
| K-180: A doc or a pull request of many crafted texts no longer holds the page. Its texts share room for about 10,000 elements, and those past it show as typed. A pull request's description and comments are cut at 10,000 characters, with a link to the rest (D-302) | #793 |
| K-181: The test that messages are stored only as ciphertext searches the rows for the whole sentence, not for the digits 4417, so the time in a row no longer fails it and the 27 tests after it | #750 |
| K-183: The test of two clones at once no longer fails at random. The test was at fault: when the second request heard from `gh` a few ms late, the first had ended its clone, and the stand-in `checkout` still said that no folder was there. Now the first clone stays open until the second request ends | #751 |
| K-184: A Codex session shows an edit only when Codex made it, not one that was denied or that failed. A subagent's words and context are no longer the session's, and its last message no longer takes the place of the session's answer (D-222, D-248) | #864 |
| K-187: When Codex asks its owner a question with choices, or wants wider access for a turn, the owner answers on a card in the session. The access card names each path, whether Codex may change it, and the network. It comes only in a setup where Codex may write no folder; elsewhere the request gets a no and a line. Both features are still off in Codex 0.180.0 (D-385) | #878 |
| K-189: Tests read only the whole lines of a stand-in's log, since on Linux a read can end inside one that is still being written | #752 |
| K-190: Before an urgent message rings again, the server checks the sender's signature against the row, so a message marked urgent in the database rings neither Web Push nor Bark (D-079) | #755 |
| K-191: The database holds the token of a Bark phone only encrypted, under a secret that setup makes in `/etc/webchat.env`, so a leaked dump alone no longer alerts the phone. The tokens a server already has are encrypted when it first starts with the secret (D-309) | #799 |
| K-192: `webchat.meta` holds neither the invite code nor the key that signs file addresses once setup has moved them to `/etc/webchat.env`, so a leaked dump alone no longer lets anyone sign up or download a file's ciphertext. Both keep their values (D-311) | #802 |
| K-193: The test of Antigravity's question waits for the line that closes the question. The agent sends that line beside the turn's own last line, and the test looked for both once when the turn ended | #851 |
| K-194: The test that a file is stored only as ciphertext searches the store and its rows for words of the report, not for the digits 7731, so the time in a row no longer fails it | #776 |
| K-195: The agent suite moves its folder away before it deletes it. An agent that waits for its lock tries it every minute, and one such try fell between the lock's removal and the folder's, which failed a run whose tests all passed. The sleep test ends only once its agents are idle, since an agent told to sleep still saves what it began | #848 |
| K-196: A push subscription, a Bark link or phone, a GitHub event, a GitHub App grant, a place in the landing line, a doc lock and a check-in leave nothing for an account deleted meanwhile, whichever commits first. GitHub is asked to revoke a sign-in refused for that (D-088). A sign-in that commits just before the deletion is K-233 | #795 |
| K-197: Removing an agent no longer deadlocks with a message it is sending, which failed one of the two. The message is stored and the agent goes (D-088) | #775 |
| K-198: The page from the device works in Firefox 162 and in the iPhone simulator, iOS 27.3, in a Safari tab and from the home screen, as it does in Chromium: a launch, one with no network and the first after a deploy, with two accounts. A tab that Safari restored showed the chat list of its first visit, since a browser answers such a tab from its cache, so API requests now skip that cache. After a minute of rest a check-in takes Firefox 38 ms, not 21, since only it lacks `addRoutes` (D-273) | #783 |
| K-199: CI's id check fails when a new entry takes the id of a done row, or two rows share one | #777 |
| K-200: A group or a channel with no key, or with one from before keys named their chat, gets one only from a member's click, so an account the server adds gets none by itself. It shows its members and the Make a new key button of D-285, and a direct chat still gets its key on a send | #778 |
| K-201: A page makes a group's or a channel's next key by itself only when it knows that everyone listed holds the last one, so an account the server adds gets none, whoever the server takes out. Else the chat names the people without proof beside the Make a new key button, and a real leave can wait for that click. A new channel, or a removal, asks the user to look again when someone was added meanwhile (D-365) | #857 |
| K-202: The database no longer keeps how many files each account sent in past months. The first sign-in after a month deletes its counts, and a deleted account takes its own along, whichever of its upload and its deletion commits first. This month's counts stay, since they hold the limits (D-123, D-088) | #818 |
| K-203: No bot runs on Hermes, whose sessions list no plan mode and whose shell runs commands without asking. A bot saved with it says why it does not answer, the page does not offer Hermes for a bot, and an agent with only Hermes linked offers no bots (D-265) | #779 |
| K-207: The limit on how long crafted Markdown takes to render counts the processor time of the test's thread, not the time on the clock, so a busy machine no longer fails `test/markdown.test.ts` at random. It is still 200 ms, and the code before #730 still fails it | #812 |
| K-215: The first click no longer plays every sound that waited for it at once. An urgent message that still rings then gives one ring, as loud as any other, and a message that came before the click stays silent (D-226) | #810 |
| K-219: The test of an image sent mid-turn has 120 seconds, as the test around it now has, so a busy machine no longer fails it. Nothing hangs. On four cores at a load of 17 to 50 its six turns took 15 to 18 seconds, and it had only the run's 15, because a subtest does not take its parent's limit. The test after it failed because the one cut off was still running | #852 |
| K-223: A `DATABASE_URL` with `sslrootcert`, `sslcert`, `sslkey` or `sslnegotiation`, which replaced the TLS choice, stops the server with a message that names `sslmode` and `DATABASE_CA_CERT` (D-325) | #814 |
| K-225: Signing out no longer depends on push. In a browser that has no push, refuses it or is still installing its first service worker, the server gets the logout and the device drops what a sign-out removes (D-072) | #796 |
| K-229: A device takes a chat's next key only when it follows the last one it took, and sends only while whoever made the key is still in the chat. For any other key it sends nothing, and a group or a channel shows its members and the Make a new key button (D-303) | #800 |
| K-233: Deleting an account asks GitHub to revoke the token that the deletion removed, so a sign-in that commits just before it leaves WebChat with no access on GitHub (D-088) | #804 |
| K-237: A `DATABASE_URL` that cannot be read, or whose first connection fails, stops the server with a message that names the setting, a code and the characters to escape, and does not repeat its value (D-307) | #798 |
| K-239: Coloring code and drawing formulas no longer hold the page, in a chat, a doc, a pull request or an agent's thread. Each task draws a bounded part, code that is too heavy to color stays plain, and a formula that defines commands or uses the inner ones of KaTeX shows as typed (D-308) | #811 |
| K-247: A device remembers what each chat was when it first saw it, a direct chat with whom, a group, or a channel of which team, also after a sign-out. It refuses a chat that the server later calls something else, and so does the agent. Nobody gets a copy of its key from there (D-312) | #805 |
| K-249: The database holds the token of a Bark link and the key of its encrypted alerts only encrypted, under `BARK_TOKEN_SECRET`. The links a server already has are encrypted at its next start and keep their address, key and phones (D-309) | #803 |
| K-253: A push subscription stays with the first account that uses it, also after a sign-out or once the account is deleted. A browser that someone else signs in to makes a new one by itself (D-140) | #808 |
| K-255: The page and the agent compare a person's public key with the one this device pinned each time they wrap a chat key for it, open a copy with it or check a signature with it. The warning and the Verified mark always belong to the record in use (D-018) | #806 |
| K-259: The key backup, which a device without its keys asks for, takes the same limits as sign-in, and the two count together: at most 50 wrong passwords for a name in 15 minutes, from all networks. A browser that signed in before has 50 of its own, so a person can still unlock their messages there while strangers use up the name (D-306) | #809 |
| K-261: An urgent alert that a device already shows ends there, with its ringing, at the first check-in after another device reads the message. An alert for a newer message or of another chat stays (D-078) | #829 |
| K-263: The browser's cache keeps no answer of the API: every answer says so, a test fails when one does not, and the page's own requests drop what the browser held for their address. The page still opens with no network (D-320) | #816 |
| K-265: Of the four agent tests, one was stuck and three were slow. A check-in could lose a message for good when a later message of another chat committed first. Now the next check-in brings it (D-048). The bot tests ask a stand-in for `gh`, no longer GitHub itself, and the three slow tests and the one of R-132 have limits that fit a busy machine | #858 |
| K-267: The page keeps every key it pinned when a session ends, when another account signs in to the browser and when two tabs save. A save adds to the pins on the device, or changes the one whose code the user checked (D-018) | #817 |
| K-269: Code in a language that WebChat does not know, or from a file whose ending it does not know, always shows plain. A return from GitHub shows a notice only for a result that WebChat knows | #813 |
| K-271: The agent saves its account file whole. Each save goes to a second file, which only its owner can read, and that file then takes the place of the last one (D-085) | #815 |
| K-273: A plain connection to Postgres stays plain with `PGSSLMODE` set. It used TLS with `no-verify`, and `require` refused it, for `sslmode=disable` and for localhost without `sslmode` (D-279) | #821 |
| K-279: Only a sign-up or the right password at sign-in marks a browser as one that signed in to an account before. A sign-out leaves the mark as it is (D-306) | #820 |
| K-281: WebChat asks GitHub to revoke each token it stops keeping: on a disconnect, a new sign-in, one that fails, and when an account or an agent goes. The new connection, and another WebChat account that uses the same GitHub account, keep working (D-033, D-088) | #822 |
| K-283: A group, a channel or a team that someone makes opens only under the id the page made its key for, a whole number. A new team's first chat joins only a team the page did not know when it made the key (D-312) | #823 |
| K-285: `PGSSLNEGOTIATION` in the environment does not change or stop the connection to Postgres. `direct` stopped the server, and so did a value that node-postgres does not know, with a message that blamed the password (D-279) | #833 |
| K-287: The open tabs of an account share what the device knows about keys: the keys each person had first, the codes the user checked, the keys that chats replaced and who is in each group. A save adds to that, and a check in one tab ends the warning in the others (D-332) | #832 |
| K-288: The open tabs of an account share which docs the user read and which urgent alerts they dismissed. The newest version read counts, and a tab saves nothing once its account signed out (D-357) | #850 |
| K-289: An urgent alert that waits for an offline device is replaced only by that device's own next ring: each push subscription has its own `Topic` (D-079) | #824 |
| K-291: On Linux the desktop app and its agent keep no folder of the AppImage's mount in their environment, and no PATH the agent saves holds one (D-334) | #828 |
| K-293: Land decides from GitHub's word on every check, so one past the first 50 that failed or still runs counts too, and a pull request's details say how many checks they leave out | #827 |
| K-301: The test of a runner that goes and comes back waits until the round's work has started before the runner goes. Its cancel could come while the round still saved the account file, and the test's own work then never ended | #830 |
| K-307: On Windows the agent finds a harness that is an `.exe` on the PATH, and takes no other file for one, such as the scripts npm installs | #865 |
| K-309: An id that a page reserves for a new chat takes only the key this page makes for it, in every open tab, and serves one new chat (D-303) | #836 |
| K-311: The server starts only with an `sslmode` in `DATABASE_URL` that it knows, given once. Otherwise it stops with a message that lists the values (D-344) | #835 |
| K-313: The agent of a packaged desktop app opens no debugger while it runs, and the desktop job checks that on the app it built (D-317) | #837 |
| K-315: A new chat key's id names the kind of chat the key is for and, in a direct chat, its two people. Pages and agents refuse it in a chat of another kind or pair, and an older direct chat gets a new key (D-346) | #841 |
| K-317: A sign-out clears the device at once and lasts until the server has heard it. A session that ends saves no chat key afterwards, and a browser without an account shows no push (D-347) | #839 |
| K-318: A message sent while the page starts stays on the device until the server has it, so it is there after a reload when it fails. One removed meanwhile stays removed (D-051) | #845 |
| K-319: The `webchat-agent` program of a release opens no debugger while it runs, and CI checks that on the program it built (D-155) | #838 |
| K-323: A page serves one account. What it began ends with the sign-out, the next sign-in starts on a fresh page, and a device saves drafts and unsent messages only for the account it holds (D-350) | #842 |
| K-325: A page shows and saves a doc, a card of a board and a team's context only in the chat they belong to, which the device remembers (D-351) | #840 |
| K-327: A member's tick on a team's skill names the owner whose approval it takes, and counts only while that person owns the team. After a handover the member ticks the skill again (D-198) | #843 |
| K-328: "Add a folder or skill" opens a folder picker again, so a folder, a skill and a newer version of one can be added (D-263) | #844 |
| K-329: A team's new docs go to the channel it began with, and only a doc there counts as its board or its context. The page and the agent remember that channel (D-353) | #846 |
| K-331: A file in a message, a question to an agent or a team's context opens only when its bytes match the SHA-256 that its author signed. With no hash it opens until 31 January 2027 in a message or a question, and never in a team's context (D-354) | #847 |
| K-335: A message that the server stored counts as sent once a check-in or the chat's history brings it, also when its send ended in an error. Only a message of the same account counts (D-051) | #849 |
| K-347: A message you send stays on your page as you wrote it, and an agent keeps its own the same way. From the server's answer they take only its id and its time (D-016) | #855 |
| K-349: The test of an agent put to sleep waits for the line that says so. The agent falls asleep first and sends that line right after, and the test looked for it once, as soon as the agent was asleep | #854 |
| K-351: A team's owner reads the files of a waiting skill, and what changed since the approved version, in the window where they approve it. An approval takes exactly the version in that window (D-364) | #860 |
| K-355: A check-in brings a message that commits late also when more than 500 others came in the same 15 seconds, or just as many new ones after it (D-048). Catching up on 60,000 messages in 40 chats took the database 22 ms for each check-in on a laptop, and 39 before | #872 |
| K-356: Three tests no longer fail because other work keeps the machine busy. The guard on the chat's text styles compares the processor time of 32,000 characters in one text and in 32, the photo test waits for the photo, and the bot test that looks cards up and the setup of its file have 120 seconds each | #873 |
| K-359: On a new device the form of the Coding agents pane offers a folder project after the chat's first two requests, however long the chat is, since the agent repeats its list every 40 messages (D-378). With 10,000 messages at 100 ms and 10 Mbit/s that takes 0.7 seconds, not 10. A laptop that is paired again now also tells its new chat | #867 |
| K-361: A group's or a channel's key ends once someone who had it is no longer in the chat. Each page and agent decides that itself, writes nothing more under it, and the chat gets its next key as after a leave (D-369) | #866 |
| K-367: A browser takes an account as your agent when you connected it there, confirmed it, or its first list had it. Any other stays a person, to whom the page sends nothing by itself (D-372) | #877 |
| K-371: An agent whose record of people's keys and chats is missing or broken stops until its owner pairs it again, and `webchat-agent status` says why. One that cannot read the record for a moment waits and goes on by itself (D-374) | #885 |
| K-373: A Codex patch that fails halfway shows an edit for each file it wrote, and for no other, also when its owner denied the second try. Codex names every file of such a patch, so the agent looks at the files themselves (D-386) | #875 |
| K-375: When Hermes or Antigravity asks for a permission, the card shows the server, the tool and its input, a web address, or the full path of a file. Allow for this run covers exactly what the card showed (D-376) | #874 |
| K-381: A turn whose Codex exits while it starts fails with the exit's reason, wherever the start was. Before, one that exited while the start read the session's details left its turn running for up to 2 hours (D-275) | #870 |
| K-385: The test of a channel listed later no longer fails at random. The test was at fault: it started a second agent from the account file before the first had finished writing it. Now it waits until the file holds the team | #871 |
| K-389: A check-in brings a message that commits late however long ago it was sent, also to a device that slept or a hidden tab. Before, one that came over 15 seconds later lost it. A long sleep repeats no old message (D-048) | #876 |
| K-401: The card of a Codex command says that it may run outside Codex's sandbox, and in which folder when that is not the session's. Allow for this run covers exactly what the card says. Text typed into a running program asks each time, and a request that the card cannot show gets a no and a line (D-389) | #880 |
| K-403: Two copies of the K-172 test on one computer no longer end each other's programs. The test was at fault: each copy ended every process of the session name `s-ends`. Now each run ends a session name of its own | #879 |
| K-405: The card of a Codex patch says what it does to each file, such as `New file` or `Delete`, and where it moves one. A plain edit still shows its path alone. Allow for this run covers exactly what the card says, and a patch that the card cannot show, or that holds another number of changes, gets a no and a line (D-391) | #884 |
| K-407: The card of a Claude Code command says when Claude Code asks to run it outside its sandbox, and Allow for this run covers exactly what the card says. A `cd` holds only for the command it is in, so a later one for that folder names it on its card (D-392) | #882 |
| K-409: The test that a run's image reaches the server only sealed no longer fails at random. The test was at fault: it looked for the letters `IHDR` in rows whose base64 spells them in about one run of 18,000. Now it looks for the start of the image as base64, the form a row would hold, which it missed before. The tests of a push's text and of a saved agent chat look for words with a space for the same reason | #881 |
| K-411: The panel of a card's run shows each line of a permission card on its own, as a session does, and a long path or command wraps inside it. It drew the text as one paragraph before | #883 |
| K-413: The harness picker shows whole in the pane beside the new card form, so its harness tabs take a click | #923 |
| K-414: New project shows the request for the folder it waits for, so its owner approves it there and keeps the name they typed. A decline, a folder window that does not open and a folder that is connected already each end the wait | #924 |
| K-415: When a second request of one check-in fails, the agent acts at once on the messages that the first brought. It threw them away before, and the server did not send them again, so a question, a Stop or a yes to a permission could vanish (D-048) | #915 |
| K-416: An edit that Claude Code asks about comes back as it was sent, whatever language it is in. A character of several bytes, such as `é` or `日`, that fell across two pieces of the request became `�`, and Claude Code wrote that to the file | #916 |
| K-417: An idle tab on the Bots page or on a grid of sessions loads the new version after a deploy and shows the same view. It kept the old version until its owner reloaded it, since a browser takes that address as a jump inside the page (D-040) | #917 |
| K-418: An agent asked in a chat to close, drop or reopen a card drafts that status, and the draft shows it before its owner adds it. The status was dropped before without a word, and the page said "Updated K-7" though the card had not moved. A close that the board would not count, on a teammate's card or on one in review without an approval, is refused with the reason (D-104) | #918 |
| K-419: The test that serves every folder no longer fails on a slow machine. The test was at fault: the quiet note of what a session runs with comes five seconds after the owner stops it, and two checks took it for a second answer. Now both look only at what the agent says | #921 |
| K-420: Antigravity starts only on its owner's press, since Google may suspend an account for unattended runs. It runs no bot and no scheduled task, and says why, and a failed check or a conflict on its draft waits for the owner's go (D-422) | #922 |
| K-421: An agent stays out of a team or group when its owner leaves while someone adds it. The server looked for the owner before it took the lock, so the agent could stay without them and get the chat's next keys (D-044) | #928 |
| K-422: Whoever pressed Land hears it when someone else takes the pull request out of the line, and who did. They waited for a merge that never came (D-238) | #928 |
| K-423: In the desktop app an agent chat on the screen counts as read when a message comes over the app's own channel. The badge stayed at 1, since that way did not move the chat's last message (D-168) | #925 |
| K-424: A reaction that did not send gives way to the last one the server has, also when two quick ones wait at once. The first stayed on the page, and none from another device replaced it before a reload | #925 |
| K-425: A pause, or any other end of a card's run, that the server does not hear is told once it is back, after a restart of the agent too, and the run keeps what it had. A pause reported while the server restarted counted as a failed run before, which ended the session and closed the draft (D-136) | #926 |
| K-426: A crash while the agent saves what it knows of its chats leaves the last whole file, for `conversations.json` and for the files of Codex and the ACP agents. Half a `conversations.json` read as no sessions at all before, and half a file of Codex made every turn fail. A torn `codex-writes.json` now gives no wider access until the computer restarts | #926 |
| K-427: A link or connect request made while the server restarts shows once it is back, and shows once. The agent deleted the request's file before it sent it, so the terminal said to approve it in WebChat and nothing showed there | #926 |
| K-428: Ctrl+B and Ctrl+G move the cursor in a text box on a Mac again, and only Cmd opens the board and the pull requests there. Under an open window, no shortcut of the sidebar or of the desktop tabs acts, and a number key answers no question behind it, so typed text stays | #927 |
| K-429: Escape with the model picker, the permissions menu, the list of files or the Quote button open in a card's window closes only that, and the next press closes the card. It closed the card at once before | #927 |
| K-430: When a message with a file does not upload to the agent, the box gets it back above what was typed meanwhile, with its files, and a toast says that it was not sent. It replaced the next message before, without a word | #927 |
| K-431: A card's Ask for changes note and a pull request's review ask before Escape or Close drops them, also with the review's box folded. Both went without a question before | #927 |
| K-432: Sessions from your terminal offers its button again after a change of machine. It waited for ever, since the first machine was the one asked | #927 |
| K-433: In the desktop app's launcher, the Enter that ends a word typed with an input method only takes the word. It opened the row under it too | #927 |
| K-434: A run's card in a chat and its card on the board say No answer when the wait ends, also while nothing else on the page changes. They said Waiting for the agent until something did | #927 |
| K-435: An urgent message shows above an open window, with its buttons in reach, and Escape leaves it up. It waited behind the window, where no click reached it. Open chat asks first when that window holds typed words | #927 |
| K-436: A message that arrives while a chat's first page is still being opened shows. It was missing until a reload | #925 |
| K-437: The Mac app says so when an update does not download, and keeps running. It restarted in the old version as if the update had worked (D-183) | #929 |
| K-438: The desktop app runs one agent when a code or a quit comes while it still looks for another one on the machine. It could start a second agent that nothing stopped | #929 |
| K-439: Turn off on this device lasts until its person turns push on again there. The next start of the page turned it on again | #929 |
| K-440: A GitHub poll saves and tells nothing once its owner has connected another account. It could save the first account's pull requests under the second | #930 |
| K-441: The server keeps no stream of a page that closed while the stream opened, and a second page that opens at the same moment hides no change from the first (D-201) | #930 |
| K-442: A request with a NUL in a name, an address or a sign-in gets a 400. It got a 500 and an entry in the server's log | #930 |
| K-443: New team, group, channel, doc and project, a new name for a doc or a chat, and the name of a new agent ask before Escape or Close drops what was typed. It was gone without a word | #927 |
| K-444: Every button of the board's header is on screen in a narrow window. At 768 pixels the switch between the list and the board was cut off | #931 |
| K-445: The box for a follow-up keeps room for words in a narrow window, and its harness picker stays inside the pane. At 768 pixels the box showed one letter and the picker's tabs were cut off (K-413) | #931 |
| K-446: A long word in a card's title wraps. It ran out of the card's window, and in the preview of a new card it pushed the form's buttons off a phone's screen | #931 |
| K-447: An agent's draft that names something no card is called, such as `constructor`, as the card it changes is a new card. It got a kind that no card has, so nobody could add it | #926 |
| K-448: Text right under a card's status stays the card's text. It counted as part of the status, and the card's next button wrote over it | #932 |
| K-449: A team's skill does not load on a machine whose disk takes two of its files as one, and the agent says so. The second replaced the first, so the agent could follow other words than the review showed (D-364) | #932 |
| K-451: Only an agent's owner learns which repositories it has a folder for, and when it was there last. The server told every account | #933 |
| K-452: The server deletes files past their 7 days, and uploads that nobody sent, every 10 minutes. They stayed until the next upload (D-123) | #933 |
| K-453: A pull request keeps its place in the landing line when GitHub answers with a rate limit or `Something went wrong`. It left the line (D-238) | #933 |
| K-454: A team can link any repository of an organization that its owner manages. The list ended after 100 of one installation, and after 20 installations (D-050) | #933 |
| K-455: A pause or a removal of a scheduled task counts however late it reaches the agent, and so do sleep, removal and the end of a talk for a bot. After 10 minutes the agent dropped it, and the task ran (D-410) | #934 |
| K-456: A chat works in a folder with very many changed files. The list of them could be too long for one line, which ended the agent's runner and every turn in it | #934 |
| K-457: A bot that gets a message over 10 minutes late says that it skipped it, as a coding agent does. It said nothing | #934 |
| K-458: A draft of a doc's section or a card that a teammate changed since says so, shows what it would change, and saves only on its person's word. It replaced the newer text by itself (D-081) | #935 |
| K-459: The text of a new section that never reached the server comes back in the next one. It was lost (D-081) | #935 |
| K-460: A chat stays where its reader is while a reaction or a report comes in. It jumped to the end when the last message was theirs | #935 |
| K-461: One tab at a time edits a section of a doc, and a second tab can take it over, which starts a new version. Two tabs of one person overwrote each other (D-081) | #935 |
| K-462: Code in four backticks shows whole, with the three inside it, and three backticks around words in one line no longer turn the rest of the text into code | #935 |
| K-463: Code in a list keeps its empty lines | #935 |
| K-464: An owner can pause or remove a scheduled task, and put a bot to sleep or remove it, while their computer is off. The page offered neither, so what they wanted to stop ran once it woke (D-410) | #934 |
| K-465: The agent keeps the answers of a chat until the server has them, through a restart too, and each arrives once and in its order. One that was sent while the server restarted was lost, and the chat said Working for good | #936 |
| K-466: A card whose pull request closed can run again in any repository. The mark of its first claim stayed for good without this repository's own workflow | #936 |
| K-467: A file attached to a first question whose download failed reaches the next turn. It was dropped without a word | #936 |
| K-468: The agent follows a default branch to its new name, and forgets a branch that is gone. It went on from the old one's last commit | #936 |
| K-469: A chat goes on in its own copy after its owner moved the folder and connected it again | #936 |
| K-470: Each permission request that an agent has open gets its buttons, the oldest first, and the buttons of a card's run take no press in their first moment. A second request hid the first for good (D-120) | #937 |
| K-471: The board counts no Stop and no fix that was not sent | #937 |
| K-472: A run that its owner cancelled stays cancelled. After half an hour it said No answer | #937 |
| K-473: A pin, a name, a snooze, a folder's team or a skill's tick that did not send does not count, and the list of sessions offers to send it again or drop it | #937 |
| K-474: A quoted formula is its TeX, once. It came out as its letters and its TeX | #937 |
| K-475: The names of senders in a group, the grey words and “Asking you” of a selected row, and green initials, stand out by at least 4.5 to 1 in both themes, which a test holds. Names in the dark theme had 2.6 to 3.3 | #938 |
| K-476: A long name wraps in the dialog of security codes. It made the dialog scroll sideways on a phone | #938 |
| K-477: Escape in a search, and closing a doc's editor, put the keyboard back on the button that opened it. It started again at the top of the page | #938 |
| K-478: The browser's Back over a dialog with typed text asks before the text goes, as Escape does. The page changed and the text was lost | #938 |
| K-479: A message whose key a device could not take opens as soon as the chat has a new key. It stayed “Encrypted message” until a reload, and its reactions were missing | #939 |
| K-480: A read mark whose request fails goes out again with the next check-in. The open chat showed as unread, and the sender never saw it as read | #939 |
| K-481: A failed run says on its public pull request only a reason that WebChat itself gives. It wrote the error there, with the command and the paths of the owner's machine, and the agent's words to its owner | #940 |
| K-482: A card's finished work outlives a GitHub that is away: the agent tries again for half a minute, then the run pauses with its commits until its owner says go on. One failed answer closed the draft, and nobody pushed the work | #940 |
| K-483: A Stop on a watched draft or an open plan holds over a restart of the agent. It went on | #940 |
| K-484: A review or a failed check that comes while the server is away is reported and fixed at the next look. It was lost | #940 |
| K-485: The agent waits for a record it cannot read, and says which, and it sets a broken one aside. It took both for empty and wrote over them | #940 |
| K-486: A card whose work is pushed is finished, also when GitHub refuses the draft's new title. It read as failed | #940 |
| K-487: A run whose end finds a full disk says once how it ended. It said that it finished, and then that it failed | #926 |
| K-488: A go on a plan whose card runs from a later start leaves the plan open, and the agent says why it waits. The plan was gone, with no word | #940 |
| K-489: A bot whose save found no room on the disk is saved at the next one. It was gone after a restart | #940 |
| K-490: A file whose name Git reads as a pattern, such as `:notes.txt`, is committed like any other for a harness that cannot commit. It stopped the commit | #940 |
| K-491: A forked chat's copy holds a folder that became a link as that link. It held the files from behind the link, which may lie outside the copy | #940 |
| K-492: A tap on a quote leads to its message, also one that the page had not loaded. It did nothing then. A quote whose message is gone from the chat is no button (D-029) | #941 |
| K-493: Export to PDF holds the whole of long lines of code, wide tables and wide formulas. It cut what the screen scrolls to | #941 |
| K-494: An empty file is refused at once, with the reason. The server said that a file is at most 10 MB. A large text file is called too large, and no longer sometimes of the wrong type | #941 |
| K-495: A file's name shows its real ending. A mark that turns text around could show `fdp.txt` as `txt.pdf` | #941 |
| K-496: An address with a name that every object has, as in `#/doc/toString`, opens nothing. It opened an empty doc | #941 |
| K-497: The dialog of a team or group that a person was removed from stays closed when they are added again. It came back by itself | #941 |
| K-498: A phone shows the button that searches a chat (D-245) | #941 |
| K-499: A reaction, a sign-in that failed, and a change under Members give the keyboard its place back | #941 |
| K-500: The Members dialog of a team says team. It asked to leave or delete the project | #941 |
| K-501: A permission card names each mark that draws nothing or turns the text around, as the review of a skill does (D-364). Such a mark could make a command read as another one | #941 |
| K-502: A doc that is deleted while it is open says so. It went without a word | #941 |
| K-503: The Enter that ends a word of an input method sends no message in Safari | #941 |
| K-504: A card's run whose coding agent fails, such as at a usage limit, or that a restart of the machine cuts off, pauses with its commits. It closed the draft, and nobody pushed the work | #940 |
| K-505: Text with an invisible line separator, common in text copied from a web page or a PDF, reaches the agent, and its answer comes back. The chat said Working for good | #942 |
| K-506: A question about a repository with Git LFS files gets its answer. Making the copy for it failed | #942 |
| K-507: The agent commits no file that still holds merge conflict marks, and says which one it is. It pushed them to the draft | #942 |
| K-508: A start after a power cut or a kill, in the moment an agent claimed a card, closes the draft it had just opened and frees the card. Every later start said that the card is claimed already | #936 |
| K-509: After a power cut the agent starts again though another program has its old process number. It waited for that program to end | #942 |
| K-510: A fix of a watched draft names the default branch by its new name after a rename, and fetches it. It told the agent to merge the old one, which changed nothing | #936 |
| K-511: Two agents that claim one card in the same second for branches of one name do not both get it | #936 |
| K-512: Uninstall says where the folders of chats and cards stay, since they can hold work that is nowhere else | #942 |
| K-514: A review and a merge name the commit the reader opened. A push in between sent the review to commits that they never saw. The page now asks them to load it again first | #943 |
| K-515: A doc's section and a new card keep a text of more than 10,000 characters and say how far over it is. The box cut a paste without a word | #943 |
| K-516: On a touch screen the edge of the agents sidebar follows the finger, and only that finger. A later swipe moved it too | #943 |
| K-517: The page names Firefox 125 as the oldest it runs in. Before it, the box for any emoji sent nothing | #943 |
| K-518: A notification of a chat that is gone says so also when it starts the app | #943 |
| K-519: The next key of a chat links only to a key this device knows, or one that follows from it, when the person who goes has new keys. A server could make up the one before, so later members could not read the earlier messages | #943 |
| K-520: On an iPhone, a tap into the text of a doc no longer zooms the page and cuts off Done. Every field on a touch screen has letters of 16 px or more, also with a small interface text size (D-053) | #944 |
| K-521: A submodule that an agent plants in its own copy runs none of its programs when the chat is forked, published or ended (D-423). A publish holds the commit a submodule moved to, a fork keeps the submodule's folder, and new code arrives though a submodule's own server refuses | #945 |
| K-522: On an iPhone, the time of a scheduled task or a bot fits its dialog, and the first tap opens the picker (D-053) | #944 |
| K-523: A GitHub repository with no commit gets a sentence that says so and what to do, in a chat, a card's run and a clone | #946 |
| K-524: On an iPhone, a banner of Safari's no longer hides the bar of places, and a field low in a form scrolls above the keyboard (D-053) | #944 |
| K-525: In Settings on an iPhone, the color scheme pictures fill their frames, the ring of the close button is whole, and no text points at a Bark section that is not there | #944 |
| K-526: When a command fails, a chat reads what it said, not its command line and the owner's folders, and a copy that could not be made leaves no branch behind | #947 |
| K-527: An agent whose event stream gets no answer asks again after a minute | #947 |
| K-528: A turn goes on after the laptop slept for hours. Before, the agent counted the sleep as silence and gave the turn up as the machine woke | #948 |
| K-529: On a Mac, the desktop app with its window closed asks for its event stream again when the server gives no answer for a minute. Before, no message alerted until its owner opened the window (D-234) | #949 |
| K-530: A page whose answer stops halfway checks in again after a minute, and a photo or a file that stops loading fails and can be opened again. Before, the page showed no new message until a reload (D-077) | #949 |
| K-531: A photo or a file whose upload gets no answer shows "Not sent" after a limit that grows with its size. Before, it and every later message in its chat waited until a reload (D-077) | #949 |
| K-532: A push shows its notification at once. Before, it waited until the server answered that the message had arrived, so a server out of reach could cost the notification | #949 |
| K-533: An agent on a slow line reads an answer or a file whole while parts of it keep coming. Before, it dropped an answer after a minute, and asked for the same messages again for good (D-077) | #949 |
| K-534: The tools that package the desktop app hold `tar` 8.2.3 and `minimatch` 11.0.31, which closes 8 Dependabot alerts. Only the lock file moved, and no installed app held either package | #956 |
| K-535: An installed Windows app updates itself. Its feed named `WebChat-Setup-<version>.exe` and the release held `WebChat.Setup.<version>.exe`, so every update got a 404. The two now match, and a build whose feed names a missing file fails (D-183) | #957 |
| K-536: A large file uploads on a slow line, since the server waits as long as the page; before, it stopped every request after five minutes (D-077). The browser's Back asks before a typed Ask for changes note goes, and Open the card before a typed review does. A new card cannot be discarded while it is being saved; before, it appeared anyway. A line that a person starts with "Checked:" shows on the card (D-426) | #961 |
| K-537: "Open pull request" on a card, a clicked notification and "Open chat" on an urgent message ask before a typed note, new card or review goes. A new channel, doc or team, a new doc name, an Ask for changes note and a review can no longer be discarded while they are being saved; before, they were saved anyway. A card that is moved or assigned keeps its blank lines | #962 |
| Q-1: Updates move to rings over Server-Sent Events, not WebSockets (D-201) | #455 |
| Q-3: Should the Pull requests pane move to the GitHub App too? | Done. Answered on 2026-11-01: the owner keeps the OAuth App for the pane |
| Q-5: Does a resumed Claude Code session hear the plugin's doorbell? | #117 |
| Q-6: How a pull request is tested on the main it lands on: the merge queue (D-204) | #467 |
| Q-7: Should a card run stop needing the owner's gh token? | #193 |
| Q-9: Move to an organization for the merge queue? Yes, to Hzxon-Organization (D-204) | #467 |
| R-002: New keys when someone leaves or is removed, leaving, handing over (D-044, D-045) | #13 |
| R-003: Add people to groups, who read the history (D-043) | #10 |
| R-005: Send photos and files, encrypted in the browser, at most 10 MB each and kept for 7 days. The page that receives one checks its type (D-123) | #236, #238, #760 |
| R-015: A review submitted as "Comment" becomes an event, and so does a comment the user answered before the next poll | #753 |
| R-018: Alerts on iPhones without Web Push, through the Bark app (D-054) | #23 |
| R-019: Urgent messages ring like an alarm with every tab closed (D-079) | #69 |
| R-020: Shared Markdown docs in projects (D-081) | #73 |
| R-021: Project board of decisions and roadmap cards (D-082) | #75 |
| R-022: A work-tool palette and type, step 1 of the rebrand (D-083) | #77 |
| R-027: Run a card with a coding agent: headless client, run messages, Claude Code, busy flag, Codex and Hermes (D-085 to D-087) | #85, #86, #87, #88, #89 |
| R-028: Delete an account (D-088) | #94 |
| R-030: Run cards from a Claude Code plugin (D-092, D-093) | #100 |
| R-031: The pairing code carries the WebChat address (D-093) | #101 |
| R-032: Every open repository takes its own runs (D-094) | #104 |
| R-033: The owner removes an agent | #105 |
| R-034: The owner deletes a channel (D-096) | #110 |
| R-035: A Coding agents pane where the owner talks with their agents (D-097, D-101 to D-105) | #114, #117, #119, #120, #121, #122 |
| R-036: One Claude Code window serves every repository, and the agent clones on its owner's click (D-094, D-101, D-108) | #131 |
| R-037: An agent runs several cards at once (D-085, D-086, D-099) | #130 |
| R-038: The Coding agents pane lists projects, and a conversation belongs to one (D-102, D-103) | #132 |
| R-039: The owner chooses what their agent's runs load from their Claude setup | #165, #159 |
| R-040: The board is the source of truth, and the repository follows it | #167, #159 |
| R-041: The agent checks a new card, and the board numbers it | #166 |
| R-042: A card run follows the repository's workflow | #168 |
| R-043: Run cards through a harness adapter, picked per session | #174, #176, #179 |
| R-044: Make and number a card from the terminal | #225 |
| R-045: R-045: The Coding agents row's name says nothing of board work | #227 |
| R-046: A run checks its work in a browser that reaches only its own dev server | #235, #240 |
| R-047: A card opens as a peek that holds its run | #257, #259, #272, #274 |
| R-048: A card waits for the cards it names | #277 |
| R-049: A run waits when its files overlap a running card's | #276 |
| R-050: Split the files that every card edits | #261, #263, #270 |
| R-051: CI fails a pull request that overlaps an earlier open one | #260 |
| R-052: Try the Astryx design system on the sign-in screen | #247 |
| R-053: Move every screen to Astryx | #248, #252 |
| R-054: Support Antigravity as a harness | #244 |
| R-055: Support Hermes as a harness | #243 |
| R-057: Pause a run and redirect it | #178, #181, #182, #174 |
| R-058: Keep the agent's secrets in a locked room | #206, #207, #208, #209 |
| R-059: Link harnesses from the list WebChat supports | #201 |
| R-060: Approve a harness's actions from WebChat | #204 |
| R-062: Serve the agent from a daemon as well as from the plugin | #177 |
| R-063: Connect a folder only on the owner's approval in WebChat | #202 |
| R-064: A Codex adapter, and a sandbox WebChat owns | #180, #204, #209 |
| R-065: The roadmap as lanes, with a card owner who holds its gates | #188, #189, #190 |
| R-066: Set up the agent with one command | #200 |
| R-067: The agent updates itself to its server's release | #210 |
| R-068: Ship the agent as one file per OS from GitHub releases | #199 |
| R-069: Run ACP agents from a shipped list through one adapter | #203 |
| R-071: A card from a harness session, and a prompt box in the new card form | #286 |
| R-072: The member's own harness, with its whole session shown, in WebChat | #284, #285, #287, #288, #289 |
| R-074: A session in its owner's own setup warns when its changes overlap a draft | #319 |
| R-075: Every turn runs in its owner's own harness setup, a card run in Auto (D-165) | #346 |
| R-076: The agent installs as one program that runs as its owner (D-166, D-167) | #352 |
| R-077: WebChat as a desktop app with the agent inside, which the page talks to through the app (D-168) | #354, #357 |
| R-078: An agent answers its owner's mention in a group or a channel (D-169) | #351 |
| R-079: A teammate's mention gets a talk-only answer from an agent (D-169) | #353 |
| R-080: An agent's steps, reasoning and answer show in the desktop app as its harness writes them (D-168) | #357 |
| R-081: Install the desktop app with one short command (D-173) | #366 |
| R-082: Add folder in the desktop app connects with one pick (D-177) | #377 |
| R-083: Move the signed-in screens off Astryx (D-181) | #388 |
| R-084: Check for updates in the desktop app (D-183) | #389 |
| R-085: Workspaces: any folder on a laptop, with its conversations (D-185) | #392 |
| R-086: The board is the only place: drop the repository copy (D-191) | #412 |
| R-087: Choose where the agent clones a repository, or use a checkout you already have (D-108) | #417 |
| R-088: New project: a name and several folders on one machine; it replaces Add folder and its Forget (D-193) | #419, #420 |
| R-089: A card that a check did not clear cannot go on the board or run (D-194) | #424 |
| R-090: Connect a local folder to a team, for yourself only (D-196) | #444 |
| R-091: A team's context library: files, folders and skills its agents load, each skill approved by the owner (D-198) | #446 |
| R-092: Attach photos and files to a coding agent's question (D-197) | #447 |
| R-094: Pick a card run's model, effort and permission mode, which Antigravity now honors (D-199) | #451 |
| R-095: Ring agents and visible pages over Server-Sent Events (D-201) | #456 |
| R-096: A card's pull request opens in the Pull requests view, with its description, checks, reviews, comments and files | #459 |
| R-097: Merge a pull request from its details in WebChat, as the person who clicks (D-202) | #460 |
| R-098: A test set for the board check, `npm run eval:board`, whose first runs found K-120 and K-121 (D-210) | #487 |
| R-099: The code counts toward a draft's verdict: a check names a file the default branch holds (D-208) | #476 |
| R-100: CI holds `checkBrief` and `promptBrief` to a byte budget on the test set's board, in `test/board.test.ts` (D-212) | #496 |
| R-101: An own conversation's first brief asks for at most two searches of the fetched main per topic. #506's runs found work on main in 9 of 9 turns with it on Sonnet and Haiku, against 9 and 8 of 9 without, at no time cost (D-206, D-214) | #501, #506 |
| R-102: `npm run eval:board -- --big` checks the cases on a 124-item board near the budget, which keeps the 40 KB budget and the 150-character excerpt. With that board in R-103's talks, R-101's line still searched main in every turn (D-216) | #505 |
| R-103: `npm run eval:board -- --code` runs talks with tools in a fixture repository, with and without R-101's search line, three times each (D-214) | #503 |
| R-104: A card run's session in the Coding agents pane shows its card in the right sidebar, opened by itself, with a button beside the details button to show or hide it (D-127) | #535 |
| R-105: The Coding agents sidebar lists one team or project at a time, picked in its head, with its sessions under Working, Done and Settled (D-219) | #536 |
| R-106: An agent's question offers its choices as a numbered form above the box, a pick sends it as the owner's reply, fenced code shows in a code box, and edits and tool calls fold with the other steps (D-222) | #555 |
| R-107: A reply with drafts opens with at most three short sentences, with no path: whether the card still holds, what the drafts do and which the owner adds first. Its findings follow, and ids carry their titles. `eval:board -- --code check-split` led so in 4 of 4 runs, against none of 4 before | #559 |
| R-108: A card change shows its new text once, marks the sentences it adds or rewrites and strikes through the ones it removes, and folds the card as it is behind a button | #558 |
| R-109: The desktop app is half the download on macOS and under a third of the size on disk, its agent answers 1.2 s after launch instead of 3.0 s, the chats and each pane show without React's 300 ms hold, and at rest the app's page keeps no audio context running, and it starts no agent before one is paired. Its page sends its first check-in as its code starts, and on macOS it checks for updates without a library (D-224, D-225, D-226, D-227, D-228, D-229, D-230, D-231) | #568 |
| R-110: On macOS a closed desktop window gives up its page after 2 minutes with no ring, and the app then holds 91 to 96 MB, or 104 MB once a sound has played, where its closed window held 130 to 163 MB. The app hears the rings itself and builds a hidden page at one: a message alerts once, with its text, 0.6 to 1.1 s later, and a window opened again shows the open chat and its draft. An idle account hears no ring; a teammate who comes and goes rings twice (D-234) | #569 |
| R-111: A draft in a conversation shows its heading, title, verdict and button, and folds the card's text behind one button: for a change, its marked text and the card as it is. The new card form keeps its draft open. One button under an answer's drafts that wait puts them all on the board in the agent's order, a split's contract card first; one that cannot go on keeps waiting | #571 |
| R-112: Land in the merge box sends a pull request to the server's line for its repository and base, which merges it once its checks pass on the newest base, one at a time. A failure takes it out and tells whoever pressed Land why, and the run's agent gets its fix round from the update (D-238, D-200) | #587 |
| R-113: The desktop app holds teams and sessions in tabs in its title bar. A move to another team or session changes the open tab unless that one has a tab; the other kind opens one. Each tab keeps its own Back and Forward, and the tabs come back after a restart. Cmd+W closes the tab, Cmd+T opens the list of teams and sessions, Shift+Cmd+W closes the window and Cmd+Q asks before it quits (D-241) | #598 |
| R-114: In the desktop app, Cmd+T and the + button open a launcher bar of the teams and sessions most recently active, which typing searches. A row shows unread counts, states and tabs, and the keys open it in a new tab or the open one (D-243) | #601 |
| R-115: A desktop tab drags to another place, Shift+Cmd+T reopens the tab closed last, and a menu lists the tabs once they do not fit (D-241) | #602 |
| R-116: The coding-agents pane opens its details only on request, names the agent only when there are two, keeps Make a card in the box's + menu, and lists every team's sessions under a plain title (D-219) | #603 |
| R-117: A card's peek shows its next step as one button, puts other moves under More, and says what a closed move waits for. Reviews and a clear check are rows of its facts, and a card shows its owner only when the board has two owners or more (D-244) | #605 |
| R-118: A chat's header holds Search and a More menu, a verified chat says so by its name, Mark as urgent is in the box's + menu, Context is in the team menu, a team's members open only from the sidebar, and the notifications warning is one line (D-245) | #607 |
| R-119: While the team pane shows, Cmd+B, or Ctrl+B off macOS, opens the team's board, and Cmd+G its pull requests when GitHub is set up. Each row names its key on hover | #608 |
| R-120: The launcher bar opens on New session, and a team's list offers New session in it. Either opens the Ask your agent form in a New session tab, which becomes the session. Text that matches no team or session goes in the form's box and is sent at once, or waits there for Send while the agent cannot take it (D-243) | #609 |
| R-121: Each session shows a code, its project's prefix and a number that counts per project, such as `WEB-7`, in its tab, the agents sidebar, its header and the launcher, where typing the code finds it. A new session seals its code in its first message, and no two of the owner's projects share a prefix (D-246) | #610 |
| R-122: A session's steps stream one line per action with the result under it, and a finished turn folds into one Worked for line. One panel button holds the card and the details, permissions sit in the model picker, and a gear menu replaces the sidebar's bell and foot (D-222, D-219) | #611 |
| R-123: A background command or Monitor shows as one line, its end as Claude Code's summary, and the pane lists the tasks still running. A turn Claude Code starts on its own after an answer streams its steps and posts its answer. A watched card draft shows its checks, conflicts and review under the run (D-248) | #616 |
| R-124: The account menu opens one Settings dialog: Appearance, Notifications and Account, with rows that open Agent settings and Pull request alerts. Appearance holds the color scheme, five accent themes, contrast, chat width, density, reduce motion, the interface and code fonts and sizes, and word wrap, kept on the device (D-249) | #617 |
| R-125: An edit's step shows its diff as Claude Code's terminal does: line numbers, three lines around each change, red and green rows and the changed words marked, ten rows before the rest. A Claude Code edit sends the hunks Claude Code reports, and an older agent's edit shows the lines both texts share as unchanged. A `diff` fence in an answer, a doc or a pull request shows the same way (D-252) | #620 |
| R-126: A card's watch row says the agent checks the draft every minute while it is online, and that nothing does while it is not, with the last line it sent. It names what the agent fixes on its own and that a review waits for the owner. A draft someone else pushed to says the agent only waits for its merge or close (D-254) | #626 |
| R-127: On a window at least 1100 px wide, the Coding agents pane shows one session, two side by side or four in a grid. A click focuses a pane and a session opens in the focused pane. In the desktop app one tab holds the grid, and a narrower window shows the focused pane alone (D-258) | #635 |
| R-129: Claude Code, Hermes and Antigravity send their owner a PNG in the middle of a turn, with `send_image`, in a chat and from a card run. No question appears, and the turn goes on. A file outside the working folder and the temporary folders is refused with a line that says to copy it (D-125) | #714 |
| R-132: Antigravity asks its owner in the middle of a turn, in a chat and from a card run, with the question card Claude Code uses. A pick, several picks or own words go back and the same turn goes on, and Skip, Stop and a turn that ends each leave no open card. A question the card cannot hold is declined, with a line in the session that says what was asked. A question of any agent may now stay open past two hours (D-268) | #716 |
| R-133: Every bot runs in a sandbox. It may get one folder, which the agent itself reads for it, and web search, and none of the harness's own tools. On a Mac a wall also keeps the program from the owner's files. Real bots on Claude Code, Codex, Hermes and Antigravity read their folder and failed to leave it, to write a file and to run a command. The page to pick the tools is R-134 (D-290) | #785 |
| R-136: WebChat is a ticket manager with a board, chat and pull requests. The coding agent, bots, card runs, schedules and team context are gone from the page, the server, the desktop app and the releases. A card needs no check to move. Old agent accounts and their chats are hidden and refused, not deleted, and what they signed still opens (D-426) | #954 |
| R-137: A card names the member who does it. Any member gives it to anyone, and moves it to any lane: with a mouse, with a finger on a phone, with Shift and an arrow key, or from a menu. The member hears of it in their direct chat and finds the card under "Mine". Nobody has to wait for the person who opened a card, who alone may delete it (D-427) | #955 |
