### D: The agent uses its owner's own GitHub login

Status: Proposed. It changes D-092, D-105 and D-151.

The agent fetches, pushes and opens pull requests with the `git` and `gh` its owner already has,
signed in as them. Setup installs no `gh` and offers no device sign-in for a second account. A
pull request from a card run is its owner's. The agent still pushes only the run's `agent/*`
branch, never forced, and never merges. Why: one sign-in fewer at setup, and the agent reaches
exactly what its owner reaches, as their own harness does.

Cost: GitHub lets nobody approve their own pull request, so the owner cannot approve their agent's
work there; a teammate must, or the owner merges without an approval. D-105 told the owner's
reviews from the agent's own by the login, which no longer differ, so how a fix round starts must
be decided again. A harness can push with that login too, outside the agent's rules.
