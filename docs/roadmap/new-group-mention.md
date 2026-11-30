### R: An agent answers its owner's mention in a group or a channel

Status: Ready. Asked by the owner on 2026-11-30 (docs/decisions/new-group-assistant.md).

An agent answers only in its owner's direct chat with it (D-102), so its answers never reach the
team unless the owner copies them. The owner wants the agent to be an assistant in the chat, as
Hermes is in a messaging app and as the Grok bot is in a thread.

It covers:

- The owner adds their agent to a group or a channel, as a member. It gets the chat's key as any
  member does (rule 5), and shows in the member list.
- A message from the owner that mentions their agent, in a chat the agent is in, is a prompt. The
  agent checks it as it checks a prompt today: its owner's signature, a send time within 10
  minutes, once per client id (D-089, K-47).
- The answer is a message in that chat, which every member reads.
- A mention by anyone else changes nothing and gets no answer. The talk-only agent
  (docs/roadmap/new-talk-only-agent.md) changes that later.
- What the turn reads of the chat, and how much, is fenced as teammates' text (D-104).
- The README's "What it does not protect against" gains a line: what was said in a chat with an
  agent in it reaches the AI provider of that agent's harness when it answers.

The agent keeps no memory of its own across conversations. The harness's own memory is what it has.

Done when the owner's mention in a group of three gets an answer there that the other two read,
a teammate's mention gets none, and a mention in a chat the agent is not in tells the owner to add
it.
