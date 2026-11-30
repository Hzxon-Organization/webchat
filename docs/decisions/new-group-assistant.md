### D: An agent answers in a group, at first only its owner's mention

Status: Proposed. It changes D-089 and D-102.

An agent that its owner added to a group or a channel answers there when its owner mentions it,
and every member reads the answer. The mention is checked as a prompt is: the owner's signature,
a send time within 10 minutes, once. A mention by anyone else does nothing. Later, such a mention
gets a talk-only answer: from the chat and the board, with no tools, files, commands or GitHub.
The agent keeps no memory of its own; the harness's is what it has. Why: the owner wants the agent
to be an assistant in the chat, and an agent that obeyed a teammate would run as its owner, with
no sandbox (docs/decisions/new-sandbox-off.md). Asking the owner to approve each teammate's
request was considered and set aside.

Cost: the agent holds the key of every chat it is in, and what was said there reaches the AI
provider of its harness when it answers, which the README's list gains.
