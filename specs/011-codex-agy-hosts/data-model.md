# Data Model: Codex and Antigravity as Hosts

New or changed state only. Hook state stays under `.git/speckit-team/` in the repository on every host.

## Roles manifest: `<config dir>/hooks/speckit-roles.json`

Written by `install.mjs: rolesManifest` for a host whose hooks are global (Codex). Read by the hook's
`role` mode. Two sources, the ones Claude Code's install is written from: each `agents/<role>.md`
frontmatter, and `install.mjs: SETTINGS_GATES` for the main session.

```json
{
  "managedBy": "speckit-agents: managed by install.mjs",
  "build": "<build>",
  "roles": {
    "implementer": {
      "tools": ["Bash", "Edit", "Read", "Write"],
      "hooks": {
        "PreToolUse": [{ "matcher": ".*", "args": ["gate", "retries", "scope", "no-tests"] },
                       { "matcher": "SubagentHandback", "args": ["result"] }],
        "Stop": [{ "args": ["lane", "no-tests"] }, { "args": ["result"] }]
      }
    }
  },
  "session": {
    "PreToolUse": [{ "matcher": "Skill|Agent", "args": ["gate"] }],
    "UserPromptExpansion": [{ "matcher": "speckit-implement|speckit\\.implement|speckit-team", "args": ["gate"] }],
    "SubagentStart": [{ "matcher": "<the nine agents>", "args": ["start"] }],
    "PostToolUse": [{ "matcher": "Agent", "args": ["relay"] }]
  }
}
```

- `tools`: the agent's `tools:` line, in Claude Code's names; the edge maps a host's tool name to one of
  them before the comparison (contracts/hosts.md section 2).
- `hooks.<Event>[].args`: the frontmatter command after the hook path, split on spaces outside double
  quotes (`ends PASS FAIL "NOT MEASURED"` is four arguments). `Stop` here is the agent's own stop, which
  Codex delivers as `SubagentStop`. Matchers are tested against the tool name after the edge has mapped it
  to Claude Code's.
- `session`: what Claude Code's `settings.json` gets from `SETTINGS_GATES`, for a call with no team role.
- Unreadable, missing, or of another build than the hook: a team role's call is refused and the reason
  names the reinstall (never a silent allow).

## Armed record: `.git/speckit-team/armed/<session id>.json`

`{ "build": "<build>", "host": "codex", "at": "<ISO time>" }`. Written by the always-on `PreToolUse` entry
when the command about to run is the hook's own `check`. `check` on Codex passes only with a record of
its own build written in the last 60 seconds. Pruned with the other session records.

## Running record: `.git/speckit-team/running/<session id>/<agent id>.json`

`{ "role": "<role>", "at": "<ISO time>" }`. Written at a team role's `SubagentStart`, removed at its
`SubagentStop`. While one exists for the session, a write or shell call whose payload names no agent is
refused (spec, Edge Cases: a role's call that arrives with no identity).

## Launch record (Antigravity): `.git/speckit-team/launched/<conversation id>.json`

`{ "role": "<TypeName>", "build": "<build>", "at": "<ISO time>" }`. Written by the always-on
`invoke_subagent` entry. `check launch` after the first launch of a run passes only when it exists.

## Install record: `<config dir>/hooks/speckit-agents.install.json`

One per host's config folder, as today. New field `host` (`"claude"`, `"codex"`, `"antigravity"`); a record
without it reads as `"claude"` (constitution V). For Codex and Antigravity it also lists `hookEntries`: the
exact entries the installer merged into the host's hooks file, so uninstall removes those and nothing
else.

## Pinned host versions: `package.json` `config`

`"codex"` and `"antigravity"`, each an exact version, beside `"claudeCode"`. CI installs Codex from the first;
`check` warns when the installed host is newer than its pin (FR-016).
