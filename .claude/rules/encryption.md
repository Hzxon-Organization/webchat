---
paths:
  - "shared/e2ee.ts"
  - "shared/keyring.ts"
  - "agent/client.ts"
  - "client/src/sw.ts"
  - "test/e2ee.test.ts"
  - "test/keyring.test.ts"
  - "test/oldKeyCopy.ts"
  - "test/sw.test.ts"
  - "server/notify.ts"
  - "server/api/conversations.ts"
  - "server/api/helpers.ts"
  - "server/db/helpers.ts"
  - "client/src/e2ee/account.ts"
  - "client/src/e2ee/keyring.ts"
  - "client/src/e2ee/keystore.ts"
  - "client/src/e2ee/unseal.ts"
  - "client/src/e2ee/unseal.worker.ts"
  - "test/unseal.test.ts"
  - "shared/types/files.ts"
---
# End-to-end encryption

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- All end-to-end encryption lives in `shared/e2ee.ts` on Web Crypto only; it runs in the page, the service worker and the tests (D-014).
- The page opens messages only through `unseal`, which shares many among workers. When a worker fails, the page opens its messages itself, so they never show as altered (D-259).
- The password never leaves the browser, except on the one-time upgrade sign-in of an `auth_version` 1 account (D-014, D-019).
- The server stores the login key only as a scrypt hash and the private keys only sealed with the backup key (D-014).
- Device keys are non-exportable IndexedDB keys (D-014).
- A page accepts a wrapped chat key only when the wrapper is a chat member; the server checks a new key is wrapped exactly once per member (D-015).
- The server refuses bad values and never corrects a signed field (D-016).
- Add a new signed header field only for new kinds, so old messages still verify (D-016).
- A message's `card` field is sealed content, never a header field (D-149).
- An agent's question and the owner's answer are sealed `permit` content, never header fields; the answer signs the question's client id and its own time (D-120).
- A question's push shows the generic line, never the command (D-120).
- A permit's `questions` and `answers` are sealed content too. A malformed list is dropped and the permit stays, so the page falls back to Allow and Deny (D-268).
- The page checks a decrypted message again when the server sends it with any signed field or the signature changed (D-016).
- Push shows "New message" when too long, and "New encrypted message" when keys are missing or the signature fails; neither is urgent (D-017).
- The service worker needs chat keys and everyone's public keys in IndexedDB (D-017).
- Never wrap a new chat key for a person whose keys changed until the user checks the security code (D-018).
- Until checked, trust nothing signed or wrapped with the changed keys: do not open their new chat keys, show their messages unreadable (D-018).
- Key pins stay on the device across sign-out and sign-in and hold only public key fingerprints (D-018).
- A direct chat from before encryption takes its key from the first member who sends, a group or a channel from the first who clicks for it; the first key set wins (D-019, D-285).
- The server refuses unencrypted messages; ones from the database show "Not encrypted:" and never alert (D-019).
- On leave or removal, make a new chat key for everyone who stays, never for the leaver, and link the old key under it in `key_links` (D-044).
- The server checks each new key under the project's or group's lock: it names the current key and is wrapped for exactly the people who stay (D-044).
- Every chat list from the server passes `admit` before a key is used, in the page's `openConversations` and the agent's `sync`. It marks as `refused` a direct chat that lists anyone but two people or asks for a new key, and a channel that lists someone outside its team. `noteMembers` marks a direct chat this device knew as a group or a channel, too, and `clearKeys` keeps those ids through a sign-out. The mark stays on the conversation, so hand a key function the conversation a list gave, never one built from an id (D-277).
- Make a chat key only through `keyring.createChatKey`, share one only through `shareChatKey`, and open one only through `Keyring.chatKey` and `keyFor`: all four refuse such a chat (D-277).
- A page makes a group's or a channel's key by itself only when the server asks for one and `noteMembers` finds that someone it last saw is gone. With nobody gone, no key, or a key whose copy names no chat, it is marked `keyByHand`, and only `makeNewKey`, the button's action, makes the key (D-285).
- A chat with `needs_new_key` refuses messages; a losing key `PUT` gets `409 stale_key`; any member may replace a key without `needs_new_key` (D-044, D-112).
- A page or agent never encrypts with a key a link says was replaced, and keeps those key ids per chat on the device, since the server can drop a link (D-044, K-43).
- Every copy of a chat key names its chat (`webchat/chat-key/v2`), a new chat's by the id `POST /conversations/ids` reserves; opening falls back to v1 (D-111).
- Seal only with `Keyring.sealingKey`; a key whose copy names no chat only opens old messages, and a page replaces it before a send in a direct chat, by the button elsewhere; an agent waits (D-112, D-285).
- The page and the agent take the chat-key checks, the key cache and the pins from `shared/keyring.ts`; never copy them into one side (K-40, D-085).
- Content is padded to powers of two from 256 bytes inside the ciphertext; older unpadded content must still open (D-059).
- The service worker never shows a reaction notification; it hands it to open pages, under the tag `reaction-` plus the chat id (D-070).
- A file's key, name, type and preview are sealed `file` content, never a header or request field; the receiver checks every decrypted file with `fileTypeOf` (D-123).
