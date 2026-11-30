### R: A teammate's mention gets a talk-only answer from an agent

Status: Blocked. Waits for docs/roadmap/new-group-mention.md. Asked by the owner on 2026-11-30
(docs/decisions/new-group-assistant.md).

Once an agent answers its owner in a group, teammates will mention it too, and get silence. An
agent that obeyed them would run as its owner, with their files and their GitHub login, since no
sandbox holds it (docs/decisions/new-sandbox-off.md).

It covers a second kind of turn, for a mention by a member who is not the agent's owner:

- It answers from the chat and the board alone. It has no tools: no files, no commands, no
  GitHub and no MCP servers, and it runs in an empty folder, not in a folder of the owner's.
- Each harness adapter says whether it can run such a turn and how it proves it. An agent whose
  harness cannot gives no answer.
- The owner can turn it off for their agent, and can see what teammates asked it.
- A limit on how often a teammate may ask, since each answer spends the owner's subscription.

Open question: whether the mention needs the teammate's signature checked as an owner's prompt
is, and against which pinned keys (D-110).

Done when a teammate's mention gets an answer in the chat, and a mention that asks the agent to
read a file or run a command gets an answer that says it cannot.
