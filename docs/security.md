# Security

For everyone who uses WebChat. The [README](../README.md) explains how to install it.

All of it runs in the browser with Web Crypto ([shared/e2ee.ts](../shared/e2ee.ts)).

- **Your password never leaves the browser.** PBKDF2 (600,000 rounds) and HKDF turn it into a login
  key, which the server stores only as a scrypt hash, and a backup key.
- **Account keys** are a P-256 ECDH pair, which receives chat keys, and an ECDSA pair, which signs.
  The server stores the private keys only sealed with the backup key, so any device you sign in on
  reads your history. On a device they are non-exportable keys in IndexedDB, removed at sign-out.
- **The browser's cache keeps no answer of the API.** The server says so on each one but the event
  stream, which carries no content (D-320).
- **Each chat has its own AES-256-GCM key**, wrapped for each member through ECDH.
- **Every message is padded, encrypted and signed.** Padding rounds it up to a fixed size, such as
  256 bytes or 1 KB. The signature covers the ciphertext, the chat, the sender, the urgent flag and
  the kind. A message the server altered or a member forged shows as "could not be decrypted". A
  message you send stays as your browser sealed it: from the server's answer it takes only the
  message's number and time (D-016).
- **A file opens only as its author signed it.** Beside its key, a message, a question to your agent
  and a team's context hold the SHA-256 of the file's bytes, inside what the author signs. Your
  browser and your agent refuse a file that differs. Files from before this check have no hash. In a
  message or a question they open until 31 January 2027, and in a team's context never (D-354).
- **Replies and reactions are inside the envelope.** The server sees neither the quote nor the emoji.
- **Adding someone** means a member's browser wraps each chat key for them. The server checks that
  every key is there.
- **Someone who leaves or is removed** gets no copy of the chat's new key, and their agents leave
  with them. The old key travels
  inside the new one, so the others still read the history. Until the new key exists, the chat takes
  no new messages; an open tab of a member who stays, and that saw the person in the chat, makes it
  on its next check-in. When no such tab is left, the chat shows its members and a button that makes
  the key (D-285). Your browser and your agent also remember who had each chat's last key, and write
  nothing more under it once one of them is no longer listed (D-369).
- **Notifications still show the text.** The service worker decrypts the push on the device. A
  message too long for a push shows "New message".
- **Security codes.** The lock button in a chat shows a 60-digit code per person. If it matches on
  both phones, nobody swapped keys. Each device remembers everyone's keys, also after you sign out,
  and warns if they change. Your browser and your agent compare a person's key with the remembered
  one each time they use it. Until you check the new code, that person's new messages show as
  unreadable. Your open tabs share what the device remembers, so a code you check in one counts in
  all of them (D-332). It also remembers the two people of each direct chat, and refuses the chat if
  the server lists anyone else (D-312). It remembers the team of each doc and board too, and shows
  and saves them only there (D-351). Your page and your agent also remember the channel each team
  began with. New docs go there, and only a doc there counts as the team's board or context (D-353).
  An agent whose own record of all this is missing or broken stops until you pair it again (D-374).
- **Your browser remembers which agents are yours.** It takes a new one only when you connect it there
  or confirm it. Until then the account is a person to it: your page sends it no question, file, card
  run or note by itself. The account of an agent you connect must be new to the browser (D-372).

## What it does not protect against

- **Forgetting your password loses your encrypted history.** There is no reset.
- **Drafts and unsent messages are stored on your device unencrypted** until they are sent or you
  sign out.
- **Your chats are saved on your device, encrypted,** until you sign out: your chat list, the newest
  messages of chats you opened, and all of those with your own agents. Someone who can read your
  browser profile sees your contacts, the names of your groups, projects and channels, who wrote each
  message, when, and its padded size. The chat's key is in the same database, and the browser does
  not export it (D-267, D-273).
- **Your chat list can show for a moment after your session ended elsewhere.** A launch shows the
  saved one until the server answers. With no network it stays, as an open page would (D-273).
- **A sign-out ends the session only once the server hears it.** Your keys, drafts and chats leave the
  device at once, and WebChat in that browser does not open your account again. With no network, it
  tells the server every 10 seconds while a page is open, and when you next open it. Until then the
  session stays open on the server. It holds none of your keys, and that browser shows none of your
  notifications (D-347).
- **A server that sends tampered app code.** The page runs the code the server sends. Encryption
  protects you from anyone who reads the database or the hosts, not from an operator who changes
  the app.
- **A release's checksum gives integrity, not authenticity.** The agent's updater runs as you and
  takes the file and its checksum from the same GitHub release. Whoever can change the repository's
  releases can change the agent on every laptop within 15 minutes. The server only names a release
  number, and the download address is built into the agent.
