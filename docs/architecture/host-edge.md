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
- Antigravity runs the hooks an agent file names in that agent only, so each role has a hooks file of its own that names it
  (`--host antigravity --role <role> role`), and the always-on group in `hooks.json` matches a launch, its return and the model call that
  answers a typed command. A hook that fails there lets the call through in silence, so `check` compares the installed files with
  their record, and `check launch`, after each launch, looks for the note the role's own hooks left at its start.
- Antigravity cuts a typed skill after 24,000 bytes, so `speckit-team` is a short `SKILL.md` there that has `FULL.md` read.
