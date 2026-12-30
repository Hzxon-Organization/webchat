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
- **A file opens only as its author signed it.** Beside its key, a message holds the SHA-256 of the
  file's bytes, inside what the author signs. Your browser refuses a file that differs. Files from
  before this check have no hash, and open until 31 January 2027 (D-354).
- **Replies and reactions are inside the envelope.** The server sees neither the quote nor the emoji.
- **Adding someone** means a member's browser wraps each chat key for them. The server checks that
  every key is there.
- **Someone who leaves or is removed** gets no copy of the chat's new key. The old key travels
  inside the new one, so the others still read the history. Until the new key exists, the chat takes
  no new messages; an open tab of a member who stays, and that saw the person in the chat, makes it
  on its next check-in. When no such tab is left, the chat shows its members and a button that makes
  the key (D-285). Your browser also remembers who had each chat's last key, and writes nothing more
  under it once one of them is no longer listed (D-369).
- **Notifications still show the text.** The service worker decrypts the push on the device. A
  message too long for a push shows "New message".
- **Security codes.** The lock button in a chat shows a 60-digit code per person. If it matches on
  both phones, nobody swapped keys. Each device remembers everyone's keys, also after you sign out,
  and warns if they change. Your browser compares a person's key with the remembered one each time
  it uses it. Until you check the new code, that person's new messages show as unreadable. Your open
  tabs share what the device remembers, so a code you check in one counts in all of them (D-332). It
  also remembers the two people of each direct chat, and refuses the chat if the server lists anyone
  else (D-312). It remembers the team of each doc and board too, and shows and saves them only there
  (D-351). Your page also remembers the channel each team began with. New docs go there, and only a
  doc there counts as the team's board (D-353).

## What it does not protect against

- **Forgetting your password loses your encrypted history.** There is no reset.
- **Drafts and unsent messages are stored on your device unencrypted** until they are sent or you
  sign out.
- **Your chats are saved on your device, encrypted,** until you sign out: your chat list, the newest
  messages of chats you opened. Someone who can read your browser profile sees your contacts, the
  names of your groups, projects and channels, who wrote each message, when, and its padded size.
  The chat's key is in the same database, and the browser does not export it (D-267, D-273).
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
  whether a message is urgent, that someone reacted (not with what or to which message), which chats
  each person muted, which fixed size a message was padded to, and when each device holds an event
  stream open, which tells it nothing but when to check in (D-201), and, at sign-in, which account a
  browser signed in to last (D-306). It also keeps which account a browser's push subscription
  belongs to, after a sign-out or a deleted account too (D-140).
- **Who edits which doc section, and when.** The server sees how many docs and sections a project
  has, who edited which section and when, who edits one now and in which tab, and each section's
  padded size. It never sees a title or text. It could hide the newest edits, as it could hold back
  messages. On the board it could hold back a member's move, or a card's first revision, so nobody
  seems to have opened the card and anyone may delete it. It cannot forge a member's move. Right after a card is saved, it can guess that
  a direct message is a request about that card.
- **The order and times of messages and doc edits.** The server numbers and timestamps them, and
  neither is signed. It could show messages in another order, change the time a message shows, or
  serve a member's older edit as their newest, which can make a review verdict look current. Holding
  back the newer one does the same, so signing them would not stop it (D-172).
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
- **The server says what a chat is.** Your device remembers what each chat was when it first saw it:
  a group, a channel of which team, or a direct chat of which two people. It refuses a chat that the
  server later calls something else, a direct chat or a group that it puts in a team, a direct chat
  that asks for a new key or lists anyone but you and one other, and a channel that lists someone
  outside its team. It shows none of its new messages, sends nothing there and gives nobody its key,
  and you cannot add or remove people in a team with such a channel (D-277, D-312). A group, a
  channel or a team you make opens only under the id your page made its key for, and a new team's
  first chat sends nothing in a team that the server listed to your page before. A device trusts
  what it sees first, so compare security codes on a new one. A chat key also says what kind of chat
  it is for and, for a direct chat, which two people, and no device takes it for a chat of another
  kind or of two other people. It does not name a group's members or a channel's team. A key from
  before D-346 says none of this. Your page gives a direct chat a new key before your next message
  there. While the server takes no new key, your page sends nothing there. For every message under
  an old key, a device goes by the server's word and its own record. A group's or a channel's key
  says it from its next key on (D-346). This record stays on the device after you sign out: each
  chat's id, its kind, its team's id and, for a direct chat, the two account ids, and for each team
  the id of its first channel. A device takes that channel from the first list it sees of the team
  (D-353). Until a new team shows in your list, its first chat's record holds the ids of the teams
  you had. So someone who can read your browser profile sees which accounts you had a direct chat
  with, by number and not by name.
- **The agents and bots that WebChat had are hidden, not deleted.** Their accounts, their chats with
  their owners and the files a team kept for them stay on the server and in its dumps, encrypted as
  before, until R-138 deletes them. The server signs none of them in and gives them nothing (D-426).
  An agent that was in a team or a group had its keys, so whoever holds that laptop's `~/.webchat`
  could still open what was written before your page made the next key.
- **Photos and files: who sent one, in which message, to which chat, when, how large, and who opens
  it.** The browser encrypts a file before upload. Its key, name, type and preview travel only
  inside the encrypted message. A folder on the server holds the ciphertext. Files are deleted
  within 10 minutes after their 7 days. The server also counts how many files each account sent this
  month. That count goes with the account, or at the first sign-in after the month ends.
- **Nobody scans files.** The receiving device checks that a file's type is allowed and its first
  bytes match it. That catches a wrong name, not malware inside an allowed type such as a PDF.
- **People who leave keep the keys they had**, so they could read earlier messages from, for
  example, a copy of the database. Everything sent after uses a key they never get. Each device
  holds to that by what it saw. A new one, or your browser after you sign out, learns who left
  before only from the server, or once it opens a message they wrote under the last key. For this,
  your browser keeps the account ids of everyone who had each key until you sign out, also when your
  session ends by itself (D-369).
- **Someone who writes to the database can add unencrypted messages** under any member's name. They
  show as "Not encrypted" and never alert.
- **Messages from before encryption** stay readable to the server. They show as "Not encrypted".