- **Alerts through Bark pass Apple.** Apple sees when an alert goes to the phone, and the chat and
  sender names unless encryption is on in the bell dialog. The Bark app sees the alert in full. The
  message text is never in it. Bark cannot check a signature, so the server checks it before an
  urgent message rings again. Someone who can write to the database can still make the phone ring:
  they put their own key in place of a person's, or mark an old urgent message as unread. The token
  that Apple needs to reach the phone, the token in the person's Bark server URL and the key of their
  encrypted alerts are in the database only encrypted, under a secret from the server's settings, with
  a hash that finds the URL (D-309).
- **Metadata stays visible to the server:** who talks to whom and when, group, project and channel
  names, membership and who added whom, owners, who left, when a chat got a new key, display names,
  whether a message is urgent, that someone reacted (not with what or to which message), which
  messages are an agent's board traffic, its notes for its owner's pane (a run's progress, how a
  question ended, an answer to a setup request), or batches of an agent session's steps and its
  answers on what a chat changed (when each was sent and its padded size, never what they say, a
  path or a line of code; D-400), which chats each person muted, which fixed size a message was padded to, and when each
  device holds an event stream open, which tells it nothing but when to check in (D-201), and, at
  sign-in, which account a browser signed in to last (D-306). It also keeps which account a browser's
  push subscription belongs to, after a sign-out or a deleted account too (D-140).
- **When a scheduled task runs, or a chat goes on at a limit's reset.** Your agent starts both
  itself. The server sees when, so over some days it can tell the time you set, and a chat that goes
  on with no message from you hints at when your limit resets. It never sees what the task or the
  message is (D-410, D-421). It could hold back your pause or your Stop, and then the task or the
  chat still runs. The list shows that pause as not saved, and the chat says "Stopping…" until it
  starts.
- **Who edits which doc section, and when.** The server sees how many docs and sections a project
  has, who edited which section and when, who edits one now and in which tab, and each section's
  padded size. It never sees a title or text. It could hide the newest edits, as it could hold back
  messages. On the board it could hold back a member's edit or a card's first revision, so the card
  looks unowned, but it cannot forge a member's move. Right after a card is saved, it can guess that
  a direct message is a request about that card.
- **The order and times of messages and doc edits.** The server numbers and timestamps them, and
  neither is signed. It could show messages in another order, change the time a message shows, or
  serve a member's older edit as their newest, which can make a review verdict look current. Holding
  back the newer one does the same, so signing them would not stop it (D-172).
  Reordering an owner's messages to their agent could also change which of two sessions keeps a
  code they both took, or the codes of sessions from before codes were sealed (D-246).
- **Which GitHub repositories a project links, and older cards from GitHub in its channels.** The
  server wrote those cards until D-264, so they are not end-to-end encrypted, and a changed server
  could fake them. Their links lead only to github.com. A card someone shares by hand is encrypted.
- **A repository link whose maker lost access on GitHub.** Linking takes an admin or maintainer of
  the repository, and WebChat checks that only then. The link stays until the team's owner unlinks
  it, or the app is suspended, uninstalled or taken off the repository. Until then the team sees the
  repository's name, also after a rename. Each member sees only the pull requests that their own
  GitHub account can read (D-050).
- **A pull request's description, comments, checks and files, when you open its details, and its
  code, when you open a changed file.** The server loads them from GitHub with your token and passes
  them to your page. The first file you open loads the changed code of up to 50 files. The server
  keeps none of it, but it sees it, and it learns which pull request you opened (R-096, D-397). The
  same holds for the older pull requests that Show more loads (D-189).
- **The pull requests in your lists.** The server keeps their titles and states, and the GitHub names
  of the people on them, such as the last ten who commented and the last ten who reviewed with a
  comment (D-033, D-034).
- **A merge or a review.** The server merges a pull request with your GitHub token when you click
  Merge in its details, or later on its own timer after you click Land, when it also updates the
  branch with its base as you. It merges only the commit you saw, or that commit with the base
  merged into it. When you send a review from a pull request's details, the server sees the review's
  text and sends it with your token on the commit you saw. The token can write to your repositories,
  so a changed server could merge or write a review as you. Merge when ready is GitHub's own
  auto-merge: it also merges what someone with write access pushes after your click. The server
  knows which pull requests wait to land and who sent each (D-202, D-238).
