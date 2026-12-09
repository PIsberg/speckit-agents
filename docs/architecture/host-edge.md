# The host edge

[Architecture index](../architecture.md)

The pipeline above is Claude Code's. For another assistant the same hook script decides, behind one edge
([docs/hosts.md](../hosts.md), feature 011):

- A hook command that starts with `--host <name>` makes the hook load `hooks/speckit-hosts.mjs`, which turns
  that assistant's payload into Claude Code's shape before any guardrail reads it, and the hook's answer into
  what that assistant reads. No guardrail branches on the host.
- Codex has no hooks of an agent's own, only one `hooks.json` for every session. Its five entries all run the
  `role` mode, which reads the acting role from the payload and runs the commands of that role's frontmatter,
  recorded at install in `speckit-roles.json`. A call with no role is the main session's and gets the
  settings gates.
- The skills and agent bodies have one source. For Codex the installer adds `--host codex` to every hook
  command in them, types the team's commands with `$`, and appends one `## On Codex` section.
- Codex runs no hook the user has not trusted and says nothing about it, so a run starts with `check`, which
  stops unless the team's hook saw that very call.
