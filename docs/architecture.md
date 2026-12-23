# Architecture

How the team is put together, one subject per file under [`architecture/`](architecture/). What a user does with it
is in the [README](../README.md).

![speckit-agents architecture](media/architecture.jpg)

- [Pipeline and roles](architecture/pipeline.md): the nine roles with their colors, models and phases, and the order
  a run goes through them.
- [Team modes](architecture/team-modes.md): `--team skill-agents` (every role a skill in the main session) and
  `--team hybrid` (the writers as skills, the gates as agents), and what the hook holds in each.
- [The host edge](architecture/host-edge.md): how Codex and Antigravity reach the same guardrails through
  `hooks/speckit-hosts.mjs`. Which guardrail holds on which host: [hosts.md](hosts.md).
- [Security review](architecture/security-review.md): security-reviewer's spec gate and result gate, with the flow.
- [Diagram prompt](architecture/diagram-prompt.md): the prompt that draws the picture above again.