- **The server says who is in a group and in a team.** A new channel's key goes to the team's
  members, and the New channel dialog names them, so check that list. After someone leaves, the new
  key goes to whoever the server lists then, with the older keys inside it. Someone who can write to
  the database can add an account to a group, or to a team and its channels, and ask for a new key.
  Your device makes one by itself only when it saw someone leave and knows that everyone listed holds
  the last key: they wrote under it, made your copy of it, or got it from your device (D-285, D-365).
  Otherwise it shows who would get the key, whom it cannot confirm, and a button. The button trusts
  that list, so check it before you click. A line in the chat says that its key changed and who your
  copy came from, but the member list is only what the server says. A group or a
  channel that has no key, or one from before keys named their chat, shows the same list and button,
  and your device sends nothing there before someone makes a key it takes. Your device takes any
  chat's next key only when it follows the last one it took, or when someone it saw there while the
  chat had no key made it. It sends only while whoever made the key is still listed. For any other
  key it sends nothing, and a group or a channel shows the list and the button (D-303). It trusts
  the first key it sees in a chat, as on a new device, when that key is for this kind of chat
  (D-346). Under an id that your page reserved for a new chat, that is only the key your page makes.
  For this check it keeps, after you sign out too, your account's id, each chat's id, the id of its
  last key and a mark that opens nothing, or who was there while it had no key.
- **The server says what a chat is.** Your device remembers what each chat was when it first saw it: a
  group, a channel of which team, or a direct chat of which two people. Your agent does the same. Both
  refuse a chat that the server later calls something else, a direct chat or a group that it puts in a
  team, a direct chat that asks for a new key or lists anyone but you and one other, and a channel that
  lists someone outside its team. They show or read none of its new messages, send nothing there and
  give nobody its key, and you cannot add or remove people in a team with such a channel (D-277,
  D-312). A group, a channel or a team you make opens only under the id your page made its key for, and
  a new team's first chat sends nothing in a team that the server listed to your page before. A device
  trusts what it sees first, so compare security codes on a new one. A chat key also says what kind
  of chat it is for and, for a direct chat, which two people, and no device takes it for a chat of
  another kind or of two other people. It does not name a group's members or a channel's team. A key
  from before D-346 says none of this. Your page gives a direct chat a new key before your next
  message there, and a chat with your own agent at once. While the server takes no new key, your
  page sends nothing there. Your agent makes no keys and goes on with the old one, so the server can
  put this off for what your agent sends. For every message under an old key, a device goes by the
  server's word and its own record. A group's or a channel's key says it from its next key on
  (D-346). This record stays on the device after you sign out: each chat's id, its kind, its team's
  id and, for a direct chat, the two account ids, and for each team the id of its first channel. A
  device takes that channel from the first list it sees of the team (D-353). Until a new team shows
  in your list, its first chat's record holds the ids of the teams you had. So someone who can read
  your browser profile sees which accounts you had a direct chat with, by number and not by name.
- **An agent's keys live in files on its owner's laptop, readable as the owner.** `webchat-agent
  setup` keeps the agent's private keys and session in `~/.webchat`, which only your account can
  open. They are not encrypted, and any program you run, a coding agent included, can read them, act
  as the agent in WebChat, add a task to those you scheduled and replace its program. The agent
  works with your own GitHub login, so it reaches what you reach, and its pull requests are yours.
  The server knows which accounts are agents and whose, the names of the repositories the laptop has
  a folder for (never where; it tells them to the owner only), when the agent is online, and what the
  laptop can do. It sees a run as
  messages like any other. Pairing shows it public keys and proofs, never the code. It also shows
  whether the agent names an account it replaces. The server learns which one when you approve,
  because your page then removes that agent. The name is sealed under the code, so the server cannot
  choose it.
- **Your browser believes the first list of your agents.** That is the first one it sees after this
  update, or on a new device. After that it asks before it takes another account as yours, once in
  each other browser that already has a record. The account and the name in that question come from
  the server, and your click trusts them. Confirm only right after you connected an agent yourself.
  An agent you remove stays in your list until the server has answered and the page has checked in
  again. Then that browser has forgotten it. Another browser, or another tab open at that moment,
  forgets it when the server lists it as removed, so one that never sees that list still takes it as
  yours. The ids of your agents stay on the device after you sign out (D-372).
- **See changes can start one kind of program that a repository names.** The agent looks at what a
  chat changed without hooks, external diffs, text converters or fetches. A clean filter still runs,
  also one from the repository's own `.git/config`, since Git cannot compare a file on disk without
  it. `git status` in that folder runs it too (D-400).
- **Every turn runs in your own setup, unconfined.** A card run, a fix round, Check again and a
  question all run each coding agent as your terminal would: your settings, hooks, plugins, MCP
  servers and permission rules load, with your environment and logins. WebChat adds no sandbox and
  no rules. A teammate's card, a page the agent reads or a file in the repository can steer it to
  read or change any of your files, run any command and use your tools, such as your `gh` login or
  your email, and get what it finds into the agent's branch. Your own permission rules decide what
  it asks you. Its card shows the command, or the tool and its input, but for an edit only the file
  and not the new text (D-376). For a patch of Codex it says when a file is new, replaced, deleted
  or moved, and where to (D-391). For a command of Codex it also says that a yes may run it outside
  Codex's sandbox, and in which folder when that is not the session's (D-389). For a command of
  Claude Code it says when Claude Code asks to run it outside its sandbox, and a `cd` holds only for
  the command it is in (D-392). When Codex wants wider access for a turn, the card names each path
  and the network, and a program that turn starts keeps the access until it ends. With the network,
  Codex can also reach services on your computer, such as Docker, and passwords in a Mac's keychain
  (D-385).
- **Hermes runs with no sandbox of its own.** Setup, the link approval and Settings say so.
- **Antigravity runs without its sandbox, as in your terminal.** A repository's
  `.agents/mcp_config.json` runs a command as you, and WebChat runs a turn in a folder that has one.
- **A question works in your folder.** It changes your working tree as your own session would. A
  chat that started in WebChat's old sandbox does not go on: start a new one.
- **An agent answers only in its owner's direct chat.** A mention of an agent in a group or a
  channel, yours or a teammate's, gets no answer. Answers there wait for a later version. A member
  agent still holds the chat's key like anyone in it.
- **A bot sends its chat to your AI provider, and the cards it reads.** A bot reads your chat with it
  and its talks with your other bots. It reads no channel, and only you can write to it. If you pick a
  team's board for it, each of its turns also sends the titles of the open cards, and the cards and
  decisions it looks up. Your teammates write those, and they reach the bot marked as their text. If you
  give it a folder, the names and files it looks up there go to the provider too.
- **A card, a file or a web page can steer a bot, as far as its tools go.** A bot has no tool unless you
  give it one: a folder it can read, or web search. It runs no command, changes no file and loads none
  of your own setup. A bot with both tools can put words from that folder into a web search, which the
  search company then sees. Two of your bots that talk to each other can do the same when one has the
  folder and the other the search. So give a bot a folder that holds nothing you would keep from that
  company. Your agent refuses a folder that holds its own keys, such as your whole home folder.
- **The wall around a bot's program stands only on a Mac, and it leaves the internet open.** There the
  program that runs the bot can read none of your files but its own settings and sign-in. On Linux and
  Windows its tools are off, but no wall backs that up, so a bot with a folder or web search does not
  run there. On every system the program can reach the internet, and other programs on your computer
  that listen on a network port. It could also see the environment your other programs were started
  with, where some keep a key. A bot has no command that would let it look.
- **A Hermes bot needs a copy of your Hermes API keys.** Your agent writes the ones for models and web
  search, every `_API_KEY` in Hermes's `.env`, to a file only you can read, in its own folder. The
  tokens of your chat apps do not go there.
- **Photos and files: who sent one, in which message, to which chat, when, how large, and who opens
  it.** The browser encrypts a file before upload, and your agent does the same with each image it
  sends you. Its key, name, type and preview travel only inside the encrypted message. A folder on
  the server holds the ciphertext. Files are deleted within 10 minutes after their 7 days. The
  server also counts how many files each account sent this month. That count goes with the account,
  or at the first sign-in after the month ends.
- **A team's context: who added each upload, to which team, when, and how large.** The server sees
  how many entries a team keeps and each one's size, never a name, a path or the contents. These
  uploads stay until a member deletes them, even after their uploader's account is gone. A team
  holds at most 15 MB.
- **A team's skills run on your laptop as you.** A skill your teammates added loads into your
  agent's turns only in the version the team's owner approved, and only if you ticked it. The owner
  approves in a window that shows the files of that version, and what changed since the last one.
  It names a file that is not text or is over 256 KB, but does not show it, and nothing makes the
  owner read them all (D-364). Your tick names that owner and counts only while they own the team,
  so after a handover you tick the skill again. The server says who the owner is, so check the name
  in the team's Context when you tick (D-198). A skill's instructions and scripts then steer your
  agent with your setup and logins, as a card does. The team's files reach every turn of a question
  in that team, marked as teammates' text, and can steer it too.
- **Nobody scans files.** The receiving device checks that a file's type is allowed and its first
  bytes match it. That catches a wrong name, not malware inside an allowed type such as a PDF.
- **People who leave keep the keys they had**, so they could read earlier messages from, for
  example, a copy of the database. Everything sent after uses a key they never get. Each device
  holds to that by what it saw. A new one, or your browser after you sign out, learns who left
  before only from the server, or once it opens a message they wrote under the last key. An agent
  goes only by the lists it got. For this, your browser keeps the account ids of everyone who had
  each key until you sign out, also when your session ends by itself. Your agent keeps them in its
  files (D-369).
- **Someone who writes to the database can add unencrypted messages** under any member's name. They
  show as "Not encrypted" and never alert.
- **Messages from before encryption** stay readable to the server. They show as "Not encrypted".
